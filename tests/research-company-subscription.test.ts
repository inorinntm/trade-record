import { describe, expect, it, vi } from "vitest";
import {
  companyMediaDiscoveryFeed,
  discoverInvestorRelationsUrl,
  parseMassiveTickerProfile,
  parseStockAnalysisCompanyProfile,
  resolveCompanySubscriptionProfile,
} from "../lib/research/company-subscription";

describe("one-click research company subscription", () => {
  it("uses the exact SEC ticker identity and enriches optional company details", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("company_tickers_exchange")) {
        return new Response(JSON.stringify({
          fields: ["cik", "name", "ticker", "exchange"],
          data: [[789019, "MICROSOFT CORP", "MSFT", "Nasdaq"]],
        }));
      }
      if (url.includes("api.massive.com")) {
        return new Response(JSON.stringify({ results: {
          ticker: "MSFT",
          name: "Microsoft Corporation",
          primary_exchange: "XNAS",
          locale: "us",
          sic_description: "Services-Prepackaged Software",
          description: "A software and cloud services company.",
          homepage_url: "https://www.microsoft.com/",
        } }));
      }
      return new Response("not found", { status: 404 });
    });

    const profile = await resolveCompanySubscriptionProfile({
      ticker: "msft",
      secUserAgent: "Trade Record Research ops@research-tool.app",
      massiveApiKey: "test-key",
      fetchImpl: fetchMock,
    });

    expect(profile).toMatchObject({
      ticker: "MSFT",
      companyName: "Microsoft Corporation",
      legalName: "MICROSOFT CORP",
      cik: "0000789019",
      exchange: "Nasdaq",
      country: "United States",
      website: "https://www.microsoft.com/",
      investorRelationsUrl: "https://www.microsoft.com/en-us/investor/default",
    });
  });

  it("parses optional market profiles and builds a company-specific media feed", () => {
    expect(parseMassiveTickerProfile({ results: { name: "Microsoft Corporation", locale: "us" } }))
      .toMatchObject({ companyName: "Microsoft Corporation", country: "United States" });
    const feed = companyMediaDiscoveryFeed({ ticker: "MSFT", companyName: "Microsoft Corporation" });
    expect(feed).toContain("bing.com/news/search");
    expect(decodeURIComponent(feed)).toContain('"Microsoft Corporation" (MSFT OR earnings');
  });

  it("parses and verifies the StockAnalysis identity used to discover a generic company website", () => {
    const html = `<script>data:{info:{type:"stocks",ticker:"AMD",nameFull:"Advanced Micro Devices, Inc.",exchange:"NASDAQ",cik:"0000002488"},uses:{}},{type:"data",data:{profile:{name:"Advanced Micro Devices, Inc.",country:"United States",industry:{value:"Semiconductors"},sector:{value:"Technology"}},description:"Chip designer",contact:{website:"https://www.amd.com"}}}</script>`;
    expect(parseStockAnalysisCompanyProfile(html, "AMD")).toMatchObject({
      ticker: "AMD",
      companyName: "Advanced Micro Devices, Inc.",
      cik: "0000002488",
      website: "https://www.amd.com",
      sector: "Technology",
      industry: "Semiconductors",
    });
    expect(parseStockAnalysisCompanyProfile(html, "INTC")).toEqual({});
  });

  it("discovers an official investor-relations link from the company website", () => {
    expect(discoverInvestorRelationsUrl(`
      <footer><a href="https://investors.example.com/">Investor Relations</a></footer>
    `, "https://www.example.com/")).toBe("https://investors.example.com/");
    expect(discoverInvestorRelationsUrl(`
      <a href="https://unrelated.example.net/investors">Investor Relations</a>
    `, "https://www.example.com/")).toBeNull();
    expect(discoverInvestorRelationsUrl(`
      <a href="https://example.gcs-web.com/">Investor Relations</a>
    `, "https://www.example.com/")).toBe("https://example.gcs-web.com/");
  });

  it("uses a verified StockAnalysis profile to find the official IR page without a market API key", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("company_tickers_exchange")) return new Response(JSON.stringify({
        fields: ["cik", "name", "ticker", "exchange"],
        data: [[2488, "ADVANCED MICRO DEVICES INC", "AMD", "Nasdaq"]],
      }));
      if (url.includes("stockanalysis.com/stocks/amd/company")) return new Response(
        'data:{info:{type:"stocks",ticker:"AMD",nameFull:"Advanced Micro Devices, Inc.",exchange:"NASDAQ",cik:"0000002488"},uses:{}},{type:"data",data:{profile:{name:"Advanced Micro Devices, Inc.",country:"United States",industry:{value:"Semiconductors"},sector:{value:"Technology"}},description:"Chip designer",contact:{website:"https://www.amd.com"}}}',
        { headers: { "content-type": "text/html" } },
      );
      if (url === "https://www.amd.com") return new Response('<footer><a href="https://ir.amd.com/">Investor Relations</a></footer>', { headers: { "content-type": "text/html" } });
      return new Response("not found", { status: 404 });
    });
    const profile = await resolveCompanySubscriptionProfile({
      ticker: "AMD",
      secUserAgent: "Trade Record Research ops@research-tool.app",
      fetchImpl: fetchMock,
    });
    expect(profile).toMatchObject({
      ticker: "AMD",
      cik: "0000002488",
      companyName: "Advanced Micro Devices, Inc.",
      website: "https://www.amd.com",
      investorRelationsUrl: "https://ir.amd.com/",
      sector: "Technology",
    });
  });

  it("uses verified Apple and JPMorganChase investor profiles", async () => {
    const identities: Record<string, [number, string, string, string]> = {
      AAPL: [320193, "Apple Inc.", "AAPL", "Nasdaq"],
      JPM: [19617, "JPMorgan Chase & Co.", "JPM", "NYSE"],
    };
    for (const ticker of ["AAPL", "JPM"]) {
      const fetchMock = vi.fn(async () => new Response(JSON.stringify({ fields: ["cik", "name", "ticker", "exchange"], data: [identities[ticker]] })));
      const profile = await resolveCompanySubscriptionProfile({
        ticker,
        secUserAgent: "Trade Record Research ops@research-tool.app",
        fetchImpl: fetchMock,
      });
      expect(profile.investorRelationsUrl).toContain(ticker === "AAPL" ? "investor.apple.com" : "jpmorganchase.com/ir");
    }
  });

  it("falls back to the exact market reference match while SEC is temporarily unavailable", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("company_tickers_exchange")) return new Response("rate limited", { status: 403 });
      return new Response(JSON.stringify({ results: {
        ticker: "MSFT",
        name: "Microsoft Corp",
        cik: "0000789019",
        primary_exchange: "XNAS",
        locale: "us",
      } }));
    });
    const profile = await resolveCompanySubscriptionProfile({
      ticker: "MSFT",
      secUserAgent: "Trade Record Research ops@research-tool.app",
      massiveApiKey: "test-key",
      fetchImpl: fetchMock,
    });
    expect(profile).toMatchObject({ ticker: "MSFT", companyName: "Microsoft Corp", cik: "0000789019", exchange: "XNAS" });
  });
});
