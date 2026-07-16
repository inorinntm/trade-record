export const SEC_TICKER_EXCHANGE_URL = "https://www.sec.gov/files/company_tickers_exchange.json";
export const SEC_SUBMISSIONS_URL = "https://data.sec.gov/submissions";
export const SEC_ARCHIVES_URL = "https://www.sec.gov/Archives/edgar/data";

// Stay far below the SEC's published 10 requests/second ceiling. A single
// personal-research workflow does not benefit from approaching that limit.
const DEFAULT_MIN_REQUEST_INTERVAL_MS = 1_000;
const CONTACT_EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface SecCompanyIdentity {
  ticker: string;
  cik: string;
  name: string;
  exchange: string | null;
}

export interface SecFiling {
  externalId: string;
  accessionNumber: string;
  form: string;
  filingDate: string;
  reportDate: string | null;
  acceptedAt: string | null;
  primaryDocument: string;
  primaryDocumentDescription: string | null;
  items: string | null;
  size: number | null;
  isXbrl: boolean;
  isInlineXbrl: boolean;
  canonicalUrl: string;
}

export interface SecFetchedDocument {
  url: string;
  contentType: string;
  bytes: Uint8Array;
  html: string;
  text: string;
  rawContentHash: string;
  contentHash: string;
  etag: string | null;
  lastModified: string | null;
}

export interface SecClientOptions {
  userAgent: string;
  fetchImpl?: FetchLike;
  minRequestIntervalMs?: number;
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
}

export class SecRateLimitError extends Error {
  readonly retryAfterMs: number;

  constructor(message: string, retryAfterMs: number) {
    super(message);
    this.name = "SecRateLimitError";
    this.retryAfterMs = retryAfterMs;
  }
}

export function validateSecUserAgent(value: string): string {
  const userAgent = value.trim();
  if (!userAgent) throw new Error("SEC_USER_AGENT is required for SEC automated access.");
  if (!CONTACT_EMAIL_PATTERN.test(userAgent) || /your-email|sample|example\.com/i.test(userAgent)) {
    throw new Error("SEC_USER_AGENT must identify this app and include a real contact email, for example: Trade Record Research admin@your-domain.com");
  }
  return userAgent;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : value == null ? "" : String(value).trim();
}

function asBoolean(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || asString(value).toLowerCase() === "true";
}

function normalizeTicker(value: string): string {
  return value.trim().toUpperCase().replaceAll(".", "-");
}

export function normalizeCik(value: string | number): string {
  const digits = String(value).replace(/\D/g, "");
  if (!digits || digits.length > 10) throw new Error("Invalid SEC CIK.");
  return digits.padStart(10, "0");
}

export function isRelevantSecForm(value: string): boolean {
  const form = value.trim().toUpperCase().replace(/\s+/g, " ");
  const amendable = /\/A$/.test(form) ? form.slice(0, -2) : form;
  if (["10-K", "10-Q", "8-K", "6-K", "20-F", "S-1", "S-3"].includes(amendable)) return true;
  // 424B2/3 filings are frequently routine structured-note supplements for
  // large financial institutions and overwhelm a personal-equity workflow.
  // Keep the offering forms that normally represent a material priced raise.
  if (/^424B[45]$/i.test(amendable)) return true;
  if (/^(?:SC |SCHEDULE )?13D$/i.test(amendable)) return true;
  return amendable === "DEF 14A" || amendable === "DEF14A";
}

export function isLowSignalSecDocumentLabel(value: string): boolean {
  const label = value.trim().replace(/^(?:SEC\s+)?Form\s+/i, "");
  return /^(?:(?:3|4|5)(?:\/A)?|144(?:\/A)?|SD(?:\/A)?|424B[12378]|(?:SC |SCHEDULE )?13G(?:\/A)?)(?:\s|\u00b7|-|$)/i.test(label);
}

