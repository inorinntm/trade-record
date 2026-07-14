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
}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const ticker = encodeURIComponent(options.ticker.toUpperCase());
  const url = new URL(`https://api.massive.com/v2/aggs/ticker/${ticker}/range/${options.multiplier}/${options.timespan}/${options.from}/${options.to}`);
  url.searchParams.set("adjusted", "true");
  url.searchParams.set("sort", "asc");
  url.searchParams.set("limit", "50000");
  const response = await fetchImpl(url, { headers: { Authorization: `Bearer ${options.apiKey}` } });
  const payload = await response.json() as MassiveBarsResponse;
  if (!response.ok) throw new Error(payload.message || payload.error || `Massive API ${response.status}`);
  return { bars: payload.results ?? [], status: payload.status || "OK" };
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
