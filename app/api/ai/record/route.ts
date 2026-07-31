import { z } from "zod";
import { ensureUserWorkspace } from "../../../../db/bootstrap";
import { getD1 } from "../../../../db";
import { aiRecordJsonSchema, aiRecordSchema } from "../../../../lib/ai-record";
import { chatCompletionsUrl, resolveTradeAiConfig } from "../../../../lib/trading-integrations";
import { userDataScope } from "../../../../lib/user-scope";

export async function GET(request: Request) {
  const scope = userDataScope(request);
  await ensureUserWorkspace(scope.settingsId);
  const config = await resolveTradeAiConfig(scope);
  return Response.json({
    configured: Boolean(config.apiKey && config.model),
    provider: config.provider,
    model: config.model,
    source: config.source,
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
    const scope = userDataScope(request);
    await ensureUserWorkspace(scope.settingsId);
    const config = await resolveTradeAiConfig(scope);
    if (!config.apiKey) {
      return Response.json({ error: "AI 尚未配置，请前往设置填写 API Key" }, { status: 400 });
    }

    const input = z.object({
      text: z.string().trim().min(2).max(4000),
      accountMode: z.enum(["live", "paper"]).default("live"),
    }).parse(await request.json());
    const d1 = getD1();
    const trades = await d1
      .prepare(`SELECT id,ticker,strategy,status FROM trades WHERE account_mode=? ${scope.legacy ? "AND id NOT LIKE 'usr:%'" : "AND id LIKE ?"} ORDER BY updated_at DESC LIMIT 80`)
      .bind(input.accountMode, ...(!scope.legacy ? [`${scope.prefix}%`] : []))
      .all<{ id: string; ticker: string; strategy: string; status: string }>();
    const context = trades.results
      .map((trade) => `${trade.id} | ${trade.ticker} | ${trade.strategy} | ${trade.status}`)
      .join("\n");

    const response = await fetch(chatCompletionsUrl(config.apiBase), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        stream: false,
        messages: [
          {
            role: "system",
            content:
              `你是个人交易日志的数据录入助手。只把用户明确表达的事实整理成记录操作；不要提供交易建议，不要猜测价格或策略。优先用 ticker 匹配下方现有 Trade ID。若策略没有明确表达，保持 Unclassified。日期必须使用给定格式。只返回符合此 JSON Schema 的 JSON：${JSON.stringify(aiRecordJsonSchema)}`,
          },
          {
            role: "user",
            content: `当前账户：${input.accountMode === "paper" ? "PAPER 模拟账户" : "LIVE 实盘账户"}\n现有交易：\n${context || "暂无"}\n\n用户输入：\n${input.text}`,
          },
        ],
        response_format: { type: "json_object" },
      }),
    });

    const payload = await response.json();
    if (!response.ok) {
      const apiError = payload as { error?: { message?: string } };
      throw new Error(apiError.error?.message || `${config.provider} API ${response.status}`);
    }

    const output = extractOutputText(payload);
    if (!output) throw new Error(`${config.provider} 未返回可解析内容`);
    return Response.json({ preview: aiRecordSchema.parse(JSON.parse(output)) });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return Response.json({ error: error.issues[0]?.message || "数据格式不正确" }, { status: 400 });
    }
    return Response.json({ error: error instanceof Error ? error.message : "AI 解析失败" }, { status: 400 });
  }
}