export function parseTickerExchangePayload(payload: unknown, requestedTicker: string): SecCompanyIdentity | null {
  const target = normalizeTicker(requestedTicker);
  const root = asRecord(payload);
  const fields = Array.isArray(root.fields) ? root.fields.map(asString) : [];
  const data = Array.isArray(root.data) ? root.data : [];

  if (fields.length && data.length) {
    const fieldIndex = new Map(fields.map((field, index) => [field.toLowerCase(), index]));
    const cikIndex = fieldIndex.get("cik") ?? 0;
    const nameIndex = fieldIndex.get("name") ?? 1;
    const tickerIndex = fieldIndex.get("ticker") ?? 2;
    const exchangeIndex = fieldIndex.get("exchange") ?? 3;
    for (const candidate of data) {
      if (!Array.isArray(candidate) || normalizeTicker(asString(candidate[tickerIndex])) !== target) continue;
      return {
        ticker: asString(candidate[tickerIndex]).toUpperCase(),
        cik: normalizeCik(asString(candidate[cikIndex])),
        name: asString(candidate[nameIndex]),
        exchange: asString(candidate[exchangeIndex]) || null,
      };
    }
  }

  // Also accept the object-shaped company_tickers.json payload for resilience.
  for (const candidate of Object.values(root)) {
    const row = asRecord(candidate);
    const ticker = asString(row.ticker);
    if (!ticker || normalizeTicker(ticker) !== target) continue;
    return {
      ticker: ticker.toUpperCase(),
      cik: normalizeCik(asString(row.cik_str ?? row.cik)),
      name: asString(row.title ?? row.name),
      exchange: asString(row.exchange) || null,
    };
  }
  return null;
}

export function buildSecArchiveUrl(cik: string | number, accessionNumber: string, primaryDocument: string): string {
  const cikPath = String(Number(normalizeCik(cik)));
  const accessionPath = accessionNumber.replace(/[^0-9]/g, "");
  const rawDocument = primaryDocument.trim().replace(/^\/+/, "");
  const segments = rawDocument.split("/");
  const safeSegments = segments.length <= 3 && segments.every((segment) => segment.length > 0 && segment !== "." && segment !== ".." && /^[a-zA-Z0-9._-]+$/.test(segment));
  if (!accessionPath || !rawDocument || !safeSegments) {
    throw new Error("Invalid SEC filing archive path.");
  }
  return `${SEC_ARCHIVES_URL}/${cikPath}/${accessionPath}/${segments.map(encodeURIComponent).join("/")}`;
}

export function parseSecSubmissions(payload: unknown, relevantOnly = true): SecFiling[] {
  const root = asRecord(payload);
  const cik = normalizeCik(asString(root.cik));
  const recent = asRecord(asRecord(root.filings).recent);
  const accessions = Array.isArray(recent.accessionNumber) ? recent.accessionNumber : [];
  const read = (field: string, index: number): unknown => {
    const values = recent[field];
    return Array.isArray(values) ? values[index] : undefined;
  };

  const filings: SecFiling[] = [];
  for (let index = 0; index < accessions.length; index += 1) {
    const accessionNumber = asString(accessions[index]);
    const form = asString(read("form", index));
    const primaryDocument = asString(read("primaryDocument", index));
    if (!accessionNumber || !form || !primaryDocument || (relevantOnly && !isRelevantSecForm(form))) continue;
    const sizeValue = Number(read("size", index));
    filings.push({
      externalId: `sec:${accessionNumber}:${primaryDocument}`,
      accessionNumber,
      form,
      filingDate: asString(read("filingDate", index)),
      reportDate: asString(read("reportDate", index)) || null,
      acceptedAt: asString(read("acceptanceDateTime", index)) || null,
      primaryDocument,
      primaryDocumentDescription: asString(read("primaryDocDescription", index)) || null,
      items: asString(read("items", index)) || null,
      size: Number.isFinite(sizeValue) ? sizeValue : null,
      isXbrl: asBoolean(read("isXBRL", index)),
      isInlineXbrl: asBoolean(read("isInlineXBRL", index)),
      canonicalUrl: buildSecArchiveUrl(cik, accessionNumber, primaryDocument),
    });
  }
  return filings;
}

export function filingsAfterSecCursor(filings: SecFiling[], cursor: string | null | undefined): SecFiling[] {
  const normalizedCursor = cursor?.trim();
  if (!normalizedCursor) return filings;
  const cursorIndex = filings.findIndex((filing) => filing.accessionNumber === normalizedCursor);
  // If the cursor has fallen out of the SEC's recent window, establish a new
  // bounded baseline from the newest filings instead of crawling old history.
  if (cursorIndex < 0) return filings.slice(0, 20);
  return filings.slice(0, cursorIndex);
}

function decodeHtmlEntities(value: string): string {
  const named: Record<string, string> = {
    amp: "&", apos: "'", gt: ">", lt: "<", nbsp: " ", quot: '"', ensp: " ", emsp: " ", ndash: "–", mdash: "—",
  };
  return value
    .replace(/&#(\d+);/g, (_match, digits: string) => {
      const code = Number(digits);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, digits: string) => {
      const code = Number.parseInt(digits, 16);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
    })
    .replace(/&([a-z][a-z0-9]+);/gi, (match, name: string) => named[name.toLowerCase()] ?? match);
}

