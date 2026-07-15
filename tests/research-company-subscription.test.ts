import { describe, expect, it, vi } from "vitest";
import {
  companyMediaDiscoveryFeed,
  parseMassiveTickerProfile,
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
    expect(decodeURIComponent(feed)).toContain('"Microsoft Corporation" OR MSFT');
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
