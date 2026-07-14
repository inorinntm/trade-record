import { env } from "cloudflare:workers";
import { z } from "zod";
import { ensureDatabase } from "../../../../db/bootstrap";
import { getD1 } from "../../../../db";
import { aiReviewJsonSchema, aiReviewSchema } from "../../../../lib/review";

const defaultModel = "openai/gpt-5.6-luna-pro";

function extractOutputText(response: unknown) {
  const content = (response as { choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }> }).choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  return Array.isArray(content) ? content.map((item) => item.text ?? "").join("") : "";
}

export async function POST(request: Request) {
  try {
    await ensureDatabase();
    if (!env.OPENROUTER_API_KEY) return Response.json({ error: "AI 尚未配置：请设置 OPENROUTER_API_KEY" }, { status: 400 });
    const input = z.object({
      text: z.string().trim().min(2).max(4000),
      tradeId: z.string().trim().min(3).max(160),
      accountMode: z.enum(["live", "paper"]).default("live"),
    }).parse(await request.json());
    const trade = await getD1().prepare("SELECT id,ticker,strategy,direction,opened_at,closed_at FROM trades WHERE id=? AND account_mode=?")
      .bind(input.tradeId, input.accountMode).first<{ id: string; ticker: string; strategy: string; direction: string; opened_at: string | null; closed_at: string | null }>();
    if (!trade) return Response.json({ error: "找不到当前账户的这笔交易" }, { status: 404 });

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
          { role: "system", content: "你是个人交易日志的复盘整理助手。只提取用户明确表达的事实，不提供投资建议，不补写未提及的错误。若没有提到错误，mistakeTags 返回空数组；若没有提到优点，strengthTags 返回空数组。退出原因和评分需要根据用户陈述选择最接近的预设。summary 用一句简短中文总结。" },
          { role: "user", content: `账户：${input.accountMode.toUpperCase()}\n交易：${trade.ticker} · ${trade.strategy} · ${trade.direction}\nTrade ID：${trade.id}\n开仓：${trade.opened_at || "未知"}\n平仓：${trade.closed_at || "未知"}\n\n用户复盘：\n${input.text}` },
        ],
        response_format: { type: "json_schema", json_schema: { name: "trade_review", strict: true, schema: aiReviewJsonSchema } },
      }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error((payload as { error?: { message?: string } }).error?.message || `OpenRouter API ${response.status}`);
    const output = extractOutputText(payload);
    if (!output) throw new Error("OpenRouter 未返回可解析内容");
    return Response.json({ preview: aiReviewSchema.parse(JSON.parse(output)) });
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: error.issues[0]?.message || "数据格式不正确" }, { status: 400 });
    return Response.json({ error: error instanceof Error ? error.message : "AI 解析失败" }, { status: 400 });
  }
}
