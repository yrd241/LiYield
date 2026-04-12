import type { ManagedTermBasket } from "../types.js";
import { type SqliteStoreOptions, withSqlite } from "../services/sqlite.js";

export type TermBasketStoreOptions = SqliteStoreOptions;

function initTermBasketTable(options: TermBasketStoreOptions = {}): void {
  withSqlite((db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS managed_term_baskets (
        term_id TEXT PRIMARY KEY,
        etf_id TEXT NOT NULL,
        captured_at TEXT NOT NULL,
        payload TEXT NOT NULL
      )
    `);
  }, options);
}

export async function readManagedTermBasket(
  termId: string,
  options: TermBasketStoreOptions = {}
): Promise<ManagedTermBasket | null> {
  initTermBasketTable(options);
  return withSqlite((db) => {
    const row = db.prepare("SELECT payload FROM managed_term_baskets WHERE term_id = ?").get(termId);
    if (!row) return null;
    return JSON.parse(String(row.payload)) as ManagedTermBasket;
  }, options);
}

export async function upsertManagedTermBasket(
  basket: ManagedTermBasket,
  options: TermBasketStoreOptions = {}
): Promise<ManagedTermBasket> {
  initTermBasketTable(options);
  withSqlite((db) => {
    db.prepare(
      `
        INSERT INTO managed_term_baskets (term_id, etf_id, captured_at, payload)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(term_id) DO UPDATE SET
          etf_id = excluded.etf_id,
          captured_at = excluded.captured_at,
          payload = excluded.payload
      `
    ).run(basket.termId, basket.etfId, basket.capturedAt, JSON.stringify(basket));
  }, options);
  return basket;
}
