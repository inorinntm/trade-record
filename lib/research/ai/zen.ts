import {
  DisabledResearchAiProvider,
  type ResearchAiProvider,
  type ResearchAiProviderRequest,
  type ResearchAiProviderResult,
} from "./provider";
import type { ResearchAiOperation } from "./schemas";

export const OPENCODE_ZEN_CHAT_COMPLETIONS_URL = "https://opencode.ai/zen/v1/chat/completions";
export const DEFAULT_RESEARCH_AI_MODEL = "deepseek-v4-flash";

export interface OpenCodeZenResearchAiConfig {
  apiKey?: string;
  model?: string;
  fetchImpl?: typeof fetch;
}

function extractOutputText(payload: unknown): string {
  const content = (payload as {
    choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
  }).choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  return Array.isArray(content) ? content.map((item) => item.text ?? "").join("") : "";
}

function apiErrorMessage(payload: unknown, status: number): string {
  const data = payload as { error?: { message?: string } | string; message?: string };
  if (typeof data.error === "string" && data.error.trim()) return data.error;
  if (typeof data.error === "object" && data.error?.message?.trim()) return data.error.message;
  if (data.message?.trim()) return data.message;
  return `OpenCode Zen API ${status}`;
}

export class OpenCodeZenResearchAiProvider implements ResearchAiProvider {
  readonly configured = true;
  readonly name = "OpenCode Zen";
  readonly model: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly config: OpenCodeZenResearchAiConfig & { apiKey: string }) {
    this.model = config.model?.trim() || DEFAULT_RESEARCH_AI_MODEL;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async run<O extends ResearchAiOperation>(
    request: ResearchAiProviderRequest<O>,
  ): Promise<ResearchAiProviderResult<O>> {
    const response = await this.fetchImpl(OPENCODE_ZEN_CHAT_COMPLETIONS_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.config.apiKey}`,
      },
      signal: AbortSignal.timeout(60_000),
      body: JSON.stringify({
        model: this.model,
        stream: false,
        temperature: 0.1,
        max_tokens: request.maxOutputTokens ?? (request.operation === "extractClaims" ? 2_200 : request.operation === "summarizeDocument" ? 1_400 : 2_000),
        messages: [
          { role: "system", content: request.systemPrompt },
          {
            role: "user",
            content: `${request.userPrompt}\n\nRequired output JSON Schema (${request.schemaName}):\n${JSON.stringify(request.jsonSchema)}`,
          },
        ],
        response_format: { type: "json_object" },
      }),
    });

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new Error(`OpenCode Zen returned a non-JSON response (${response.status}).`);
    }
    if (!response.ok) throw new Error(apiErrorMessage(payload, response.status));
    const rawOutput = extractOutputText(payload);
    if (!rawOutput.trim()) throw new Error("OpenCode Zen returned no structured output.");
    const metadata = payload as { model?: string; system_fingerprint?: string; id?: string };
    return {
      operation: request.operation,
      rawOutput,
      model: this.model,
      modelVersion: metadata.system_fingerprint ?? metadata.model ?? metadata.id ?? null,
    };
  }
}

export function createResearchAiProvider(config: OpenCodeZenResearchAiConfig): ResearchAiProvider {
  const apiKey = config.apiKey?.trim();
  const model = config.model?.trim() || DEFAULT_RESEARCH_AI_MODEL;
  if (!apiKey) return new DisabledResearchAiProvider(model);
  return new OpenCodeZenResearchAiProvider({ ...config, apiKey, model });
}
