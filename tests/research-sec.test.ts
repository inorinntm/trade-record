import { describe, expect, it, vi } from "vitest";
import {
  SecClient,
  buildSecArchiveUrl,
  filingsAfterSecCursor,
  isLowSignalSecDocumentLabel,
  isRelevantSecForm,
  normalizeCik,
  parseSecSubmissions,
  parseTickerExchangePayload,
  validateSecUserAgent,
} from "../lib/research/connectors/sec";

describe("SEC research connector", () => {
  it("resolves ticker rows from the official ticker/exchange shape", () => {
    const payload = {
      fields: ["cik", "name", "ticker", "exchange"],
      data: [[1045810, "NVIDIA CORP", "NVDA", "Nasdaq"], [1067983, "BERKSHIRE HATHAWAY INC", "BRK-B", "NYSE"]],
    };
    expect(parseTickerExchangePayload(payload, "nvda")).toEqual({ ticker: "NVDA", cik: "0001045810", name: "NVIDIA CORP", exchange: "Nasdaq" });
    expect(parseTickerExchangePayload(payload, "BRK.B")?.cik).toBe("0001067983");
    expect(normalizeCik(1045810)).toBe("0001045810");
  });

  it("keeps the required filing families and builds canonical archive URLs", () => {
    for (const form of ["10-K", "10-Q/A", "8-K", "6-K", "20-F", "S-1/A", "S-3", "424B4", "424B5", "SC 13D", "DEF 14A"]) {
      expect(isRelevantSecForm(form), form).toBe(true);
    }
    for (const form of ["3", "4/A", "5", "424B2", "424B3", "SC 13G/A", "SCHEDULE 13G"]) expect(isRelevantSecForm(form), form).toBe(false);
    for (const label of ["Form 4 · 2026-07-14", "SEC Form 144 - Filing", "SC 13G/A · 2026-04-29", "424B2 · 2026-07-10", "SD · 2026-05-28"]) {
      expect(isLowSignalSecDocumentLabel(label), label).toBe(true);
    }
    expect(isLowSignalSecDocumentLabel("10-Q · 2026-03-31")).toBe(false);
    expect(isRelevantSecForm("UPLOAD")).toBe(false);
    expect(buildSecArchiveUrl("0001045810", "0001045810-26-000123", "nvda-20260714.htm"))
      .toBe("https://www.sec.gov/Archives/edgar/data/1045810/000104581026000123/nvda-20260714.htm");
    expect(buildSecArchiveUrl("0001045810", "0001045810-26-000124", "xslF345X05/primary_doc.xml"))
      .toBe("https://www.sec.gov/Archives/edgar/data/1045810/000104581026000124/xslF345X05/primary_doc.xml");
    expect(() => buildSecArchiveUrl("0001045810", "0001045810-26-000124", "../private.xml")).toThrow(/invalid/i);

    const filings = parseSecSubmissions({
      cik: "1045810",
      filings: { recent: {
        accessionNumber: ["0001045810-26-000123", "0001045810-26-000124"],
        form: ["8-K", "UPLOAD"],
        filingDate: ["2026-07-14", "2026-07-14"],
        reportDate: ["2026-07-14", ""],
        acceptanceDateTime: ["20260714163001", "20260714163101"],
        primaryDocument: ["nvda-20260714.htm", "message.txt"],
        primaryDocDescription: ["CURRENT REPORT", ""],
        items: ["2.02,9.01", ""], size: [12345, 10], isXBRL: [1, 0], isInlineXBRL: [1, 0],
      } },
    });
    expect(filings).toHaveLength(1);
    expect(filings[0]).toMatchObject({ externalId: "sec:0001045810-26-000123:nvda-20260714.htm", form: "8-K", accessionNumber: "0001045810-26-000123", isXbrl: true });
  });

  it("uses the latest accession as a forward-only cursor", () => {
    const filings = ["0003", "0002", "0001"].map((accessionNumber) => ({ accessionNumber })) as Array<ReturnType<typeof parseSecSubmissions>[number]>;
    expect(filingsAfterSecCursor(filings, null)).toEqual(filings);
    expect(filingsAfterSecCursor(filings, "0002")).toEqual([filings[0]]);
    expect(filingsAfterSecCursor(filings, "0003")).toEqual([]);
  });

  it("requires a real contact email in the declared user agent", () => {
    expect(() => validateSecUserAgent("Trade Record Research")).toThrow(/contact email/i);
    expect(() => validateSecUserAgent("Trade Record Research your-email@example.com")).toThrow(/contact email/i);
    expect(validateSecUserAgent("Trade Record Research ops@real-domain.test")).toBe("Trade Record Research ops@real-domain.test");
  });

  it("declares its user agent and serializes requests at one per second", async () => {
    let clock = 0;
    const requestTimes: number[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestTimes.push(clock);
      expect(new Headers(init?.headers).get("user-agent")).toBe("Trade Record Research ops@research-tool.app");
      expect(new Headers(init?.headers).get("accept-encoding")).toBe("gzip, deflate");
      const url = String(input);
      if (url.includes("company_tickers_exchange")) return new Response(JSON.stringify({ fields: ["cik", "name", "ticker", "exchange"], data: [[1045810, "NVIDIA CORP", "NVDA", "Nasdaq"]] }));
      return new Response(JSON.stringify({ cik: "1045810", filings: { recent: { accessionNumber: [], form: [], primaryDocument: [] } } }));
    });
    const client = new SecClient({
      userAgent: "Trade Record Research ops@research-tool.app",
      fetchImpl: fetchMock,
      now: () => clock,
      sleep: async (milliseconds) => { clock += milliseconds; },
    });
    await client.resolveTicker("NVDA");
    await client.listCompanyFilings("1045810");
    expect(requestTimes).toEqual([0, 1_000]);
  });
});
