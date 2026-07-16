import { extractHtmlText, SecClient, type FetchLike } from "./connectors/sec";

export type CompanySubscriptionProfile = {
  ticker: string;
  companyName: string;
  legalName: string;
  cik: string | null;
  exchange: string | null;
  country: string | null;
  sector: string | null;
  industry: string | null;
  description: string | null;
  website: string | null;
  investorRelationsUrl: string | null;
};

type MassiveTickerResult = {
  ticker?: unknown;
  cik?: unknown;
  name?: unknown;
  primary_exchange?: unknown;
  locale?: unknown;
  homepage_url?: unknown;
  description?: unknown;
  sic_description?: unknown;
};

const knownOfficialProfiles: Record<string, Pick<CompanySubscriptionProfile, "website" | "investorRelationsUrl">> = {
  AAPL: {
    website: "https://www.apple.com/",
    investorRelationsUrl: "https://investor.apple.com/investor-relations/",
  },
  JPM: {
    website: "https://www.jpmorganchase.com/",
    investorRelationsUrl: "https://www.jpmorganchase.com/ir",
  },
  MSFT: {
    website: "https://www.microsoft.com/",
    investorRelationsUrl: "https://www.microsoft.com/en-us/investor/default",
  },
  NVDA: {
    website: "https://www.nvidia.com/",
    investorRelationsUrl: "https://investor.nvidia.com/",
  },
};

function registrableHost(hostname: string): string {
  return hostname.toLowerCase().split(".").slice(-2).join(".");
}

function isTrustedIrHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return ["q4inc.com", "q4cdn.com", "gcs-web.com", "investorroom.com", "corporate-ir.net", "notified.com"]
    .some((domain) => host === domain || host.endsWith(`.${domain}`));
}

