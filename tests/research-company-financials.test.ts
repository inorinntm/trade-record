import { describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({ getD1: vi.fn() }));

import { getKnownCompanyDocuments } from "../lib/research/company-financials";

describe("company starter dossier", () => {
  it("hydrates MSFT with earnings, transcript, confirmed future earnings and material news", () => {
    const documents = getKnownCompanyDocuments("msft");
    expect(documents.length).toBeGreaterThanOrEqual(5);
    expect(documents.some((document) => document.documentType === "EARNINGS_RELEASE")).toBe(true);
    expect(documents.some((document) => document.documentType === "TRANSCRIPT" && document.transcriptUrl)).toBe(true);
    expect(documents.some((document) => document.eventAt === "2026-07-29T20:00:00.000Z" && document.catalyst)).toBe(true);
    expect(documents.filter((document) => document.sourceLevel === "B" && document.documentType === "NEWS").length).toBeGreaterThanOrEqual(2);
    expect(documents.flatMap((document) => document.claims ?? []).every((claim) => claim.evidenceQuote.length > 0)).toBe(true);
  });
});
