import { describe, expect, it, vi } from "vitest";
import {
  IrClient,
  assertSafeIrUrl,
  discoverIrFeedUrls,
  isOfficialIrUrl,
  parseIrFeed,
  parseIrListingPage,
} from "../lib/research/connectors/ir";
import { classifyFeedDocument, isMaterialCompanyNews, isMaterialOfficialDisclosure } from "../lib/research/activity-classification";
import { detectFutureActivity } from "../lib/research/future-activity-detection";

describe("IR RSS/Atom connector", () => {
  it("keeps market-relevant official updates and filters promotional newsroom noise", () => {
    expect(isMaterialOfficialDisclosure({ title: "Apple to increase spend with Broadcom by billions", summary: null })).toBe(true);
    expect(isMaterialOfficialDisclosure({ title: "Apple reports second quarter results", summary: null })).toBe(true);
    expect(isMaterialOfficialDisclosure({ title: "2026 Proxy Statement", summary: null })).toBe(true);
    expect(isMaterialOfficialDisclosure({ title: "Major League Soccer returns to Apple TV tomorrow", summary: null })).toBe(false);
    expect(isMaterialOfficialDisclosure({ title: "Shareholder Info", summary: null })).toBe(false);
    expect(isMaterialOfficialDisclosure({ title: "Gamers save $35 during a summer promotion", summary: null })).toBe(false);
    expect(isMaterialOfficialDisclosure({ title: "Apple Creator Studio gets smarter, faster, and more connected", summary: null })).toBe(false);
    expect(isMaterialOfficialDisclosure({ title: "Apple unveils innovative features across services", summary: null })).toBe(false);
    expect(isMaterialOfficialDisclosure({ title: "NVIDIA launches next-generation Blackwell platform", summary: null })).toBe(true);
  });

  it("keeps thesis-relevant company news and rejects generic stock content", () => {
    expect(isMaterialCompanyNews({ title: "Apple raises guidance after quarterly earnings", summary: null })).toBe(true);
    expect(isMaterialCompanyNews({ title: "JPMorgan increases provision for credit losses", summary: null })).toBe(true);
    expect(isMaterialCompanyNews({ title: "Top 5 stocks to buy now", summary: "Apple is on the list." })).toBe(false);
    expect(isMaterialCompanyNews({ title: "Apple TV announces a new celebrity show", summary: null })).toBe(false);
  });

  it("extracts material documents and dated events from an official IR page", () => {
    const items = parseIrListingPage(`
      <section><h2>Quarterly Earnings</h2>
        <div><span>2Q26 Earnings Press Release</span><a href="/documents/2q26-earnings.pdf">View document</a></div>
        <div><span>2Q26 Earnings Transcript</span><a href="/documents/2q26-transcript.pdf">View document</a></div>
      </section>
      <section><h2>Events &amp; Presentations</h2>
        <div><span>Third-Quarter 2026 Earnings Conference Call</span><time>Oct 13, 2026 at 8:30 AM ET</time><a href="/events/q3-2026">Press release</a></div>
      </section>
      <footer><a href="/privacy">Privacy</a></footer>
    `, "https://www.example.com/ir");
    expect(items).toHaveLength(3);
    expect(items.map((item) => item.title)).toEqual([
      "2Q26 Earnings Press Release",
      "2Q26 Earnings Transcript",
      "Third-Quarter 2026 Earnings Conference Call",
    ]);
    expect(items[2].publishedAt).toBe("2026-10-13T12:30:00.000Z");
  });

  it("discovers an official RSS/Atom fallback from a generic IR page", () => {
    expect(discoverIrFeedUrls(`
      <link rel="alternate" type="application/rss+xml" href="/news/rss.xml">
      <a href="https://unrelated.example.net/feed.xml">RSS</a>
    `, "https://ir.example.com/")).toEqual(["https://ir.example.com/news/rss.xml"]);
  });

  it("parses RSS, preserves GUID identity and canonicalizes tracking URLs", () => {
    const rss = `<?xml version="1.0"?><rss version="2.0"><channel>
      <item><guid isPermaLink="false">release-42</guid><title><![CDATA[Quarterly results &amp; outlook]]></title>
      <link>https://investor.example.com/news/results?utm_source=rss</link>
      <pubDate>Tue, 14 Jul 2026 12:00:00 GMT</pubDate><description><![CDATA[<p>Revenue increased.</p>]]></description></item>
    </channel></rss>`;
    expect(parseIrFeed(rss, "https://investor.example.com/feed.xml")).toEqual([expect.objectContaining({
      externalId: "release-42",
      title: "Quarterly results & outlook",
      url: "https://investor.example.com/news/results",
      publishedAt: "2026-07-14T12:00:00.000Z",
      summary: "Revenue increased.",
    })]);
  });

  it("parses Atom entries and ignores unsafe item links", () => {
    const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
      <entry><id>tag:example.com,2026:7</id><title>Investor day</title><updated>2026-07-14T09:30:00Z</updated><link rel="alternate" href="https://ir.example.com/events/investor-day"/></entry>
      <entry><id>unsafe</id><title>Unsafe</title><link href="http://127.0.0.1/private"/></entry>
    </feed>`;
    const items = parseIrFeed(atom, "https://ir.example.com/feed.atom");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ externalId: "tag:example.com,2026:7", title: "Investor day", url: "https://ir.example.com/events/investor-day" });
    expect(() => assertSafeIrUrl("https://localhost/feed.xml")).toThrow(/local or private/i);
    expect(() => assertSafeIrUrl("http://ir.example.com/feed.xml")).toThrow(/HTTPS/i);
  });

  it("uses conditional feed requests and recognizes official company hosts", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("if-none-match")).toBe('"v1"');
      expect(headers.get("if-modified-since")).toBe("Tue, 14 Jul 2026 10:00:00 GMT");
      return new Response(null, { status: 304, headers: { etag: '"v1"' } });
    });
    const client = new IrClient({ fetchImpl: fetchMock });
    await expect(client.fetchFeed("https://investor.example.com/feed.xml", { etag: '"v1"', lastModified: "Tue, 14 Jul 2026 10:00:00 GMT" }))
      .resolves.toMatchObject({ status: "not-modified", etag: '"v1"' });
    expect(isOfficialIrUrl("https://news.investor.example.com/feed.xml", ["https://investor.example.com"])).toBe(true);
    expect(isOfficialIrUrl("https://aggregator.example.net/feed.xml", ["https://investor.example.com"])).toBe(false);
  });

  it("preserves the actual publisher and repairs common RSS mojibake", () => {
    const rss = `<?xml version="1.0"?><rss version="2.0"><channel><item>
      <guid>story-1</guid><title>Nvidiaâs new platform â what changed</title>
      <link>https://news.example.com/story</link><source url="https://reuters.com">Reuters</source>
      <description>NVIDIA announced an update.</description></item></channel></rss>`;
    expect(parseIrFeed(rss, "https://news.example.com/feed.xml")[0]).toMatchObject({
      title: "Nvidia’s new platform — what changed",
      author: "Reuters",
    });
  });

  it("unwraps Bing discovery links to the original HTTPS publisher", () => {
    const original = "https://www.reuters.com/technology/nvidia-story";
    const rss = `<?xml version="1.0"?><rss version="2.0"><channel><item>
      <guid>bing-story</guid><title>NVIDIA update</title>
      <link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=${encodeURIComponent(original)}</link>
      <News:Source xmlns:News="https://bing.com/news">Reuters</News:Source>
      <description>NVIDIA announced an update.</description></item></channel></rss>`;
    expect(parseIrFeed(rss, "https://www.bing.com/news/search?q=NVIDIA&format=rss")[0]).toMatchObject({
      url: original,
      author: "Reuters",
    });
  });

  it("prefers the actual PDF and captures preview and webcast links", async () => {
    const html = `<html><head><meta property="og:image" content="/cover.jpg"></head><body>
      <a href="/events/default.aspx">Presentations</a>
      <a href="https://cdn.example.com/deck.pdf">Download PDF</a>
      <a href="/webcast/replay">Listen to Webcast</a></body></html>`;
    const client = new IrClient({ fetchImpl: vi.fn(async () => new Response(html, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    })) });
    await expect(client.fetchDocument("https://investor.example.com/event/1")).resolves.toMatchObject({
      previewImageUrl: "https://investor.example.com/cover.jpg",
      transcriptUrl: "https://investor.example.com/webcast/replay",
      downloadUrl: "https://cdn.example.com/deck.pdf",
    });
  });

  it("classifies an earnings conference call as earnings, not a generic conference", () => {
    expect(classifyFeedDocument("IR_EVENT_RSS", "8/26/2026 : NVIDIA 2nd Quarter FY27 Financial Results", "https://investor.example.com/events-and-presentations/event-details/2026/results"))
      .toEqual({ documentType: "EARNINGS_RELEASE", activityKind: "EARNINGS" });
  });

  it("reads an official event page and uses the future event time instead of the feed publication time", () => {
    expect(detectFutureActivity({
      title: "8/26/2026 : NVIDIA 2nd Quarter FY27 Financial Results",
      url: "https://investor.nvidia.com/events-and-presentations/events-and-presentations/event-details/2026/results/default.aspx",
      text: "NVIDIA 2nd Quarter FY27 Financial Results August 26, 2026 02:00 PM PT Listen to Webcast",
      publishedAt: "2026-07-14T21:27:27.000Z",
      sourceLevel: "A",
      isPrimarySource: true,
      now: new Date("2026-07-15T00:00:00.000Z"),
    })).toMatchObject({
      activityKind: "EARNINGS",
      documentType: "EARNINGS_RELEASE",
      eventAt: "2026-08-26T21:00:00.000Z",
      eventDate: "2026-08-26",
      dateConfidence: "CONFIRMED",
      eventTimeZone: "America/Los_Angeles",
      hasExplicitTime: true,
      directEventDocument: true,
    });
  });

  it("keeps a media-reported earnings date as an expected, source-linked activity", () => {
    expect(detectFutureActivity({
      title: "NVIDIA earnings are due August 26, 2026",
      summary: "The company is scheduled to report second-quarter financial results on August 26, 2026.",
      sourceLevel: "B",
      isPrimarySource: false,
      now: new Date("2026-07-15T00:00:00.000Z"),
    })).toMatchObject({ activityKind: "EARNINGS", eventDate: "2026-08-26", dateConfidence: "EXPECTED", directEventDocument: false });
  });

  it("ignores dated content that is not a material investor activity", () => {
    expect(detectFutureActivity({
      title: "GeForce NOW summer membership promotion",
      summary: "The discount ends August 26, 2026.",
      sourceLevel: "A",
      isPrimarySource: true,
      now: new Date("2026-07-15T00:00:00.000Z"),
    })).toBeNull();
  });

  it("does not turn a past annual meeting replay expiry into a future activity", () => {
    expect(detectFutureActivity({
      title: "NVIDIA Stockholder Meeting Set for June 24; Individuals Can Participate Online",
      summary: "NVIDIA will hold its 2026 Annual Meeting of Stockholders on Wednesday, June 24, at 9 a.m. PT.",
      text: "June 11, 2026. NVIDIA will hold its 2026 Annual Meeting of Stockholders on Wednesday, June 24, at 9 a.m. PT. A replay of the 2026 annual meeting webcast will be available until June 24, 2027.",
      publishedAt: "2026-06-11T21:32:00.000Z",
      sourceLevel: "A",
      isPrimarySource: true,
      now: new Date("2026-07-16T00:00:00.000Z"),
    })).toBeNull();
  });
});