export function normalizeExtractedText(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/\r\n?/g, "\n")
    .replace(/[\t\f\v ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractHtmlText(html: string): string {
  const withoutNonContent = html
    .replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--([\s\S]*?)-->/g, " ");
  const withBreaks = withoutNonContent
    .replace(/<(br|hr)\b[^>]*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|article|header|footer|li|tr|h[1-6]|table)>/gi, "\n");
  return normalizeExtractedText(decodeHtmlEntities(withBreaks.replace(/<[^>]+>/g, " ")));
}

export async function sha256Hex(input: string | ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = typeof input === "string"
    ? new TextEncoder().encode(input)
    : input instanceof Uint8Array
      ? input
      : new Uint8Array(input);
  const digestInput = new Uint8Array(bytes.byteLength);
  digestInput.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", digestInput.buffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function retryAfterMilliseconds(response: Response): number {
  const raw = response.headers.get("retry-after");
  if (!raw) return 1_000;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1_000);
  const timestamp = Date.parse(raw);
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - Date.now()) : 1_000;
}

export class SecClient {
  private readonly userAgent: string;
  private readonly fetchImpl: FetchLike;
  private readonly minRequestIntervalMs: number;
  private readonly clock: () => number;
  private readonly sleepImpl: (milliseconds: number) => Promise<void>;
  private nextRequestAt = 0;
  private requestGate: Promise<void> = Promise.resolve();

  constructor(options: SecClientOptions) {
    this.userAgent = validateSecUserAgent(options.userAgent);
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.minRequestIntervalMs = Math.max(DEFAULT_MIN_REQUEST_INTERVAL_MS, options.minRequestIntervalMs ?? DEFAULT_MIN_REQUEST_INTERVAL_MS);
    this.clock = options.now ?? Date.now;
    this.sleepImpl = options.sleep ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  }

  private async waitForRateLimit(): Promise<void> {
    const turn = this.requestGate.then(async () => {
      const waitMs = Math.max(0, this.nextRequestAt - this.clock());
      if (waitMs > 0) await this.sleepImpl(waitMs);
      this.nextRequestAt = Math.max(this.nextRequestAt, this.clock()) + this.minRequestIntervalMs;
    });
    this.requestGate = turn.catch(() => undefined);
    await turn;
  }

  private async request(url: string, accept: string): Promise<Response> {
    const parsed = new URL(url);
    if (!["www.sec.gov", "data.sec.gov"].includes(parsed.hostname)) throw new Error("Refusing a non-SEC URL.");
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await this.waitForRateLimit();
      const response = await this.fetchImpl(parsed, {
        headers: { "User-Agent": this.userAgent, Accept: accept, "Accept-Encoding": "gzip, deflate" },
        redirect: "follow",
      });
      if (response.ok) return response;
      if (response.status === 403) {
        throw new SecRateLimitError("SEC rejected the declared automated request; pause SEC access for ten minutes.", 600_000);
      }
      if (response.status !== 429 && response.status < 500) {
        throw new Error(`SEC request failed (${response.status}) for ${parsed.pathname}.`);
      }
      const retryMs = Math.min(30_000, retryAfterMilliseconds(response) * (attempt + 1));
      if (attempt === 2) throw new SecRateLimitError(`SEC request remained unavailable (${response.status}).`, retryMs);
      await this.sleepImpl(retryMs);
    }
    throw new Error("SEC request failed.");
  }

  async resolveTicker(ticker: string): Promise<SecCompanyIdentity> {
    const response = await this.request(SEC_TICKER_EXCHANGE_URL, "application/json");
    const match = parseTickerExchangePayload(await response.json(), ticker);
    if (!match) throw new Error(`SEC CIK mapping was not found for ${ticker.trim().toUpperCase()}.`);
    return match;
  }

  async listCompanyFilings(cik: string | number): Promise<SecFiling[]> {
    const normalizedCik = normalizeCik(cik);
    const response = await this.request(`${SEC_SUBMISSIONS_URL}/CIK${normalizedCik}.json`, "application/json");
    return parseSecSubmissions(await response.json());
  }

  async fetchFiling(filing: Pick<SecFiling, "canonicalUrl">): Promise<SecFetchedDocument> {
    const response = await this.request(filing.canonicalUrl, "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1");
    const bytes = new Uint8Array(await response.arrayBuffer());
    const html = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    const text = extractHtmlText(html);
    return {
      url: response.url || filing.canonicalUrl,
      contentType: response.headers.get("content-type") ?? "text/html",
      bytes,
      html,
      text,
      rawContentHash: await sha256Hex(bytes),
      contentHash: await sha256Hex(normalizeExtractedText(text)),
      etag: response.headers.get("etag"),
      lastModified: response.headers.get("last-modified"),
    };
  }
}
