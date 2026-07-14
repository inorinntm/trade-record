import {
  extractHtmlText,
  normalizeExtractedText,
  sha256Hex,
  type FetchLike,
} from "./sec";

export interface IrFeedItem {
  externalId: string;
  title: string;
  url: string;
  publishedAt: string | null;
  author: string | null;
  summary: string | null;
}

export type IrFeedResult =
  | { status: "not-modified"; etag: string | null; lastModified: string | null }
  | {
      status: "ok";
      url: string;
      contentType: string;
      xml: string;
      bytes: Uint8Array;
      snapshotHash: string;
      etag: string | null;
      lastModified: string | null;
      items: IrFeedItem[];
    };

export interface IrFetchedDocument {
  url: string;
  contentType: string;
  bytes: Uint8Array;
  body: string;
  text: string;
  rawContentHash: string;
  contentHash: string;
  etag: string | null;
  lastModified: string | null;
  previewImageUrl: string | null;
  transcriptUrl: string | null;
  downloadUrl: string | null;
}

export interface IrClientOptions {
  userAgent?: string;
  fetchImpl?: FetchLike;
  maxRedirects?: number;
}

function decodeXml(value: string): string {
  const unwrapped = value.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/i, "$1");
  const named: Record<string, string> = { amp: "&", apos: "'", gt: ">", lt: "<", nbsp: " ", quot: '"' };
  const decoded = unwrapped
    .replace(/&#(\d+);/g, (_match, digits: string) => {
      const code = Number(digits);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, digits: string) => {
      const code = Number.parseInt(digits, 16);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
    })
    .replace(/&([a-z][a-z0-9]+);/gi, (match, name: string) => named[name.toLowerCase()] ?? match)
    .trim()
    .replaceAll("â", "’").replaceAll("â", "‘").replaceAll("â", "“").replaceAll("â", "”")
    .replaceAll("â", "—").replaceAll("â", "–").replaceAll("â¦", "…").replaceAll("Â ", " ");
  if (!/(?:Ã.|Â.|â€)/.test(decoded) || [...decoded].some((character) => character.charCodeAt(0) > 255)) return decoded;
  const repaired = new TextDecoder("utf-8", { fatal: false }).decode(Uint8Array.from([...decoded].map((character) => character.charCodeAt(0))));
  return repaired.includes("�") ? decoded : repaired;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function tagBlocks(xml: string, localName: string): string[] {
  const tag = escapeRegExp(localName);
  const expression = new RegExp(`<(?:(?:[\\w.-]+):)?${tag}\\b[^>]*>([\\s\\S]*?)<\\/(?:(?:[\\w.-]+):)?${tag}\\s*>`, "gi");
  return [...xml.matchAll(expression)].map((match) => match[1]);
}

function firstTag(block: string, names: string[]): string | null {
  for (const name of names) {
    const values = tagBlocks(block, name);
    if (values[0] != null) return decodeXml(values[0]);
  }
  return null;
}

