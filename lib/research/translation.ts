import { z } from "zod";

const translationOutputSchema = z.object({
  translatedTitle: z.string().trim().min(1).max(2_000),
  translatedSummary: z.string().trim().max(40_000).nullable(),
  translatedKeyPoints: z.array(z.string().trim().min(1).max(10_000)).max(30),
  translatedClaims: z.array(z.object({
    claimKey: z.string().trim().min(1).max(200),
    translatedClaimText: z.string().trim().min(1).max(20_000),
    translatedEvidenceQuote: z.string().trim().max(20_000).nullable(),
  }).strict()).max(100),
  translatedText: z.string().trim().max(160_000),
}).strict();

export type ResearchTranslationOutput = z.infer<typeof translationOutputSchema>;

export interface ResearchTranslationResult extends ResearchTranslationOutput {
  provider: "OpenCode Zen";
  model: string;
  modelVersion: string | null;
  rawOutput: string;
}

export class ResearchTranslationDisabledError extends Error {
  constructor() {
    super("Translation is disabled. Configure OPENCODE_ZEN_API_KEY to enable one-click translation.");
    this.name = "ResearchTranslationDisabledError";
  }
}

function extractText(payload: unknown): string {
  const content = (payload as { choices?: Array<{ message?: { content?: string } }> }).choices?.[0]?.message?.content;
  return typeof content === "string" ? content : "";
}

export async function translateResearchDocument(input: {
  apiKey?: string;
  model?: string;
  title: string;
  summary: string | null;
  keyPoints?: string[];
  claims?: Array<{ claimKey: string; claimText: string; evidenceQuote: string | null }>;
  rawText: string;
  targetLanguage: "zh-CN";
  fetchImpl?: typeof fetch;
}): Promise<ResearchTranslationResult> {
  const apiKey = input.apiKey?.trim();
  if (!apiKey) throw new ResearchTranslationDisabledError();
  const model = input.model?.trim() || "deepseek-v4-flash";
  const keyPoints = (input.keyPoints ?? []).slice(0, 30);
  const claims = (input.claims ?? []).slice(0, 100);
  const hasStructuredResearch = Boolean(input.summary?.trim() || keyPoints.length || claims.length);
  const sourceText = hasStructuredResearch ? "" : input.rawText.slice(0, 16_000);
  const maxTokens = hasStructuredResearch
    ? Math.min(8_000, Math.max(2_500, 1_000 + keyPoints.length * 90 + claims.length * 150))
    : 5_000;
  const response = await (input.fetchImpl ?? fetch)("https://opencode.ai/zen/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      stream: false,
      temperature: 0.1,
      max_tokens: maxTokens,
      provider: { require_parameters: true },
      messages: [
        { role: "system", content: "Translate public-equity research material into Simplified Chinese. Translate the title, AI summary, every key point, every claim and its evidence quote. Translate sourceText only when it is supplied. Preserve names, figures, dates, uncertainty, claimKey values, quotations, headings and paragraph order. Do not add facts, analysis, recommendations or claims. Return only strict JSON." },
        { role: "user", content: `${JSON.stringify({ targetLanguage: input.targetLanguage, title: input.title, summary: input.summary, keyPoints, claims, sourceText, sourceWasTruncated: input.rawText.length > sourceText.length })}\n\nReturn a JSON object with translatedTitle, translatedSummary, translatedKeyPoints, translatedClaims and translatedText. Preserve every claimKey exactly.` },
      ],
      response_format: { type: "json_object" },
    }),
  });
  const payload = await response.json() as unknown;
  if (!response.ok) {
    const message = (payload as { error?: { message?: string } }).error?.message;
    throw new Error(message || `Translation provider failed (${response.status}).`);
  }
  const rawOutput = extractText(payload);
  if (!rawOutput) throw new Error("Translation provider returned no output.");
  const parsed = translationOutputSchema.parse(JSON.parse(rawOutput));
  if (parsed.translatedKeyPoints.length !== keyPoints.length) throw new Error("Translation provider returned an incomplete key-point translation.");
  const expectedClaimKeys = claims.map((claim) => claim.claimKey).sort();
  const translatedClaimKeys = parsed.translatedClaims.map((claim) => claim.claimKey).sort();
  if (JSON.stringify(expectedClaimKeys) !== JSON.stringify(translatedClaimKeys)) throw new Error("Translation provider changed or omitted Claim identifiers.");
  const metadata = payload as { model?: string; system_fingerprint?: string; id?: string };
  return { ...parsed, provider: "OpenCode Zen", model, modelVersion: metadata.system_fingerprint ?? metadata.model ?? metadata.id ?? null, rawOutput };
}
