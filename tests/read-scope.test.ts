import { describe, expect, it } from "vitest";
import { researchClaimLimit, researchDocumentLimit, researchReadSections } from "../lib/research/read-scope";
import { tradingStateSections } from "../lib/state-scope";

describe("page-scoped data loading", () => {
  it("does not load market bars or account history on the executions page", () => {
    const sections = tradingStateSections("executions");
    expect(sections.has("executions")).toBe(true);
    expect(sections.has("marketBars")).toBe(false);
    expect(sections.has("dailyAccountPerformance")).toBe(false);
  });

  it("loads only market research sections on the market page", () => {
    const sections = researchReadSections("market");
    expect(sections.has("marketSummary")).toBe(true);
    expect(sections.has("auditLogs")).toBe(false);
    expect(sections.has("scenarioEvidence")).toBe(false);
  });

  it("uses bounded document and claim lists", () => {
    expect(researchDocumentLimit("documents")).toBeLessThan(500);
    expect(researchClaimLimit("claims")).toBeLessThan(1_000);
  });
});
