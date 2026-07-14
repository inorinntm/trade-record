import { describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({
  getD1: vi.fn(),
}));

import { isImportantMarketHeadline, isMarketFlowDocument } from "../lib/research/market-flow";

describe("market information-flow rules", () => {
  it("keeps high-impact macro and geopolitical headlines while excluding unrelated noise", () => {
    expect(isImportantMarketHeadline("US CPI report reshapes Federal Reserve rate outlook")).toBe(true);
    expect(isImportantMarketHeadline("Oil jumps as Strait of Hormuz conflict escalates")).toBe(true);
    expect(isImportantMarketHeadline("Local sports results and weekend weather forecast")).toBe(false);
  });

  it("recognizes market-flow provenance tags in API and database shapes", () => {
    expect(isMarketFlowDocument(["live", "market-flow", "market-news"])).toBe(true);
    expect(isMarketFlowDocument('["live","market-flow","market-scheduled"]')).toBe(true);
    expect(isMarketFlowDocument(["live", "media"])).toBe(false);
  });
});
