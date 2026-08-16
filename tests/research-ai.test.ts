import { describe, expect, it, vi } from "vitest";
import { createResearchAiProvider, OpenCodeZenResearchAiProvider } from "../lib/research/ai/zen";
import { ResearchAiDisabledError } from "../lib/research/ai/provider";
import {
  dedupeDailyBriefOutput,
  parseResearchAiOutput,
  researchAiJsonSchemas,
  type ResearchAiOperationOutputs,
} from "../lib/research/ai/schemas";
import { buildMaterialDocumentExcerpt } from "../lib/research/ai/prompt-context";
import { aiResultNeedsHumanReview, aiResultStatus, reviewStatusForAiClaim } from "../lib/research/ai/review-policy";

const baseClaim: ResearchAiOperationOutputs["extractClaims"]["claims"][number] = {
  claimId: null,
  claimText: "Revenue was $10 million in 2025.",
  claimType: "FACT",
  evidenceQuote: "Revenue was $10 million in 2025.",
  evidenceLocation: "Results section",
  topic: "Revenue",
  materiality: "HIGH",
  rationale: "The filing directly reports the historical amount.",
};

describe("Research AI evidence guardrails", () => {
  it("requires FACT evidence and requires the quote verbatim in preserved document text", () => {
    const documentText = "The company reported results. Revenue was $10 million in 2025. Operating income increased.";
    expect(() => parseResearchAiOutput("extractClaims", {
      claims: [{ ...baseClaim, evidenceQuote: null }], notes: [],
    }, { documentText })).toThrow(/evidence quote/i);
    expect(() => parseResearchAiOutput("extractClaims", {
      claims: [{ ...baseClaim, evidenceQuote: "Revenue was approximately $10 million." }], notes: [],
    }, { documentText })).toThrow(/verbatim/i);
    expect(parseResearchAiOutput("extractClaims", {
      claims: [baseClaim], notes: [],
    }, { documentText }).claims).toHaveLength(1);
  });

  it("prevents future-looking statements from masquerading as FACT", () => {
    const futureText = "Management expects revenue will exceed $12 million in 2026.";
    const futureClaim = {
      ...baseClaim,
      claimText: futureText,
      evidenceQuote: futureText,
    };
    expect(() => parseResearchAiOutput("extractClaims", {
      claims: [futureClaim], notes: [],
    }, { documentText: futureText })).toThrow(/FORECAST, not FACT/i);
    expect(parseResearchAiOutput("extractClaims", {
      claims: [{ ...futureClaim, claimType: "FORECAST" }], notes: [],
    }, { documentText: futureText }).claims[0]?.claimType).toBe("FORECAST");
  });

  it("drops immaterial marketing claims and accepts legacy stored confidence fields without using them", () => {
    const promotion = "Members can save $35 on a 12-month gaming membership.";
    const output = parseResearchAiOutput("extractClaims", {
      claims: [{
        ...baseClaim,
        claimText: promotion,
        evidenceQuote: promotion,
        topic: "Membership promotion",
        materiality: "MEDIUM",
        confidence: 98,
      }],
      notes: [],
    }, { documentText: promotion });
    expect(output.claims).toEqual([]);
  });
});

