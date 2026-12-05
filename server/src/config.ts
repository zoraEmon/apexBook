/**
 * @file config.ts
 * @description Centralized runtime configuration for the ApexBook Core API server.
 * Loads environment variables via `dotenv`, defines Philippine operating-hour boundaries
 * (`Asia/Manila`, 09:00–18:00), and resolves the server-side admin API key with
 * fail-closed production semantics.
 *
 * Architecture Role: Service Tier — Configuration & Environment Loader.
 * Target Timezone: Asia/Manila (UTC+8)
 */

import path from "node:path";
import dotenv from "dotenv";

dotenv.config();

/**
 * Local development/test fallback admin key used ONLY when `NODE_ENV !== "production"`
 * and `ADMIN_API_KEY` is not explicitly configured in the environment.
 */
export const DEFAULT_DEV_ADMIN_API_KEY = "apexbook-dev-admin-key";

/**
 * Resolves the active server-side admin API key at request time.
 *
 * - If `process.env.ADMIN_API_KEY` is defined, returns its value verbatim.
 * - Otherwise, in `production`, returns an empty string so privileged admin mutations
 *   fail closed until an explicit key is provisioned.
 * - In `development` / `test`, falls back to {@link DEFAULT_DEV_ADMIN_API_KEY}.
 *
 * @returns {string} Expected admin API key, or empty string if unconfigured in production.
 */
export function getAdminApiKey(): string {
  if (process.env.ADMIN_API_KEY !== undefined) {
    return process.env.ADMIN_API_KEY;
  }
  return process.env.NODE_ENV === "production" ? "" : DEFAULT_DEV_ADMIN_API_KEY;
}

/**
 * Immutable runtime configuration object for the Express API server.
 */
export const CONFIG = {
  /** HTTP listen port (default: 3001). */
  PORT: parseInt(process.env.PORT || "3001", 10),
  /** Node runtime environment (`development` | `test` | `production`). */
  NODE_ENV: process.env.NODE_ENV || "development",
  /** Primary Web Portal origin for documentation/CORS context. */
  CLIENT_ORIGIN: process.env.CLIENT_ORIGIN || "http://localhost:5173",
  /** Filesystem path to the SQLite database file. */
  DATABASE_PATH: process.env.DATABASE_PATH || path.resolve(process.cwd(), "data/apexbook.db"),
  /** Authoritative business timezone (`Asia/Manila`, UTC+8). */
  TIMEZONE: process.env.TIMEZONE || "Asia/Manila",
  /** Initial admin API key resolved at boot (use `getAdminApiKey()` for live env checks). */
  ADMIN_API_KEY: getAdminApiKey(),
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
