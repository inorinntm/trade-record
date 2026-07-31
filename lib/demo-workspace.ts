import { ensureUserWorkspace } from "../db/bootstrap";
import { getD1 } from "../db";

type DemoValue = string | number | null;
type DemoRow = Record<string, DemoValue>;

const scopePattern = /^usr:[A-Za-z0-9_-]{12,32}:$/;

function dateBefore(now: Date, days: number): string {
  const value = new Date(now);
  value.setUTCDate(value.getUTCDate() - days);
  return value.toISOString();
}

function insertOrIgnore(d1: D1Database, table: string, row: DemoRow) {
  const entries = Object.entries(row);
  return d1.prepare(`INSERT OR IGNORE INTO ${table} (${entries.map(([column]) => column).join(",")}) VALUES (${entries.map(() => "?").join(",")})`)
    .bind(...entries.map(([, value]) => value));
}

export function buildDemoWorkspaceBlueprint(scopeKey: string, nowInput: Date | string = new Date()) {
  if (!scopePattern.test(scopeKey)) throw new Error("A valid isolated user scope is required for the demo workspace.");
  const now = new Date(nowInput);
  if (Number.isNaN(now.getTime())) throw new Error("A valid demo workspace timestamp is required.");
  const prefix = scopeKey;
  const scoped = (value: string) => `${prefix}${value}`;
  const current = now.toISOString();

  const tradeConfigs = [
    {
      key: "demo-nvda", ticker: "NVDA", name: "NVIDIA", strategy: "Core", status: "open", days: 32,
      setup: "Breakout retest with improving relative strength", thesis: "AI infrastructure demand supports durable data-center growth while execution remains the key monitor.",
      catalyst: "Quarterly earnings and next-generation accelerator shipments", holding: "3–6 months", entry: "122.40", stop: "114.00", currentStop: "126.00", target1: "145.00", target2: "160.00",
      risk: "0.75", cap: "30000", confidence: 4, invalidation: "Data-center growth decelerates materially without an offsetting product cycle.", exitRules: "Trim at target one; exit on a confirmed thesis break.",
    },
    {
      key: "demo-msft", ticker: "MSFT", name: "Microsoft", strategy: "Core", status: "open", days: 18,
      setup: "Pullback into prior support", thesis: "Cloud growth and AI monetization can expand the earnings base without relying on multiple expansion.",
      catalyst: "Azure growth and Copilot adoption", holding: "3–9 months", entry: "501.20", stop: "475.00", currentStop: "492.00", target1: "535.00", target2: "565.00",
      risk: "0.60", cap: "25000", confidence: 4, invalidation: "Azure growth misses expectations for two consecutive quarters.", exitRules: "Reassess after earnings; respect the current stop.",
    },
    {
      key: "demo-googl", ticker: "GOOGL", name: "Alphabet", strategy: "Satellite", status: "open", days: 9,
      setup: "Starter position near range support", thesis: "Search cash generation and cloud operating leverage can fund the AI transition.",
      catalyst: "Cloud margin progression and product announcements", holding: "1–4 months", entry: "202.10", stop: "190.00", currentStop: "190.00", target1: "218.00", target2: "230.00",
      risk: "0.45", cap: "18000", confidence: 3, invalidation: "Search economics weaken faster than cloud profits improve.", exitRules: "Keep size small until the range resolves.",
    },
    {
      key: "demo-pltr", ticker: "PLTR", name: "Palantir", strategy: "Swing", status: "closed", days: 45, closedDays: 20,
      setup: "Earnings continuation", thesis: "Commercial demand and operating leverage offered a defined post-earnings swing setup.",
      catalyst: "Earnings follow-through", holding: "2–6 weeks", entry: "118.00", stop: "109.00", currentStop: "124.00", target1: "130.00", target2: "138.00",
      risk: "0.50", cap: "15000", confidence: 3, invalidation: "Price loses the earnings gap on heavy volume.", exitRules: "Exit into the first target if momentum stalls.",
    },
  ] as const;

  const trades: DemoRow[] = tradeConfigs.map((trade) => ({
    id: scoped(trade.key), account_mode: "live", ticker: trade.ticker, name: trade.name, strategy: trade.strategy,
    direction: "Long", status: trade.status, setup: trade.setup, thesis: trade.thesis, catalyst: trade.catalyst,
    holding_period: trade.holding, planned_entry: trade.entry, initial_stop: trade.stop, current_stop: trade.currentStop,
    target_1: trade.target1, target_2: trade.target2, account_equity_hkd: "250000", risk_percent: trade.risk,
    position_cap_hkd: trade.cap, fx_rate: "1", invalidation: trade.invalidation, exit_rules: trade.exitRules,
    pre_trade_emotion: "Calm", confidence: trade.confidence, notes: "Fictional portfolio data for product demonstration.",
    thesis_intact: 1, opened_at: dateBefore(now, trade.days), closed_at: "closedDays" in trade ? dateBefore(now, trade.closedDays) : null,
    created_at: dateBefore(now, trade.days + 1), updated_at: current,
  }));

  const executionConfigs = [
    { key: "demo-exec-nvda-1", order: "demo-order-nvda-1", trade: "demo-nvda", ticker: "NVDA", days: 32, side: "BUY", quantity: "60", price: "122.40", commission: "1.20" },
    { key: "demo-exec-msft-1", order: "demo-order-msft-1", trade: "demo-msft", ticker: "MSFT", days: 18, side: "BUY", quantity: "24", price: "501.20", commission: "1.10" },
    { key: "demo-exec-googl-1", order: "demo-order-googl-1", trade: "demo-googl", ticker: "GOOGL", days: 9, side: "BUY", quantity: "40", price: "202.10", commission: "1.00" },
    { key: "demo-exec-pltr-1", order: "demo-order-pltr-1", trade: "demo-pltr", ticker: "PLTR", days: 45, side: "BUY", quantity: "50", price: "118.00", commission: "1.00" },
    { key: "demo-exec-pltr-2", order: "demo-order-pltr-2", trade: "demo-pltr", ticker: "PLTR", days: 20, side: "SELL", quantity: "50", price: "131.00", commission: "1.00" },
  ] as const;

  const orders: DemoRow[] = executionConfigs.map((fill) => ({
    id: scoped(fill.order), account_mode: "live", trade_id: scoped(fill.trade), side: fill.side, order_type: "LMT", tif: "DAY",
    planned_price: fill.price, final_limit_price: fill.price, status: "filled", submitted_at: dateBefore(now, fill.days),
    created_at: dateBefore(now, fill.days), updated_at: dateBefore(now, fill.days),
  }));
  const executions: DemoRow[] = executionConfigs.map((fill) => ({
    id: scoped(fill.key), account_mode: "live", trade_id: scoped(fill.trade), order_id: scoped(fill.order), ticker: fill.ticker,
    executed_at_utc: dateBefore(now, fill.days), executed_at_local: dateBefore(now, fill.days), side: fill.side,
    quantity: fill.quantity, order_type: "LMT", tif: "DAY", planned_price: fill.price, final_limit_price: fill.price,
    fill_price: fill.price, commission: fill.commission, exchange: "NASDAQ", fx_rate: "1", notes: "Demo execution",
    created_at: dateBefore(now, fill.days), updated_at: dateBefore(now, fill.days),
  }));

  const priceMarks: DemoRow[] = [
    ["NVDA", "137.85"], ["MSFT", "519.40"], ["GOOGL", "198.25"], ["PLTR", "131.00"],
  ].map(([ticker, price]) => ({ ticker: scoped(ticker), price, fx_rate: "1", source: "demo-snapshot", marked_at: current, created_at: current, updated_at: current }));

  const marketProfiles = [
    { ticker: "NVDA", start: 119.2, end: 137.85, wave: 2.8 },
    { ticker: "MSFT", start: 493.6, end: 519.4, wave: 4.2 },
    { ticker: "GOOGL", start: 204.8, end: 198.25, wave: 3.1 },
  ];
  const marketBars: DemoRow[] = marketProfiles.flatMap((profile) => {
    let previousClose = profile.start;
    return Array.from({ length: 20 }, (_, index) => {
      const days = 19 - index;
      const progress = index / 19;
      const close = index === 19
        ? profile.end
        : profile.start + (profile.end - profile.start) * progress + Math.sin(index * 1.7) * profile.wave;
      const open = previousClose + Math.cos(index * 1.3) * profile.wave * 0.35;
      const high = Math.max(open, close) + profile.wave * (0.45 + (index % 3) * 0.08);
      const low = Math.min(open, close) - profile.wave * (0.38 + (index % 2) * 0.09);
      previousClose = close;
      const barTime = dateBefore(now, days);
      return {
        id: scoped(`demo-bar-${profile.ticker}-${barTime.slice(0, 10)}`), ticker: scoped(profile.ticker), interval: "1d",
        bar_time: barTime, open: open.toFixed(4), high: high.toFixed(4), low: low.toFixed(4), close: close.toFixed(4),
        vwap: ((open + high + low + close) / 4).toFixed(4), volume: String(18_000_000 + index * 725_000),
        source: "demo-isolated", fetched_at: current, created_at: current, updated_at: current,
      };
    });
  });

  const tradeEvents: DemoRow[] = [
    ...tradeConfigs.map((trade) => ({
      id: scoped(`demo-event-${trade.key}-plan`), trade_id: scoped(trade.key), type: "plan_created", title: "Trade plan created",
      description: trade.setup, occurred_at: dateBefore(now, trade.days + 1), created_at: dateBefore(now, trade.days + 1), updated_at: current,
    })),
    ...executionConfigs.map((fill) => ({
      id: scoped(`demo-event-${fill.key}`), trade_id: scoped(fill.trade), type: "execution", title: `${fill.side} ${fill.quantity} @ ${fill.price}`,
      description: "Fictional execution for the demo workspace", occurred_at: dateBefore(now, fill.days), created_at: dateBefore(now, fill.days), updated_at: current,
    })),
  ];

  const reviews: DemoRow[] = [{
    id: scoped("demo-review-pltr"), trade_id: scoped("demo-pltr"), close_date: dateBefore(now, 20), exit_reason: "Target",
    mfe: "14.5", mae: "-3.2", plan_adherence: "Yes", setup_quality: 4, entry_quality: 4, risk_discipline: 5,
    exit_quality: 4, emotion_control: 4, best_decision: "Defined the exit before entry and followed it.",
    biggest_mistake: "The initial position could have been staged rather than entered at once.",
    market_reality: "Momentum held through the planned target.", core_learning: "A predefined target reduced hesitation during volatility.",
    rule_change: "Keep using staged entries when post-earnings ranges are unusually wide.", emotion_tag: "Calm",
    mistake_tags: "[]", strength_tags: "[\"Followed plan\",\"Decisive exit\"]", rule_violation: 0,
    summary: "A profitable swing completed according to plan.", created_at: dateBefore(now, 20), updated_at: current,
  }];

  const journals: DemoRow[] = [
    {
      id: scoped("demo-journal-1"), date: scoped(dateBefore(now, 2).slice(0, 10)), market_regime: "Constructive, selective risk-on",
      spy_qqq_trend: "Above medium-term trend", volatility: "Moderate", trades_summary: "Raised the NVDA stop and reviewed GOOGL sizing.",
      emotion: "Calm and patient", fomo: 0, rule_violation: 0, summary: "No new trade was needed; managing existing risk was the correct action.",
      created_at: dateBefore(now, 2), updated_at: dateBefore(now, 2),
    },
    {
      id: scoped("demo-journal-2"), date: scoped(current.slice(0, 10)), market_regime: "Mixed leadership",
      spy_qqq_trend: "Trend intact with narrower breadth", volatility: "Moderate", trades_summary: "Reviewed open theses and left position sizes unchanged.",
      emotion: "Focused", fomo: 0, rule_violation: 0, summary: "Wait for evidence instead of reacting to intraday noise.",
      created_at: current, updated_at: current,
    },
  ];

  const changes = [1200, -450, 880, 520, -200, 1640, 760, -310, 1900, 600, 580];
  let nav = 250000;
  const snapshots: DemoRow[] = [];
  const dailyPerformance: DemoRow[] = [];
  changes.forEach((change, index) => {
    const days = changes.length - 1 - index;
    const startingNav = nav;
    nav += change;
    const date = dateBefore(now, days).slice(0, 10);
    const syncedAt = dateBefore(now, days);
    const stock = 26000 + index * 265;
    snapshots.push({
      id: scoped(`demo-snapshot-${date}`), account_mode: "live", provider: "demo", currency: "USD",
      net_liquidation: nav.toFixed(2), cash: (nav - stock).toFixed(2), stock: stock.toFixed(2), report_date: date,
      synced_at: syncedAt, created_at: syncedAt, updated_at: syncedAt,
    });
    dailyPerformance.push({
      id: scoped(`demo-performance-${date}`), account_mode: "live", provider: "demo", currency: "USD", report_date: date,
      from_date: date, to_date: date, starting_nav: startingNav.toFixed(2), ending_nav: nav.toFixed(2), external_flows: "0",
      daily_pnl: change.toFixed(2), mtm: change.toFixed(2), realized: days === 20 ? "650.00" : "0", change_in_unrealized: change.toFixed(2),
      commissions: "-4.25", dividends: "0", interest: "0", fees: "0", fx_translation: "0", other: "0",
      twr: (change / startingNav).toFixed(8), synced_at: syncedAt, created_at: syncedAt, updated_at: syncedAt,
    });
  });

  return {
    scopeKey, settingsId: `${scopeKey}default`, trades, orders, executions, reviews, journals, priceMarks, tradeEvents,
    snapshots, dailyPerformance, marketBars,
  };
}

