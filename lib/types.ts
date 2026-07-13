export type Strategy = "Unclassified" | "Core" | "Satellite" | "Swing" | "Moonshot";
export type AccountMode = "live" | "paper";
export type Trade = typeof import("../db/schema").trades.$inferSelect;
export type Order = typeof import("../db/schema").orders.$inferSelect;
export type Execution = typeof import("../db/schema").executions.$inferSelect;
export type Review = typeof import("../db/schema").reviews.$inferSelect;
export type Journal = typeof import("../db/schema").journals.$inferSelect;
export type PriceMark = typeof import("../db/schema").priceMarks.$inferSelect;
export type TradeEvent = typeof import("../db/schema").tradeEvents.$inferSelect;
export type Attachment = typeof import("../db/schema").attachments.$inferSelect;
export type Setting = typeof import("../db/schema").settings.$inferSelect;
export type SyncRun = typeof import("../db/schema").syncRuns.$inferSelect;
export type AccountSnapshot = typeof import("../db/schema").accountSnapshots.$inferSelect;
export type MarketBar = typeof import("../db/schema").marketBars.$inferSelect;

export type AppState = {
  settings: Setting;
  trades: Trade[];
  orders: Order[];
  executions: Execution[];
  reviews: Review[];
  journals: Journal[];
  priceMarks: PriceMark[];
  events: TradeEvent[];
  attachments: Attachment[];
  syncRuns: SyncRun[];
  accountSnapshots: AccountSnapshot[];
  marketBars: MarketBar[];
};
