import type { ResearchAiOperation, ResearchAiOperationOutput } from "./schemas";

export interface ResearchAiProviderRequest<O extends ResearchAiOperation = ResearchAiOperation> {
  operation: O;
  systemPrompt: string;
  userPrompt: string;
  schemaName: string;
  jsonSchema: Record<string, unknown>;
  maxOutputTokens?: number;
}

export interface ResearchAiProviderResult<O extends ResearchAiOperation = ResearchAiOperation> {
  operation: O;
  rawOutput: string;
  model: string;
  modelVersion: string | null;
  parsedHint?: ResearchAiOperationOutput<O>;
}

export interface ResearchAiProvider {
  readonly configured: boolean;
  readonly name: string;
  readonly model: string;
  run<O extends ResearchAiOperation>(request: ResearchAiProviderRequest<O>): Promise<ResearchAiProviderResult<O>>;
}

export class ResearchAiDisabledError extends Error {
  constructor(message = "Research AI is disabled. Configure OPENCODE_ZEN_API_KEY to enable review-only suggestions.") {
    super(message);
    this.name = "ResearchAiDisabledError";
  }
}

export class DisabledResearchAiProvider implements ResearchAiProvider {
  readonly configured = false;
  readonly name = "disabled";

  constructor(readonly model = "disabled") {}

  async run<O extends ResearchAiOperation>(
    request: ResearchAiProviderRequest<O>,
  ): Promise<ResearchAiProviderResult<O>> {
    void request;
    throw new ResearchAiDisabledError();
  }
}
