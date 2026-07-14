import { env } from "cloudflare:workers";
import { z } from "zod";
import { ensureDatabase } from "../../../../db/bootstrap";
import { getD1 } from "../../../../db";
import { aiRecordJsonSchema, aiRecordSchema } from "../../../../lib/ai-record";

const defaultModel = "openai/gpt-5.6-luna-pro";

export async function GET() {
  return Response.json({
    configured: Boolean(env.OPENROUTER_API_KEY),
    provider: "OpenRouter",
    model: env.OPENROUTER_MODEL || defaultModel,
    mode: "preview-before-write",
  });
}

function extractOutputText(response: unknown) {
  const data = response as {
    choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((item) => item.text ?? "").join("");
  return "";
}

export async function POST(request: Request) {
  try {
    await ensureDatabase();
    if (!env.OPENROUTER_API_KEY) {
      return Response.json({ error: "AI 尚未配置：请设置 OPENROUTER_API_KEY" }, { status: 400 });
    }

    const input = z.object({
      text: z.string().trim().min(2).max(4000),
      accountMode: z.enum(["live", "paper"]).default("live"),
    }).parse(await request.json());
    const d1 = getD1();
    const trades = await d1
      .prepare("SELECT id,ticker,strategy,status FROM trades WHERE account_mode=? ORDER BY updated_at DESC LIMIT 80")
      .bind(input.accountMode)
      .all<{ id: string; ticker: string; strategy: string; status: string }>();
    const context = trades.results
      .map((trade) => `${trade.id} | ${trade.ticker} | ${trade.strategy} | ${trade.status}`)
      .join("\n");

    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
        "HTTP-Referer": "https://trade-record-journal-2026.inorinnatsume.chatgpt.site",
        "X-OpenRouter-Title": "Trade Record",
      },
      body: JSON.stringify({
        model: env.OPENROUTER_MODEL || defaultModel,
        stream: false,
        provider: { require_parameters: true },
        messages: [
          {
            role: "system",
            content:
              "你是个人交易日志的数据录入助手。只把用户明确表达的事实整理成记录操作；不要提供交易建议，不要猜测价格或策略。优先用 ticker 匹配下方现有 Trade ID。若策略没有明确表达，保持 Unclassified。日期必须使用给定格式。",
          },
          {
            role: "user",
            content: `当前账户：${input.accountMode === "paper" ? "PAPER 模拟账户" : "LIVE 实盘账户"}\n现有交易：\n${context || "暂无"}\n\n用户输入：\n${input.text}`,
          },
        ],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "trade_record_operations",
            strict: true,
            schema: aiRecordJsonSchema,
          },
        },
      }),
    });

    const payload = await response.json();
    if (!response.ok) {
      const apiError = payload as { error?: { message?: string } };
      throw new Error(apiError.error?.message || `OpenRouter API ${response.status}`);
    }

    const output = extractOutputText(payload);
    if (!output) throw new Error("OpenRouter 未返回可解析内容");
    return Response.json({ preview: aiRecordSchema.parse(JSON.parse(output)) });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return Response.json({ error: error.issues[0]?.message || "数据格式不正确" }, { status: 400 });
    }
    return Response.json({ error: error instanceof Error ? error.message : "AI 解析失败" }, { status: 400 });
  }
}
