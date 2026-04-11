import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { dataPath } from "./dataDir.js";

export type SqliteStoreOptions = {
  dbPath?: string;
  filePath?: string;
};

const defaultDatabaseFile = "liyield.sqlite";

export function resolveSqlitePath(options: SqliteStoreOptions = {}, defaultFile = defaultDatabaseFile): string {
  return options.dbPath ?? options.filePath ?? dataPath(defaultFile);
}

export function withSqlite<T>(
  callback: (db: DatabaseSync) => T,
  options: SqliteStoreOptions = {},
  defaultFile = defaultDatabaseFile
): T {
  const dbPath = resolveSqlitePath(options, defaultFile);
  mkdirSync(dirname(dbPath), { recursive: true });

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON");

  try {
    return callback(db);
  } finally {
    db.close();
  }
}
