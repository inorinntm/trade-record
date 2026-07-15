import { describe, expect, it, vi } from "vitest";
import { fetchMassiveBars, minuteBenchmark } from "../lib/massive";

describe("Massive market data", () => {
  it("uses minute VWAP as an explicitly estimated execution benchmark", () => {
    const bars = [{ t: Date.parse("2026-07-10T13:30:00Z"), o: 100, h: 101, l: 99, c: 100.4, vw: 100.25, v: 1000 }];
    expect(minuteBenchmark(bars, "2026-07-10T13:30:33Z")).toEqual({ price: "100.25", source: "massive-1m-vwap-estimate", benchmarkAt: "2026-07-10T13:30:00.000Z" });
  });

  it("keeps the API key in the authorization header", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: "DELAYED", results: [{ t: 1, o: 1, h: 2, l: 1, c: 2, v: 10 }] }), { status: 200 }));
    const result = await fetchMassiveBars({ apiKey: "secret", ticker: "VT", multiplier: 5, timespan: "minute", from: 1, to: 2, fetchImpl: fetchMock as typeof fetch });
    expect(result).toMatchObject({ status: "DELAYED" });
    const [url, options] = fetchMock.mock.calls[0];
    expect(String(url)).not.toContain("secret");
    expect(options.headers.Authorization).toBe("Bearer secret");
  });

  it("retries a transient rate limit without changing the ticker request", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: "rate limited" }), { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: "OK", results: [] }), { status: 200 }));
    await expect(fetchMassiveBars({
      apiKey: "secret", ticker: "VT", multiplier: 1, timespan: "day", from: "2026-01-01", to: "2026-07-15",
      fetchImpl: fetchMock as typeof fetch, retryDelayMs: 0,
    })).resolves.toMatchObject({ status: "OK" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain("/VT/");
  });
});
