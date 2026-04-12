import { type SqliteStoreOptions, withSqlite } from "../services/sqlite.js";

export type TermStoreOptions = SqliteStoreOptions;

export type ManagedTermRecord = {
  termId: string;
  termName?: string;
  sequence: number;
  durationDays: number;
  baseRateBps: number;
  rateScalarBps: number;
  startsAt: string;
  maturityAt: string;
  createdAt: string;
  source: "bootstrap" | "scheduler" | "manual";
  configuredOnchainAt?: string;
  configureTxHash?: string;
};

function initTermTable(options: TermStoreOptions = {}): void {
  withSqlite((db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS managed_terms (
        term_id TEXT PRIMARY KEY,
        sequence INTEGER NOT NULL,
        maturity_at TEXT NOT NULL,
        payload TEXT NOT NULL
      )
    `);
  }, options);
}

export async function readManagedTerms(options: TermStoreOptions = {}): Promise<ManagedTermRecord[]> {
  initTermTable(options);
  return withSqlite((db) => {
    const rows = db.prepare("SELECT payload FROM managed_terms ORDER BY sequence ASC, maturity_at ASC").all();
    return rows.map((row) => JSON.parse(String(row.payload)) as ManagedTermRecord);
  }, options);
}

export async function upsertManagedTerm(
  record: ManagedTermRecord,
  options: TermStoreOptions = {}
): Promise<ManagedTermRecord> {
  initTermTable(options);
  withSqlite((db) => {
    db.prepare(
      `
        INSERT INTO managed_terms (term_id, sequence, maturity_at, payload)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(term_id) DO UPDATE SET
          sequence = excluded.sequence,
          maturity_at = excluded.maturity_at,
          payload = excluded.payload
      `
    ).run(record.termId, record.sequence, record.maturityAt, JSON.stringify(record));
  }, options);
  return record;
}

export async function replaceManagedTerms(
  records: ManagedTermRecord[],
  options: TermStoreOptions = {}
): Promise<ManagedTermRecord[]> {
  const sorted = records.slice().sort((a, b) => a.sequence - b.sequence);
  initTermTable(options);
  withSqlite((db) => {
    db.exec("BEGIN");
    try {
      db.exec("DELETE FROM managed_terms");
      const stmt = db.prepare(
        `
          INSERT INTO managed_terms (term_id, sequence, maturity_at, payload)
          VALUES (?, ?, ?, ?)
        `
      );
      for (const record of sorted) {
        stmt.run(record.termId, record.sequence, record.maturityAt, JSON.stringify(record));
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }, options);
  return sorted;
}
