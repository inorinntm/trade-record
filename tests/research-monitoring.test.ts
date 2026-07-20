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

  it("keeps earnings releases high priority without diluting the critical tier", () => {
    expect(classifyResearchDocumentSignal({
      title: "Quarterly financial results and updated guidance",
      sourceLevel: "A",
      isPrimarySource: true,
      activityKind: "EARNINGS",
      documentType: "EARNINGS_RELEASE",
      tags: ["10-Q"],
    })).toMatchObject({ severity: "HIGH", requiresAction: true });
  });

  it("keeps material reporting visible without interrupting before primary-source confirmation", () => {
    expect(classifyResearchDocumentSignal({
      title: "Company lowers full-year revenue guidance after customer loss",
      sourceLevel: "B",
      isPrimarySource: false,
      documentType: "NEWS",
    })).toMatchObject({ severity: "HIGH", requiresAction: false });
  });

  it("does not promote routine pricing supplements into the attention queue", () => {
    expect(classifyResearchDocumentSignal({
      title: "424B2 - preliminary pricing supplement",
      sourceLevel: "A",
      isPrimarySource: true,
      documentType: "FILING",
      tags: ["424B2"],
    })).toBeNull();
  });

  it("reserves critical interruption for destructive primary-source evidence", () => {
    expect(classifyResearchDocumentSignal({
      title: "Company reports covenant breach and liquidity crisis",
      sourceLevel: "A",
      isPrimarySource: true,
      documentType: "FILING",
    })).toMatchObject({ severity: "CRITICAL", requiresAction: true });
    expect(classifyResearchDocumentSignal({
      title: "Report claims a possible covenant breach",
      sourceLevel: "B",
      isPrimarySource: false,
      documentType: "NEWS",
    })).toMatchObject({ severity: "HIGH", requiresAction: false });
  });
});
