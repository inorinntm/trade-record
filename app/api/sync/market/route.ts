import { env } from "cloudflare:workers";
import { ensureUserWorkspace } from "../../../../db/bootstrap";
import { getD1 } from "../../../../db";
import { fetchMassiveBars } from "../../../../lib/massive";
import type { AccountMode } from "../../../../lib/types";
import { scopedTicker, userDataScope } from "../../../../lib/user-scope";

export async function POST(request: Request) {
  const scope = userDataScope(request);
  await ensureUserWorkspace(scope.settingsId);
  if (!env.MASSIVE_API_KEY) return Response.json({ error: "Massive 行情尚未配置" }, { status: 400 });

  let accountMode: AccountMode = "live";
  try {
    const body = await request.json() as { accountMode?: AccountMode };
    if (body.accountMode === "paper") accountMode = "paper";
  } catch { /* Backward-compatible empty request body. */ }

  const d1 = getD1();
  const openTrades = await d1.prepare(`WITH current_positions AS (
      SELECT trades.ticker,
        COALESCE(MAX(price_marks.fx_rate),MAX(trades.fx_rate),'1') AS fx_rate,
        SUM(CASE WHEN executions.side='BUY' THEN CAST(executions.quantity AS REAL) ELSE -CAST(executions.quantity AS REAL) END) AS net_quantity
      FROM trades
      JOIN executions ON executions.trade_id=trades.id AND executions.account_mode=trades.account_mode
      LEFT JOIN price_marks ON price_marks.ticker=? || trades.ticker
      WHERE trades.account_mode=? ${scope.legacy ? "AND trades.id NOT LIKE 'usr:%'" : "AND trades.id LIKE ?"}
      GROUP BY trades.ticker
      HAVING ABS(SUM(CASE WHEN executions.side='BUY' THEN CAST(executions.quantity AS REAL) ELSE -CAST(executions.quantity AS REAL) END)) > 0.00000001
    )
    SELECT current_positions.ticker,current_positions.fx_rate,COALESCE(history.last_bar,'') AS last_bar
    FROM current_positions
    LEFT JOIN (SELECT ticker,MAX(bar_time) AS last_bar FROM market_bars WHERE interval='1d' GROUP BY ticker) history ON history.ticker=current_positions.ticker
    ORDER BY COALESCE(history.last_bar,''),current_positions.ticker`)
    .bind(scope.prefix, accountMode, ...(!scope.legacy ? [`${scope.prefix}%`] : [])).all<{ ticker: string; fx_rate: string }>();
  const now = new Date().toISOString();
  const to = now.slice(0, 10);
  const fromDate = new Date();
  fromDate.setUTCDate(fromDate.getUTCDate() - 400);
  const from = fromDate.toISOString().slice(0, 10);
  const statements: D1PreparedStatement[] = [];
  const errors: string[] = [];
  let storedBars = 0;

  for (const trade of openTrades.results) {
    try {
      const result = await fetchMassiveBars({
        apiKey: env.MASSIVE_API_KEY,
        ticker: trade.ticker,
        multiplier: 1,
        timespan: "day",
        from,
        to,
      });
      const bars = result.bars.slice(-260);
      statements.push(d1.prepare("DELETE FROM market_bars WHERE ticker=? AND interval='1d'").bind(trade.ticker));
      for (const bar of bars) {
        const barTime = new Date(bar.t).toISOString();
        statements.push(d1.prepare("INSERT INTO market_bars (id,ticker,interval,bar_time,open,high,low,close,vwap,volume,source,fetched_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET open=excluded.open,high=excluded.high,low=excluded.low,close=excluded.close,vwap=excluded.vwap,volume=excluded.volume,source=excluded.source,fetched_at=excluded.fetched_at,updated_at=excluded.updated_at")
          .bind(`${trade.ticker}-1d-${bar.t}`, trade.ticker, "1d", barTime, String(bar.o), String(bar.h), String(bar.l), String(bar.c), bar.vw === undefined ? null : String(bar.vw), String(bar.v), `massive-1d-${result.status.toLowerCase()}`, now, now, now));
      }
      const latest = bars.at(-1);
      if (latest) {
        const markedAt = new Date(latest.t).toISOString();
        statements.push(d1.prepare("INSERT INTO price_marks (ticker,price,fx_rate,source,marked_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(ticker) DO UPDATE SET price=excluded.price,fx_rate=excluded.fx_rate,source=excluded.source,marked_at=excluded.marked_at,updated_at=excluded.updated_at WHERE excluded.marked_at >= price_marks.marked_at")
          .bind(scopedTicker(scope, trade.ticker), String(latest.c), trade.fx_rate || "1", `massive-1d-${result.status.toLowerCase()}`, markedAt, now, now));
      }
      storedBars += bars.length;
    } catch (error) {
      errors.push(`${trade.ticker}: ${error instanceof Error ? error.message : "行情读取失败"}`);
    }
  }

  for (let index = 0; index < statements.length; index += 75) await d1.batch(statements.slice(index, index + 75));
  if (openTrades.results.length && !storedBars) {
    return Response.json({ error: errors[0] || "持仓行情更新失败", errors }, { status: 502 });
  }
  return Response.json({
    ok: true,
    tickers: openTrades.results.length,
    marketBars: storedBars,
    errors,
    message: openTrades.results.length
      ? `持仓行情已更新：${openTrades.results.length} 个标的，${storedBars} 个日线点${errors.length ? `，${errors.length} 个标的失败` : ""}`
      : "当前没有净持仓，无需更新行情",
  });
}
