import {
  DisabledResearchAiProvider,
  type ResearchAiProvider,
  type ResearchAiProviderRequest,
  type ResearchAiProviderResult,
} from "./provider";
import type { ResearchAiOperation } from "./schemas";

export const DEFAULT_RESEARCH_AI_MODEL = "openai/gpt-5.6-luna-pro";

export interface OpenRouterResearchAiConfig {
  apiKey?: string;
  model?: string;
  fetchImpl?: typeof fetch;
  referer?: string;
  title?: string;
}

function extractOutputText(payload: unknown): string {
  const data = payload as {
    choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((item) => item.text ?? "").join("");
  return "";
}

function apiErrorMessage(payload: unknown, status: number): string {
  const data = payload as { error?: { message?: string } | string; message?: string };
  if (typeof data.error === "string" && data.error.trim()) return data.error;
  if (typeof data.error === "object" && data.error?.message?.trim()) return data.error.message;
  if (data.message?.trim()) return data.message;
  return `OpenRouter API ${status}`;
}

export class OpenRouterResearchAiProvider implements ResearchAiProvider {
  readonly configured = true;
  readonly name = "OpenRouter";
  readonly model: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly config: OpenRouterResearchAiConfig & { apiKey: string }) {
    this.model = config.model?.trim() || DEFAULT_RESEARCH_AI_MODEL;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async run<O extends ResearchAiOperation>(
    request: ResearchAiProviderRequest<O>,
  ): Promise<ResearchAiProviderResult<O>> {
    const response = await this.fetchImpl("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.config.apiKey}`,
        "HTTP-Referer": this.config.referer ?? "https://trade-record-journal-2026.inorinnatsume.chatgpt.site",
        "X-OpenRouter-Title": this.config.title ?? "Trade Record Research",
      },
      body: JSON.stringify({
        model: this.model,
        stream: false,
        provider: { require_parameters: true },
        messages: [
          { role: "system", content: request.systemPrompt },
          { role: "user", content: request.userPrompt },
        ],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: request.schemaName,
            strict: true,
            schema: request.jsonSchema,
          },
        },
      }),
    });

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new Error(`OpenRouter returned a non-JSON response (${response.status}).`);
    }
    if (!response.ok) throw new Error(apiErrorMessage(payload, response.status));

    const rawOutput = extractOutputText(payload);
    if (!rawOutput.trim()) throw new Error("OpenRouter returned no structured output.");
    const metadata = payload as { model?: string; system_fingerprint?: string; id?: string };
    return {
      operation: request.operation,
      rawOutput,
      model: this.model,
      modelVersion: metadata.system_fingerprint ?? metadata.model ?? metadata.id ?? null,
    };
  }
}

export function createResearchAiProvider(config: OpenRouterResearchAiConfig): ResearchAiProvider {
  const apiKey = config.apiKey?.trim();
  const model = config.model?.trim() || DEFAULT_RESEARCH_AI_MODEL;
  if (!apiKey) return new DisabledResearchAiProvider(model);
  return new OpenRouterResearchAiProvider({ ...config, apiKey, model });
}
