import { describe, expect, it, vi } from "vitest";
import {
  ResearchTranslationDisabledError,
  translateResearchDocument,
} from "../lib/research/translation";

describe("research translation provider", () => {
  it("keeps manual research available when no API key is configured", async () => {
    await expect(translateResearchDocument({
      title: "Quarterly results",
      summary: null,
      rawText: "Revenue increased.",
      targetLanguage: "zh-CN",
    })).rejects.toBeInstanceOf(ResearchTranslationDisabledError);
  });

  it("accepts only strict structured translation output", async () => {
    let capturedInit: RequestInit | undefined;
    const fetchMock: typeof fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedInit = init;
      return new Response(JSON.stringify({
        model: "test-model",
        choices: [{ message: { content: JSON.stringify({
          translatedTitle: "季度业绩",
          translatedSummary: "收入增长。",
          translatedKeyPoints: ["收入同比增长。"],
          translatedClaims: [{ claimKey: "claim:1", translatedClaimText: "收入增长。", translatedEvidenceQuote: "收入增长。" }],
          translatedText: "收入增长。",
        }) } }],
      }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const result = await translateResearchDocument({
      apiKey: "server-only-key",
      model: "test-model",
      title: "Quarterly results",
      summary: "Revenue increased.",
      keyPoints: ["Revenue grew year over year."],
      claims: [{ claimKey: "claim:1", claimText: "Revenue increased.", evidenceQuote: "Revenue increased." }],
      rawText: "Revenue increased.",
      targetLanguage: "zh-CN",
      fetchImpl: fetchMock,
    });
    expect(result).toMatchObject({
      translatedTitle: "季度业绩",
      translatedKeyPoints: ["收入同比增长。"],
      translatedClaims: [{ claimKey: "claim:1", translatedClaimText: "收入增长。" }],
      provider: "OpenCode Zen",
      model: "test-model",
    });
    expect(new Headers(capturedInit?.headers).get("authorization")).toBe("Bearer server-only-key");
    const requestBody = JSON.parse(String(capturedInit?.body)) as { max_tokens: number; messages: Array<{ content: string }> };
    expect(requestBody.max_tokens).toBe(2_500);
    expect(requestBody.messages[1]?.content).toContain('"sourceText":""');
  });
});
