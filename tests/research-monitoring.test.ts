import { describe, expect, it } from "vitest";
import { classifyResearchDocumentSignal } from "../lib/research/monitoring";

describe("research monitoring materiality filter", () => {
  it("drops routine product promotions that do not change an equity thesis", () => {
    expect(classifyResearchDocumentSignal({
      title: "Joyride Through July With 12 Games Coming to GeForce NOW",
      summary: "Gamers can save $35 on a membership during the summer promotion.",
      sourceLevel: "A",
      isPrimarySource: true,
      activityKind: "PRESS_RELEASE",
      documentType: "PRESS_RELEASE",
      tags: ["promotion", "games-coming"],
    })).toBeNull();
  });

  it("escalates earnings releases as critical changes requiring action", () => {
    expect(classifyResearchDocumentSignal({
      title: "Quarterly financial results and updated guidance",
      sourceLevel: "A",
      isPrimarySource: true,
      activityKind: "EARNINGS",
      documentType: "EARNINGS_RELEASE",
      tags: ["10-Q"],
    })).toMatchObject({ severity: "CRITICAL", requiresAction: true });
  });

  it("keeps material fact-based reporting without treating it as a primary source", () => {
    expect(classifyResearchDocumentSignal({
      title: "Company lowers full-year revenue guidance after customer loss",
      sourceLevel: "B",
      isPrimarySource: false,
      documentType: "NEWS",
    })).toMatchObject({ severity: "HIGH", requiresAction: true });
  });
});
