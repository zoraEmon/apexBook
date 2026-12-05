/**
 * @file config.ts
 * @description Centralized runtime configuration for the ApexBook Core API server.
 * Loads environment variables via `dotenv`, defines Philippine operating-hour boundaries
 * (`Asia/Manila`, 09:00–18:00), and resolves the explicitly provisioned server-side
 * `ADMIN_API_KEY` with fail-closed semantics across all environments.
 *
 * Architecture Role: Service Tier — Configuration & Environment Loader.
 * Target Timezone: Asia/Manila (UTC+8)
 */

import path from "node:path";
import dotenv from "dotenv";

dotenv.config();

/**
 * Resolves the explicitly provisioned server-side admin API key at request time.
 *
 * Security invariant: There is NO hardcoded default secret in any environment.
 * When `process.env.ADMIN_API_KEY` is unset or blank, this function returns an empty
 * string so all privileged `ADMIN_DASHBOARD` operations and admin session logins fail closed.
 *
 * @returns {string} Provisioned admin API key, or empty string when unconfigured.
 */
export function getAdminApiKey(): string {
  return process.env.ADMIN_API_KEY?.trim() || "";
}

/**
 * Immutable runtime configuration object for the Express API server.
 */
export const CONFIG = {
  /** HTTP listen port (default: 3001). */
  PORT: parseInt(process.env.PORT || "3001", 10),
  /** Node runtime environment (`development` | `test` | `production`). */
  NODE_ENV: process.env.NODE_ENV || "development",
  /** Allowed browser origin(s) for CORS (comma-separated; default: http://localhost:5173). */
  CLIENT_ORIGIN: process.env.CLIENT_ORIGIN || "http://localhost:5173",
  /** Filesystem path to the SQLite database file. */
  DATABASE_PATH: process.env.DATABASE_PATH || path.resolve(process.cwd(), "data/apexbook.db"),
  /** Authoritative business timezone (`Asia/Manila`, UTC+8). */
  TIMEZONE: process.env.TIMEZONE || "Asia/Manila",
  /** Daily operating window and slot granularity in minutes from midnight (Asia/Manila). */
  BUSINESS_HOURS: {
    /** Opening boundary: 09:00 (540 minutes). */
    START_MINUTES: 540,
    /** Closing boundary: 18:00 (1080 minutes). */
    END_MINUTES: 1080,
    /** Standard slot alignment increment: 30 minutes. */
    SLOT_INTERVAL: 30
  }
};
