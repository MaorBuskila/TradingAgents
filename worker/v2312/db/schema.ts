import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// One row for the fixed historical diagnostic. No account or credential data.
export const alpacaCheck = sqliteTable("alpaca_check", {
  id: integer("id").primaryKey(),
  generation: integer("generation").notNull(),
  blockedUntil: integer("blocked_until").notNull(),
  latest: text("latest"),
  usable: text("usable"),
});

export const taHistory = sqliteTable("ta_history", {
  symbol: text("symbol").primaryKey(),
  bars: text("bars").notNull(),
  captured: text("captured").notNull(),
});

export const taSamples = sqliteTable("ta_samples", {
  slot: text("slot").primaryKey(),
  day: text("day").notNull(),
  phase: text("phase").notNull(),
  state: text("state").notNull(),
  attempt: integer("attempt").notNull(),
  expires: integer("expires").notNull(),
  token: text("token").notNull(),
  captured: text("captured"),
  payload: text("payload"),
});

export const taAudits = sqliteTable("ta_audits", {
  symbol: text("symbol").primaryKey(),
  day: text("day").notNull(),
  completed: integer("completed").notNull(),
  conclusion: text("conclusion").notNull(),
  reports: text("reports").notNull(),
});

// Isolated best-effort public research. The prospective price study never reads this table.
export const taResearch13=sqliteTable('ta_research13',{
  slot:text('slot').primaryKey(),
  symbol:text('symbol').notNull(),
  asOf:text('asOf').notNull(),
  captured:text('captured'),
  payload:text('payload')
})

// Date-bound private brief. Never consumed by price collection or the trial.
export const taMorning14=sqliteTable('ta_morning14',{
  day:text('day').primaryKey(),
  digest:text('digest').notNull(),
  snapshot:text('snapshot').notNull()
})