function attributeValue(attributes: string, name: string): string | null {
  const match = attributes.match(new RegExp(`(?:^|\\s)${escapeRegExp(name)}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"));
  return match ? decodeXml(match[1] ?? match[2] ?? "") : null;
}

function atomLink(block: string): string | null {
  const candidates = [...block.matchAll(/<(?:(?:[\w.-]+):)?link\b([^>]*)\/?\s*>/gi)]
    .map((match) => ({ href: attributeValue(match[1], "href"), rel: attributeValue(match[1], "rel") }))
    .filter((candidate) => candidate.href);
  return candidates.find((candidate) => !candidate.rel || candidate.rel === "alternate")?.href ?? candidates[0]?.href ?? null;
}

function parseDate(value: string | null): string | null {
  if (!value) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function unwrapDiscoveryUrl(value: string, base: string): string {
  try {
    const candidate = new URL(value, base);
    if (/(?:^|\.)bing\.com$/i.test(candidate.hostname) && /\/news\/apiclick\.aspx$/i.test(candidate.pathname)) {
      const original = candidate.searchParams.get("url");
      if (original) return original;
    }
  } catch {
    // The normal URL validation below will reject malformed values.
  }
  return value;
}

export function canonicalizeIrUrl(value: string, base?: string): string {
  const url = new URL(value, base);
  url.hash = "";
  for (const name of [...url.searchParams.keys()]) {
    if (/^(utm_|fbclid$|gclid$)/i.test(name)) url.searchParams.delete(name);
  }
  url.hostname = url.hostname.toLowerCase();
  if ((url.protocol === "https:" && url.port === "443") || (url.protocol === "http:" && url.port === "80")) url.port = "";
  return url.toString();
}

function isPrivateIpv4(hostname: string): boolean {
  const match = hostname.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return false;
  const octets = match.slice(1).map(Number);
  if (octets.some((part) => part < 0 || part > 255)) return true;
  return octets[0] === 10 || octets[0] === 127 || octets[0] === 0 ||
    (octets[0] === 169 && octets[1] === 254) ||
    (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
    (octets[0] === 192 && octets[1] === 168);
}

export function assertSafeIrUrl(value: string, base?: string): URL {
  const url = new URL(value, base);
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (url.protocol !== "https:") throw new Error("IR feeds and documents must use HTTPS.");
  if (url.username || url.password) throw new Error("IR URLs cannot contain credentials.");
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") ||
      hostname === "::1" || hostname.startsWith("fc") || hostname.startsWith("fd") || hostname.startsWith("fe80:") || isPrivateIpv4(hostname)) {
    throw new Error("IR URL resolves to a local or private address.");
  }
  return url;
}

export function isOfficialIrUrl(candidate: string, companyUrls: Array<string | null | undefined>): boolean {
  let candidateHost: string;
  try { candidateHost = assertSafeIrUrl(candidate).hostname.toLowerCase(); } catch { return false; }
  return companyUrls.some((value) => {
    if (!value) return false;
    try {
      const officialHost = assertSafeIrUrl(value).hostname.toLowerCase();
      const candidateBase = candidateHost.split(".").slice(-2).join(".");
      const officialBase = officialHost.split(".").slice(-2).join(".");
      return candidateHost === officialHost || candidateHost.endsWith(`.${officialHost}`) || officialHost.endsWith(`.${candidateHost}`) || candidateBase === officialBase;
    } catch { return false; }
  });
}

function absoluteMetadataUrl(value: string | null, base: string): string | null {
  if (!value) return null;
  try { return assertSafeIrUrl(decodeXml(value), base).toString(); } catch { return null; }
}

function metaContent(html: string, property: string): string | null {
  const escaped = escapeRegExp(property);
  const first = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["'][^>]*>`, "i"));
  const reversed = html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["'][^>]*>`, "i"));
  return first?.[1] ?? reversed?.[1] ?? null;
}

function linkByPattern(html: string, base: string, pattern: RegExp): string | null {
  const candidates: Array<{ url: string; score: number }> = [];
  for (const match of html.matchAll(/<a\b[^>]*href\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = match[1] ?? match[2] ?? "";
    const label = extractHtmlText(match[3] ?? "");
    if (!pattern.test(`${href} ${label}`)) continue;
    const url = absoluteMetadataUrl(href, base);
    if (!url) continue;
    const score = (/\.pdf(?:$|[?#])/i.test(href) ? 100 : 0) + (/download/i.test(label) ? 35 : 0) +
      (/transcript|prepared remarks/i.test(label) ? 30 : 0) + (/presentation|slides/i.test(label) ? 15 : 0) -
      (/default\.aspx(?:$|[?#])/i.test(href) ? 10 : 0);
    candidates.push({ url, score });
  }
  return candidates.sort((left, right) => right.score - left.score)[0]?.url ?? null;
}

export function parseIrFeed(xml: string, feedUrl: string): IrFeedItem[] {
  const rssItems = tagBlocks(xml, "item");
  const atomEntries = rssItems.length ? [] : tagBlocks(xml, "entry");
  const blocks = rssItems.length ? rssItems : atomEntries;
  const atom = !rssItems.length;
  const seen = new Set<string>();
  const items: IrFeedItem[] = [];

  for (const block of blocks) {
    const title = normalizeExtractedText(firstTag(block, ["title"]) ?? "");
    const discoveredLink = atom ? atomLink(block) ?? firstTag(block, ["link"]) : firstTag(block, ["link"]);
    if (!title || !discoveredLink) continue;
    const rawLink = unwrapDiscoveryUrl(discoveredLink, feedUrl);
    let url: string;
    try {
      url = canonicalizeIrUrl(assertSafeIrUrl(rawLink, feedUrl).toString());
    } catch {
      continue;
    }
    const guid = firstTag(block, atom ? ["id", "guid"] : ["guid", "id"]);
    const publishedAt = parseDate(firstTag(block, atom ? ["published", "updated", "pubDate"] : ["pubDate", "published", "updated"]));
    const externalId = guid?.trim() || url || `${title}:${publishedAt ?? "undated"}`;
    if (seen.has(externalId)) continue;
    seen.add(externalId);
    const summaryHtml = firstTag(block, atom ? ["summary", "content", "description"] : ["description", "encoded", "summary"]);
    const summary = summaryHtml ? extractHtmlText(summaryHtml) || normalizeExtractedText(summaryHtml) : null;
    items.push({
      externalId,
      title,
      url,
      publishedAt,
      author: firstTag(block, ["creator", "author", "source", "name"]),
      summary: summary || null,
    });
  }
  return items;
}

export class IrClient {
  private readonly userAgent: string;
  private readonly fetchImpl: FetchLike;
  private readonly maxRedirects: number;

  constructor(options: IrClientOptions = {}) {
    this.userAgent = options.userAgent?.trim() || "Trade Record Research/1.0";
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.maxRedirects = Math.max(0, Math.min(5, options.maxRedirects ?? 3));
  }

  private async request(urlValue: string, headers: Record<string, string>): Promise<Response> {
    let url = assertSafeIrUrl(urlValue);
    for (let redirects = 0; redirects <= this.maxRedirects; redirects += 1) {
      const response = await this.fetchImpl(url, {
        headers: { "User-Agent": this.userAgent, ...headers },
        redirect: "manual",
      });
      if (![301, 302, 303, 307, 308].includes(response.status)) return response;
      const location = response.headers.get("location");
      if (!location || redirects === this.maxRedirects) throw new Error("IR source exceeded the safe redirect limit.");
      url = assertSafeIrUrl(location, url.toString());
    }
    throw new Error("IR source redirect failed.");
  }

  async fetchFeed(feedUrl: string, conditional: { etag?: string | null; lastModified?: string | null } = {}): Promise<IrFeedResult> {
    const headers: Record<string, string> = { Accept: "application/atom+xml,application/rss+xml,application/xml,text/xml;q=0.9" };
    if (conditional.etag) headers["If-None-Match"] = conditional.etag;
    if (conditional.lastModified) headers["If-Modified-Since"] = conditional.lastModified;
    const response = await this.request(feedUrl, headers);
    if (response.status === 304) {
      return { status: "not-modified", etag: response.headers.get("etag") ?? conditional.etag ?? null, lastModified: response.headers.get("last-modified") ?? conditional.lastModified ?? null };
    }
    if (!response.ok) throw new Error(`IR feed request failed (${response.status}).`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const xml = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    return {
      status: "ok",
      url: response.url || feedUrl,
      contentType: response.headers.get("content-type") ?? "application/xml",
      xml,
      bytes,
      snapshotHash: await sha256Hex(bytes),
      etag: response.headers.get("etag"),
      lastModified: response.headers.get("last-modified"),
      items: parseIrFeed(xml, feedUrl),
    };
  }

  async fetchDocument(documentUrl: string): Promise<IrFetchedDocument> {
    const response = await this.request(documentUrl, { Accept: "text/html,application/xhtml+xml,text/plain,application/pdf;q=0.8,*/*;q=0.1" });
    if (!response.ok) throw new Error(`IR document request failed (${response.status}).`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const contentType = response.headers.get("content-type") ?? "application/octet-stream";
    const body = /(?:html|xml|text|json)/i.test(contentType) ? new TextDecoder("utf-8", { fatal: false }).decode(bytes) : "";
    const text = /html|xml/i.test(contentType) ? extractHtmlText(body) : normalizeExtractedText(body);
    return {
      url: response.url || documentUrl,
      contentType,
      bytes,
      body,
      text,
      rawContentHash: await sha256Hex(bytes),
      contentHash: await sha256Hex(normalizeExtractedText(text)),
      etag: response.headers.get("etag"),
      lastModified: response.headers.get("last-modified"),
      previewImageUrl: /html/i.test(contentType) ? absoluteMetadataUrl(metaContent(body, "og:image") ?? metaContent(body, "twitter:image"), response.url || documentUrl) : null,
      transcriptUrl: /html/i.test(contentType) ? linkByPattern(body, response.url || documentUrl, /transcript|prepared remarks|listen to webcast|webcast|replay/i) : null,
      downloadUrl: /pdf/i.test(contentType) ? response.url || documentUrl : /html/i.test(contentType) ? linkByPattern(body, response.url || documentUrl, /download|pdf|presentation|slides/i) : null,
    };
  }
}
