export type MassiveBar = {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  vw?: number;
  v: number;
};

type MassiveBarsResponse = {
  status?: string;
  results?: MassiveBar[];
  error?: string;
  message?: string;
};

export async function fetchMassiveBars(options: {
  apiKey: string;
  ticker: string;
  multiplier: number;
  timespan: "minute" | "day";
  from: number | string;
  to: number | string;
  fetchImpl?: typeof fetch;
  maxAttempts?: number;
  retryDelayMs?: number;
}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const ticker = encodeURIComponent(options.ticker.toUpperCase());
  const url = new URL(`https://api.massive.com/v2/aggs/ticker/${ticker}/range/${options.multiplier}/${options.timespan}/${options.from}/${options.to}`);
  url.searchParams.set("adjusted", "true");
  url.searchParams.set("sort", "asc");
  url.searchParams.set("limit", "50000");
  const maxAttempts = Math.max(1, options.maxAttempts ?? 2);
  let lastMessage = "Massive request failed";
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const response = await fetchImpl(url, { headers: { Authorization: `Bearer ${options.apiKey}` } });
    const payload = await response.json() as MassiveBarsResponse;
    if (response.ok) return { bars: payload.results ?? [], status: payload.status || "OK" };
    lastMessage = payload.message || payload.error || `Massive API ${response.status}`;
    const retryable = response.status === 429 || response.status >= 500;
    if (!retryable || attempt === maxAttempts) throw new Error(lastMessage);
    const retryAfterMs = Number(response.headers.get("retry-after") || 0) * 1_000;
    const delay = Math.min(2_000, retryAfterMs || (options.retryDelayMs ?? 350) * attempt);
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
  throw new Error(lastMessage);
}

export function minuteBenchmark(bars: MassiveBar[], executedAtUtc: string) {
  const timestamp = new Date(executedAtUtc).getTime();
  const minute = Math.floor(timestamp / 60_000) * 60_000;
  const bar = bars.find((item) => item.t === minute);
  if (!bar) return null;
  return {
    price: String(bar.vw ?? bar.c),
    source: bar.vw === undefined ? "massive-1m-close-estimate" : "massive-1m-vwap-estimate",
    benchmarkAt: new Date(bar.t).toISOString(),
  };
}