export function discoverInvestorRelationsUrl(html: string, website: string): string | null {
  const websiteUrl = new URL(website);
  const websiteBase = registrableHost(websiteUrl.hostname);
  const candidates: Array<{ url: string; score: number }> = [];
  for (const match of html.matchAll(/<a\b[^>]*href\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = match[1] ?? match[2] ?? "";
    const label = extractHtmlText(match[3] ?? "");
    let url: URL;
    try { url = new URL(href, websiteUrl); } catch { continue; }
    if (url.protocol !== "https:" || registrableHost(url.hostname) !== websiteBase && !isTrustedIrHost(url.hostname)) continue;
    const signal = `${label} ${url.hostname} ${url.pathname}`.toLowerCase();
    const score = (/investor relations/.test(signal) ? 120 : 0) +
      (/(?:^|[\/_-])investors?(?:[\/_-]|$)/.test(url.pathname.toLowerCase()) ? 75 : 0) +
      (/(?:^|\.)investor\./.test(url.hostname.toLowerCase()) ? 65 : 0) +
      (/\/(?:ir)(?:\/|$)/i.test(url.pathname) ? 45 : 0) -
      (/privacy|career|support|contact/.test(signal) ? 80 : 0);
    if (score < 45) continue;
    url.hash = "";
    candidates.push({ url: url.toString(), score });
  }
  return candidates.sort((left, right) => right.score - left.score)[0]?.url ?? null;
}

async function discoverInvestorRelationsFromWebsite(website: string | null, fetchImpl: FetchLike): Promise<string | null> {
  if (!website) return null;
  try {
    const response = await fetchImpl(website, {
      headers: { accept: "text/html,application/xhtml+xml", "user-agent": "Trade Record Research/1.0" },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok || !/html/i.test(response.headers.get("content-type") ?? "text/html")) return null;
    return discoverInvestorRelationsUrl(await response.text(), website);
  } catch {
    return null;
  }
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function optionalCik(value: unknown): string | null {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits && digits.length <= 10 ? digits.padStart(10, "0") : null;
}

function decodeEmbeddedString(value: string | undefined): string | null {
  if (!value) return null;
  try { return JSON.parse(`"${value}"`) as string; }
  catch { return value.replaceAll("\\/", "/"); }
}

function embeddedProperty(block: string, key: string): string | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return decodeEmbeddedString(block.match(new RegExp(`(?:^|[,{}])${escaped}:"((?:\\\\.|[^"\\\\])*)"`))?.[1]);
}

/**
 * StockAnalysis exposes its company identity and official website in the
 * server-rendered profile payload.  We use it only to enrich an SEC identity;
 * the ticker and CIK are checked again before accepting any value.
 */
export function parseStockAnalysisCompanyProfile(html: string, tickerInput: string): Partial<CompanySubscriptionProfile> {
  const ticker = tickerInput.trim().toUpperCase();
  const infoStart = html.indexOf('info:{type:"stocks"');
  if (infoStart < 0) return {};
  const infoTail = html.slice(infoStart, infoStart + 40_000);
  const embeddedTicker = embeddedProperty(infoTail, "ticker")?.toUpperCase();
  if (embeddedTicker !== ticker) return {};

  const profileStart = html.indexOf("profile:{", infoStart);
  const profileTail = profileStart >= 0 ? html.slice(profileStart, profileStart + 240_000) : "";
  const website = decodeEmbeddedString(profileTail.match(/contact:\{[\s\S]{0,2000}?website:"((?:\\.|[^"\\])*)"/)?.[1]);
  const descriptionHtml = embeddedProperty(profileTail, "description");
  const industry = embeddedProperty(profileTail.match(/industry:\{[\s\S]{0,500}/)?.[0] ?? "", "value");
  const sector = embeddedProperty(profileTail.match(/sector:\{[\s\S]{0,500}/)?.[0] ?? "", "value");
  return {
    ticker,
    companyName: embeddedProperty(infoTail, "nameFull") ?? embeddedProperty(profileTail, "name") ?? undefined,
    cik: optionalCik(embeddedProperty(infoTail, "cik")) ?? undefined,
    exchange: embeddedProperty(infoTail, "exchange") ?? undefined,
    country: embeddedProperty(profileTail, "country") ?? undefined,
    sector: sector ?? undefined,
    industry: industry ?? undefined,
    description: descriptionHtml ? extractHtmlText(descriptionHtml).slice(0, 4_000) : undefined,
    website: website ?? undefined,
  };
}

async function fetchStockAnalysisCompanyProfile(ticker: string, fetchImpl: FetchLike): Promise<Partial<CompanySubscriptionProfile>> {
  try {
    const url = `https://stockanalysis.com/stocks/${encodeURIComponent(ticker.toLowerCase())}/company/`;
    const response = await fetchImpl(url, {
      headers: { accept: "text/html,application/xhtml+xml", "user-agent": "Trade Record Research/1.0" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return {};
    const html = await response.text();
    if (html.length > 2_500_000) return {};
    return parseStockAnalysisCompanyProfile(html, ticker);
  } catch {
    return {};
  }
}

export function parseMassiveTickerProfile(payload: unknown): Partial<CompanySubscriptionProfile> {
  const result = payload && typeof payload === "object" && "results" in payload
    ? (payload as { results?: MassiveTickerResult }).results
    : null;
  if (!result || typeof result !== "object") return {};
  const locale = optionalString(result.locale);
  return {
    ticker: optionalString(result.ticker)?.toUpperCase() ?? undefined,
    cik: optionalCik(result.cik) ?? undefined,
    companyName: optionalString(result.name) ?? undefined,
    exchange: optionalString(result.primary_exchange) ?? undefined,
    country: locale?.toLowerCase() === "us" ? "United States" : locale ?? undefined,
    industry: optionalString(result.sic_description) ?? undefined,
    description: optionalString(result.description) ?? undefined,
    website: optionalString(result.homepage_url) ?? undefined,
  };
}

export async function resolveCompanySubscriptionProfile(input: {
  ticker: string;
  secUserAgent: string;
  massiveApiKey?: string;
  fetchImpl?: FetchLike;
}): Promise<CompanySubscriptionProfile> {
  const ticker = input.ticker.trim().toUpperCase();
  const fetchImpl = input.fetchImpl ?? fetch;
  const secIdentityPromise = new SecClient({ userAgent: input.secUserAgent, fetchImpl }).resolveTicker(ticker)
    .catch(() => null);
  const stockAnalysisProfilePromise = fetchStockAnalysisCompanyProfile(ticker, fetchImpl);
  const marketProfilePromise = (async (): Promise<Partial<CompanySubscriptionProfile>> => {
    if (!input.massiveApiKey?.trim()) return {};
    try {
      const url = new URL(`https://api.massive.com/v3/reference/tickers/${encodeURIComponent(ticker)}`);
      url.searchParams.set("apiKey", input.massiveApiKey.trim());
      const response = await fetchImpl(url, { headers: { accept: "application/json" } });
      if (response.ok) {
        const profile = parseMassiveTickerProfile(await response.json());
        return profile.ticker === ticker ? profile : {};
      }
    } catch {
      // SEC identity is sufficient to subscribe. Optional profile enrichment must not block it.
    }
    return {};
  })();
  const [secIdentity, marketProfile, stockAnalysisCandidate] = await Promise.all([
    secIdentityPromise,
    marketProfilePromise,
    stockAnalysisProfilePromise,
  ]);
  const marketReferenceProfile = secIdentity?.cik && marketProfile.cik && secIdentity.cik !== marketProfile.cik
    ? {}
    : marketProfile;
  const stockAnalysisProfile = secIdentity?.cik && stockAnalysisCandidate.cik && secIdentity.cik !== stockAnalysisCandidate.cik
    ? {}
    : stockAnalysisCandidate;
  if (!secIdentity && !marketReferenceProfile.companyName && !stockAnalysisProfile.companyName) {
    throw new Error(`Could not resolve ${ticker} from SEC or the configured company-reference providers.`);
  }
  const known = knownOfficialProfiles[ticker];
  const website = known?.website ?? marketReferenceProfile.website ?? stockAnalysisProfile.website ?? null;
  const investorRelationsUrl = known?.investorRelationsUrl ?? await discoverInvestorRelationsFromWebsite(website, fetchImpl);
  return {
    ticker: secIdentity?.ticker ?? marketReferenceProfile.ticker ?? ticker,
    companyName: marketReferenceProfile.companyName ?? stockAnalysisProfile.companyName ?? secIdentity?.name ?? ticker,
    legalName: secIdentity?.name ?? marketReferenceProfile.companyName ?? stockAnalysisProfile.companyName ?? ticker,
    cik: secIdentity?.cik ?? marketReferenceProfile.cik ?? stockAnalysisProfile.cik ?? null,
    exchange: secIdentity?.exchange ?? marketReferenceProfile.exchange ?? stockAnalysisProfile.exchange ?? null,
    country: marketReferenceProfile.country ?? stockAnalysisProfile.country ?? "United States",
    sector: stockAnalysisProfile.sector ?? null,
    industry: marketReferenceProfile.industry ?? stockAnalysisProfile.industry ?? null,
    description: marketReferenceProfile.description ?? stockAnalysisProfile.description ?? null,
    website,
    investorRelationsUrl,
  };
}

export function companyMediaDiscoveryFeed(profile: Pick<CompanySubscriptionProfile, "ticker" | "companyName">): string {
  const query = encodeURIComponent(`\"${profile.companyName}\" (${profile.ticker} OR earnings OR guidance OR acquisition OR regulation)`);
  return `https://www.bing.com/news/search?q=${query}&format=rss&mkt=en-US&setlang=en-US`;
}
