import { z } from "zod";

const translationOutputSchema = z.object({
  translatedTitle: z.string().trim().min(1).max(2_000),
  translatedSummary: z.string().trim().max(40_000).nullable(),
  translatedText: z.string().trim().min(1).max(160_000),
}).strict();

export type ResearchTranslationOutput = z.infer<typeof translationOutputSchema>;

export interface ResearchTranslationResult extends ResearchTranslationOutput {
  provider: "OpenRouter";
  model: string;
  modelVersion: string | null;
  rawOutput: string;
}

export class ResearchTranslationDisabledError extends Error {
  constructor() {
    super("Translation is disabled. Configure OPENROUTER_API_KEY to enable one-click translation.");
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
  rawText: string;
  targetLanguage: "zh-CN";
  fetchImpl?: typeof fetch;
}): Promise<ResearchTranslationResult> {
  const apiKey = input.apiKey?.trim();
  if (!apiKey) throw new ResearchTranslationDisabledError();
  const model = input.model?.trim() || "openai/gpt-5.6-luna-pro";
  const sourceText = input.rawText.slice(0, 120_000);
  const response = await (input.fetchImpl ?? fetch)("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}`, "X-OpenRouter-Title": "Trade Record Research Translation" },
    body: JSON.stringify({
      model,
      stream: false,
      provider: { require_parameters: true },
      messages: [
        { role: "system", content: "Translate public-equity research material into Simplified Chinese. Preserve names, figures, dates, uncertainty, quotations, headings and paragraph order. Do not add facts, analysis, recommendations or claims. Return only strict JSON." },
        { role: "user", content: JSON.stringify({ targetLanguage: input.targetLanguage, title: input.title, summary: input.summary, sourceText, sourceWasTruncated: input.rawText.length > sourceText.length }) },
      ],
      response_format: { type: "json_schema", json_schema: { name: "research_document_translation", strict: true, schema: {
        type: "object", additionalProperties: false,
        properties: {
          translatedTitle: { type: "string" },
          translatedSummary: { anyOf: [{ type: "string" }, { type: "null" }] },
          translatedText: { type: "string" },
        },
        required: ["translatedTitle", "translatedSummary", "translatedText"],
      } } },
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
  const metadata = payload as { model?: string; system_fingerprint?: string; id?: string };
  return { ...parsed, provider: "OpenRouter", model, modelVersion: metadata.system_fingerprint ?? metadata.model ?? metadata.id ?? null, rawOutput };
}
