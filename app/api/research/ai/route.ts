import { env } from "cloudflare:workers";
import { z } from "zod";
import {
  createResearchAiProvider,
  ResearchAiDisabledError,
  ResearchAiOutputValidationError,
  ResearchAiRequestError,
  researchAiOperationSchema,
  researchAiOperations,
  runResearchAiOperation,
} from "../../../../lib/research/ai";

const requestSchema = z.object({
  operation: researchAiOperationSchema,
  documentId: z.string().trim().min(1).max(200).optional(),
  input: z.record(z.string(), z.unknown()).optional(),
}).strict();

function runtimeVariables(): Record<string, string | undefined> {
  return env as unknown as Record<string, string | undefined>;
}

function providerFromEnvironment() {
  const variables = runtimeVariables();
  return createResearchAiProvider({
    apiKey: variables.OPENCODE_ZEN_API_KEY,
    model: variables.OPENCODE_ZEN_MODEL,
  });
}

export async function GET(): Promise<Response> {
  const provider = providerFromEnvironment();
  return Response.json({
    configured: provider.configured,
    enabled: provider.configured,
    provider: provider.name,
    model: provider.model,
    mode: provider.configured ? "verified-primary-facts-auto-confirmed" : "disabled",
    operations: researchAiOperations,
    writes: ["research_ai_processing_records", "verified FACT Claims from A-level primary documents", "PENDING research_review_tasks", "research_audit_logs"],
    protectedEntities: ["Claims", "Claim relations", "Scenarios", "probabilities", "Thesis", "Catalysts", "Risks"],
  });
}

export async function POST(request: Request): Promise<Response> {
  const provider = providerFromEnvironment();
  if (!provider.configured) {
    return Response.json({
      error: "Research AI is disabled. Configure OPENCODE_ZEN_API_KEY to enable review-only suggestions; manual research remains available.",
      code: "RESEARCH_AI_DISABLED",
    }, { status: 400 });
  }

  let input: z.infer<typeof requestSchema>;
  try {
    input = requestSchema.parse(await request.json());
  } catch (error) {
    if (error instanceof z.ZodError) {
      return Response.json({ error: "Invalid Research AI request.", issues: error.issues }, { status: 400 });
    }
    return Response.json({ error: "Research AI request body must be valid JSON." }, { status: 400 });
  }

  try {
    return Response.json(await runResearchAiOperation(input, provider));
  } catch (error) {
    if (error instanceof ResearchAiDisabledError || error instanceof ResearchAiRequestError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof ResearchAiOutputValidationError || (error instanceof Error && error.name === "ZodError")) {
      const issues = error instanceof ResearchAiOutputValidationError ? error.issues : undefined;
      return Response.json({ error: "The AI response failed strict review validation.", issues }, { status: 502 });
    }
    const message = error instanceof Error ? error.message : "Research AI processing failed.";
    return Response.json({ error: message }, { status: 502 });
  }
}
