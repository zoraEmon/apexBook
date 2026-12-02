/**
 * @file database.ts
 * @description SQLite (better-sqlite3) singleton connection manager for ApexBook.
 * Initializes WAL journaling mode, foreign key constraints, and idempotent DDL schema.
 *
 * Architecture Role: Persistence Tier — single source of truth shared by Web Portal and OpenClaw Bot.
 * Target Timezone: Asia/Manila (UTC+8)
 */

import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { CONFIG } from "../config.js";

/** Singleton better-sqlite3 database handle for the active process. */
let dbInstance: Database.Database | null = null;

/**
 * Returns the active SQLite database connection, initializing the file, WAL mode,
 * foreign keys, and schema DDL on first access.
 *
 * Reads `process.env.DATABASE_PATH` dynamically so isolated test suites can override
 * the database location (including `:memory:` or a temporary file path).
 *
 * @returns {Database.Database} Ready-to-query SQLite database instance.
 */
export function getDatabase(): Database.Database {
  // Reuse the existing connection if already initialized
  if (dbInstance) {
    return dbInstance;
  }

  // Allow runtime override via environment variable for isolated test runs
  const dbPath = process.env.DATABASE_PATH || CONFIG.DATABASE_PATH;

  // Ensure the parent directory exists when using a file-backed SQLite database
  if (dbPath !== ":memory:") {
    const dbDir = path.dirname(dbPath);
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }
  }

  // Open SQLite connection and configure concurrency + referential integrity pragmas
  dbInstance = new Database(dbPath);
  dbInstance.pragma("journal_mode = WAL");
  dbInstance.pragma("foreign_keys = ON");

  // Load and execute idempotent DDL schema (services, specialists, appointments, indexes)
  const schemaPath = path.resolve(import.meta.dirname, "schema.sql");
  if (fs.existsSync(schemaPath)) {
    const schemaSql = fs.readFileSync(schemaPath, "utf-8");
    dbInstance.exec(schemaSql);
  }

  return dbInstance;
}

/**
 * Closes the active SQLite connection and clears the singleton handle.
 * Used during graceful shutdown and automated test teardown.
 *
 * @returns {void}
 */
export function closeDatabase(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}
