import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import * as tradingSchema from "./schema";
import * as researchSchema from "./research-schema";

const schema = { ...tradingSchema, ...researchSchema };

export function getDb() {
  if (!env.DB) {
    throw new Error(
      "Cloudflare D1 binding `DB` is unavailable. Set the `d1` field in .openai/hosting.json to `DB` or let your control plane inject the real binding values before using the database."
    );
  }

  return drizzle(env.DB, { schema });
}

export function getD1() {
  if (!env.DB) throw new Error("D1 binding DB is unavailable");
  return env.DB;
}

export function getFiles() {
  if (!env.FILES) throw new Error("R2 binding FILES is unavailable");
  return env.FILES;
}
