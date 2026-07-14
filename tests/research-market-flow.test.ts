import { describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({
  getD1: vi.fn(),
}));

import { isImportantMarketHeadline, isMarketFlowDocument } from "../lib/research/market-flow";
import {
  buildCpiReleaseSummary,
  CPI_JUNE_2026_OFFICIAL_EXCERPT,
  parseCpiReleaseText,
} from "../lib/research/macro-release";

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

  it("parses the released BLS CPI table into actual, consensus-comparable metrics", () => {
    const snapshot = parseCpiReleaseText(CPI_JUNE_2026_OFFICIAL_EXCERPT);
    expect(snapshot).not.toBeNull();
    expect(snapshot).toMatchObject({
      headlineMoM: { value: -0.4 }, headlineYoY: { value: 3.5 },
      coreMoM: { value: 0 }, coreYoY: { value: 2.6 },
      energyMoM: { value: -5.7 }, gasolineMoM: { value: -9.7 }, shelterMoM: { value: 0.1 },
    });
    expect(buildCpiReleaseSummary(snapshot!)).toContain("研究解读（非来源事实）");
  });
});