describe("Research AI optional provider", () => {
  it("keeps long prompts bounded while retaining material passages", () => {
    const rawText = `${"routine disclosure ".repeat(4_000)}Revenue guidance increased because backlog expanded.${" appendix ".repeat(4_000)}`;
    const excerpt = buildMaterialDocumentExcerpt(rawText, 12_000);
    expect(excerpt.length).toBeLessThanOrEqual(12_000);
    expect(excerpt).toContain("Revenue guidance increased because backlog expanded.");
  });

  it("publishes strict object JSON Schemas for provider requests", () => {
    expect(researchAiJsonSchemas.summarizeDocument).toMatchObject({
      type: "object",
      additionalProperties: false,
      required: ["summary", "keyPoints", "uncertainties", "sourceLimitations"],
    });
  });

  it("degrades cleanly when OPENCODE_ZEN_API_KEY is absent", async () => {
    const provider = createResearchAiProvider({ apiKey: "", model: "test/model" });
    expect(provider.configured).toBe(false);
    expect(provider.name).toBe("disabled");
    await expect(provider.run({
      operation: "summarizeDocument",
      schemaName: "summary",
      jsonSchema: {},
      systemPrompt: "system",
      userPrompt: "user",
    })).rejects.toBeInstanceOf(ResearchAiDisabledError);
  });

  it("requests JSON output from OpenCode Zen and supplies the strict schema in the prompt", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        messages: Array<{ role: string; content: string }>;
        response_format: { type: string };
        max_tokens: number;
      };
      expect(String(input)).toBe("https://opencode.ai/zen/v1/chat/completions");
      expect(body.response_format).toEqual({ type: "json_object" });
      expect(body.max_tokens).toBe(1_400);
      expect(body.messages[1]?.content).toContain("Required output JSON Schema (research_summary)");
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return new Response(JSON.stringify({
        id: "generation-1",
        model: "test/model:2026-07-14",
        choices: [{ message: { content: JSON.stringify({
          summary: "A summary", keyPoints: [], uncertainties: [], sourceLimitations: [],
        }) } }],
      }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const provider = new OpenCodeZenResearchAiProvider({
      apiKey: "secret",
      model: "test/model",
      fetchImpl: fetchMock as typeof fetch,
    });
    const result = await provider.run({
      operation: "summarizeDocument",
      schemaName: "research_summary",
      jsonSchema: { type: "object" },
      systemPrompt: "system",
      userPrompt: "user",
    });
    expect(result.modelVersion).toBe("test/model:2026-07-14");
    expect(provider.name).toBe("OpenCode Zen");
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

describe("Research AI human-review policy", () => {
  it("stages new claims as pending and preserves explicit prior decisions", () => {
    expect(reviewStatusForAiClaim(undefined)).toBe("PENDING");
    expect(reviewStatusForAiClaim("unexpected-db-value")).toBe("PENDING");
    expect(reviewStatusForAiClaim("CONFIRMED")).toBe("CONFIRMED");
    expect(reviewStatusForAiClaim("EDITED")).toBe("EDITED");
    expect(reviewStatusForAiClaim("REJECTED")).toBe("REJECTED");
  });

  it("requires review only when a reviewable operation produced pending items", () => {
    expect(aiResultNeedsHumanReview("summarizeDocument")).toBe(true);
    expect(aiResultNeedsHumanReview("extractClaims")).toBe(true);
    expect(aiResultNeedsHumanReview("generateDailyBrief")).toBe(false);
    expect(aiResultStatus("extractClaims", 1)).toBe("REVIEW_REQUIRED");
    expect(aiResultStatus("extractClaims", 0)).toBe("SUCCEEDED");
    expect(aiResultStatus("summarizeDocument", 1)).toBe("REVIEW_REQUIRED");
    expect(aiResultStatus("generateDailyBrief", 4)).toBe("SUCCEEDED");
  });
});

describe("Research AI daily brief", () => {
  it("deduplicates repeated coverage and excludes non-meaningful changes", () => {
    const output: ResearchAiOperationOutputs["generateDailyBrief"] = {
      title: "Daily brief",
      summary: "Two feeds discussed one event.",
      items: [
        {
          companyId: "company-1", itemType: "filing", entityType: "Document", entityId: "doc-secondary",
          headline: "Secondary coverage", details: null, occurredAt: "2026-07-14T08:00:00.000Z",
          materiality: "MEDIUM", eventKey: "event-1", isMeaningfulChange: true,
        },
        {
          companyId: "company-1", itemType: "filing", entityType: "Document", entityId: "doc-primary",
          headline: "Primary filing", details: "Higher materiality wins", occurredAt: "2026-07-14T07:00:00.000Z",
          materiality: "HIGH", eventKey: "event-1", isMeaningfulChange: true,
        },
        {
          companyId: "company-1", itemType: "noise", entityType: "Document", entityId: "doc-noise",
          headline: "No meaningful change", details: null, occurredAt: "2026-07-14T09:00:00.000Z",
          materiality: "LOW", eventKey: "noise", isMeaningfulChange: false,
        },
      ],
    };
    const deduped = dedupeDailyBriefOutput(output);
    expect(deduped.items).toHaveLength(1);
    expect(deduped.items[0]?.entityId).toBe("doc-primary");
    expect(parseResearchAiOutput("generateDailyBrief", output).items).toEqual(deduped.items);
  });
});
