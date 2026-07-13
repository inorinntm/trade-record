import { z } from "zod";

export const aiOperationSchema = z.object({
  kind: z.enum(["update_trade", "update_price", "add_journal"]),
  tradeId: z.string().nullable(),
  ticker: z.string().nullable(),
  strategy: z.enum(["Unclassified", "Core", "Satellite", "Swing", "Moonshot"]).nullable(),
  note: z.string(),
  price: z.number().positive().nullable(),
  fxRate: z.number().positive().nullable(),
  journalDate: z.string().nullable(),
  journalSummary: z.string(),
  emotion: z.string(),
  fomo: z.boolean(),
  ruleViolation: z.boolean(),
});

export const aiRecordSchema = z.object({
  summary: z.string().min(1).max(500),
  operations: z.array(aiOperationSchema).min(1).max(8),
});

export type AiRecord = z.infer<typeof aiRecordSchema>;

export const aiRecordJsonSchema = {
  type: "object",
  properties: {
    summary: { type: "string", description: "Concise Chinese preview of the changes." },
    operations: {
      type: "array",
      minItems: 1,
      maxItems: 8,
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["update_trade", "update_price", "add_journal"] },
          tradeId: { type: ["string", "null"] },
          ticker: { type: ["string", "null"] },
          strategy: { type: ["string", "null"], enum: ["Unclassified", "Core", "Satellite", "Swing", "Moonshot", null] },
          note: { type: "string" },
          price: { type: ["number", "null"] },
          fxRate: { type: ["number", "null"] },
          journalDate: { type: ["string", "null"] },
          journalSummary: { type: "string" },
          emotion: { type: "string" },
          fomo: { type: "boolean" },
          ruleViolation: { type: "boolean" },
        },
        required: ["kind", "tradeId", "ticker", "strategy", "note", "price", "fxRate", "journalDate", "journalSummary", "emotion", "fomo", "ruleViolation"],
        additionalProperties: false,
      },
    },
  },
  required: ["summary", "operations"],
  additionalProperties: false,
} as const;