export async function seedDemoWorkspace(scopeKey: string, now: Date | string = new Date()) {
  const fixture = buildDemoWorkspaceBlueprint(scopeKey, now);
  await ensureUserWorkspace(fixture.settingsId);
  const d1 = getD1();
  const existing = await d1.prepare("SELECT id FROM trades WHERE id=? LIMIT 1").bind(fixture.trades[0].id).first();
  if (existing) return { seeded: false, trades: fixture.trades.length, snapshots: fixture.snapshots.length };

  await d1.batch([
    d1.prepare("UPDATE settings SET base_currency='USD',timezone='America/New_York',initial_cash_hkd='250000',default_fx_rate='1',updated_at=? WHERE id=?")
      .bind(new Date(now).toISOString(), fixture.settingsId),
    ...fixture.trades.map((row) => insertOrIgnore(d1, "trades", row)),
    ...fixture.orders.map((row) => insertOrIgnore(d1, "orders", row)),
    ...fixture.executions.map((row) => insertOrIgnore(d1, "executions", row)),
    ...fixture.reviews.map((row) => insertOrIgnore(d1, "reviews", row)),
    ...fixture.journals.map((row) => insertOrIgnore(d1, "journals", row)),
    ...fixture.priceMarks.map((row) => insertOrIgnore(d1, "price_marks", row)),
    ...fixture.tradeEvents.map((row) => insertOrIgnore(d1, "trade_events", row)),
    ...fixture.snapshots.map((row) => insertOrIgnore(d1, "account_snapshots", row)),
    ...fixture.dailyPerformance.map((row) => insertOrIgnore(d1, "daily_account_performance", row)),
    ...fixture.marketBars.map((row) => insertOrIgnore(d1, "market_bars", row)),
  ]);
  return { seeded: true, trades: fixture.trades.length, snapshots: fixture.snapshots.length };
}
