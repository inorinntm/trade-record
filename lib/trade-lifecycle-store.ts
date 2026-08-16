import { summarizeLifecycle } from "./lifecycle";

export async function refreshTradeLifecycle(d1: D1Database, tradeId: string, now: string): Promise<void> {
  const fills = await d1.prepare("SELECT id,side,quantity,executed_at_utc FROM executions WHERE trade_id=? ORDER BY executed_at_utc,id")
    .bind(tradeId).all<{ id: string; side: "BUY" | "SELL"; quantity: string; executed_at_utc: string }>();
  if (!fills.results.length) {
    await d1.prepare("UPDATE trades SET status=CASE WHEN status='cancelled' THEN status ELSE 'planned' END,opened_at=NULL,closed_at=NULL,updated_at=? WHERE id=?")
      .bind(now, tradeId).run();
    return;
  }
  const summary = summarizeLifecycle(fills.results.map((fill) => ({
    id: fill.id,
    side: fill.side,
    quantity: fill.quantity,
    executedAtUtc: fill.executed_at_utc,
  })));
  await d1.prepare("UPDATE trades SET direction=?,status=?,opened_at=?,closed_at=?,updated_at=? WHERE id=?")
    .bind(summary.direction, summary.status, summary.openedAt, summary.closedAt, now, tradeId).run();
}
