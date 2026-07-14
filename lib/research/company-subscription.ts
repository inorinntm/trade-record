import { SecClient, type FetchLike } from "./connectors/sec";

export type CompanySubscriptionProfile = {
  ticker: string;
  companyName: string;
  legalName: string;
  cik: string | null;
  exchange: string | null;
  country: string | null;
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
  MSFT: {
    website: "https://www.microsoft.com/",
    investorRelationsUrl: "https://www.microsoft.com/en-us/investor/default",
  },
  NVDA: {
    website: "https://www.nvidia.com/",
    investorRelationsUrl: "https://investor.nvidia.com/",
  },
};

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function optionalCik(value: unknown): string | null {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits && digits.length <= 10 ? digits.padStart(10, "0") : null;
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
  const [secIdentity, marketProfile] = await Promise.all([secIdentityPromise, marketProfilePromise]);
  if (!secIdentity && !marketProfile.companyName) {
    throw new Error(`Could not resolve ${ticker} from SEC or the configured market reference provider.`);
  }
  const known = knownOfficialProfiles[ticker];
  return {
    ticker: secIdentity?.ticker ?? marketProfile.ticker ?? ticker,
    companyName: marketProfile.companyName ?? secIdentity?.name ?? ticker,
    legalName: secIdentity?.name ?? marketProfile.companyName ?? ticker,
    cik: secIdentity?.cik ?? marketProfile.cik ?? null,
    exchange: secIdentity?.exchange ?? marketProfile.exchange ?? null,
    country: marketProfile.country ?? "United States",
    industry: marketProfile.industry ?? null,
    description: marketProfile.description ?? null,
    website: known?.website ?? marketProfile.website ?? null,
    investorRelationsUrl: known?.investorRelationsUrl ?? null,
  };
}

export function companyMediaDiscoveryFeed(profile: Pick<CompanySubscriptionProfile, "ticker" | "companyName">): string {
  const query = encodeURIComponent(`\"${profile.companyName}\" OR ${profile.ticker}`);
  return `https://www.bing.com/news/search?q=${query}&format=rss&mkt=en-US&setlang=en-US`;
}
