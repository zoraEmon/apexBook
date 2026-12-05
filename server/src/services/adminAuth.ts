/**
 * @file adminAuth.ts
 * @description Server-side administrator authentication and opaque session store for ApexBook.
 * Keeps `ADMIN_API_KEY` strictly on the server (never compiled into client bundles or exposed
 * via `VITE_*` variables), verifies credentials in constant time (`crypto.timingSafeEqual`),
 * and manages short-lived `HttpOnly; SameSite=Strict` session cookies for browser AdminView actions.
 *
 * Architecture Role: Service Tier — Admin Authentication & Session Management.
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import { APEXBOOK_ADMIN_KEY_HEADER } from "@apexbook/shared";
import { getAdminApiKey } from "../config.js";

/** Cookie name storing the opaque server-issued admin session token. */
export const ADMIN_SESSION_COOKIE_NAME = "apexbook_admin_session";

/** Default admin session lifetime in seconds (8 hours). */
export const ADMIN_SESSION_TTL_SECONDS = 8 * 60 * 60;

/**
 * Structured authentication result returned by {@link authenticateAdminRequest}.
 */
export interface AdminAuthResult {
  /** True if and only if the request presented a valid server-side admin credential or session. */
  authenticated: boolean;
  /**
   * True when the caller explicitly supplied `X-ApexBook-Admin-Key` with an invalid,
   * empty, or duplicated value (causes callers to receive 401 rather than silently downgrading).
   */
  invalidHeaderProvided: boolean;
}

/**
 * In-memory store mapping SHA-256 hashes of active session tokens to their UTC expiration
 * timestamp in epoch milliseconds. Storing hashes avoids keeping raw bearer tokens in heap maps.
 */
const activeSessions = new Map<string, number>();

/**
 * Computes the hex-encoded SHA-256 digest of a raw session token.
 *
 * @param {string} rawToken - Opaque hex session token from cookie or newly generated.
 * @returns {string} SHA-256 hex digest used as the session store key.
 */
function hashSessionToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

/**
 * Removes expired entries from the in-memory admin session map to bound memory usage.
 *
 * @param {number} nowMs - Current epoch timestamp in milliseconds.
 */
function pruneExpiredSessions(nowMs: number): void {
  for (const [tokenHash, expiresAt] of activeSessions.entries()) {
    if (expiresAt <= nowMs) {
      activeSessions.delete(tokenHash);
    }
  }
}

/**
 * Extracts a single named cookie value from a raw HTTP `Cookie` header without external middleware.
 *
 * @param {string | undefined} cookieHeader - Raw `req.headers.cookie` string.
 * @param {string} cookieName - Target cookie key name.
 * @returns {string | undefined} Trimmed cookie value if present, otherwise `undefined`.
 */
export function parseCookieValue(
  cookieHeader: string | undefined,
  cookieName: string
): string | undefined {
  if (!cookieHeader) {
    return undefined;
  }

  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const separatorIndex = pair.indexOf("=");
    if (separatorIndex === -1) {
      continue;
    }
    const key = pair.slice(0, separatorIndex).trim();
    if (key === cookieName) {
      const value = pair.slice(separatorIndex + 1).trim();
      return value || undefined;
    }
  }

  return undefined;
}

/**
 * Verifies a candidate admin key against the server's explicitly provisioned `ADMIN_API_KEY`
 * using constant-time byte comparison (`crypto.timingSafeEqual`).
 *
 * Fails closed whenever `ADMIN_API_KEY` is unconfigured/blank or the candidate is empty/mismatched.
 *
 * @param {string | undefined} candidateKey - Caller-supplied secret candidate.
 * @returns {boolean} True if and only if the server key is configured and matches in constant time.
 */
export function verifyAdminApiKey(candidateKey: string | undefined): boolean {
  const expectedKey = getAdminApiKey();
  if (!expectedKey || typeof candidateKey !== "string") {
    return false;
  }

  const trimmedCandidate = candidateKey.trim();
  if (!trimmedCandidate) {
    return false;
  }

  const providedBuffer = Buffer.from(trimmedCandidate, "utf8");
  const expectedBuffer = Buffer.from(expectedKey, "utf8");

  if (providedBuffer.length !== expectedBuffer.length) {
    return false;
  }

  return timingSafeEqual(providedBuffer, expectedBuffer);
}

/**
 * Creates and persists a new cryptographically random admin session token.
 *
 * @returns {{ token: string; maxAgeSeconds: number }} Raw opaque token (for `HttpOnly` cookie) and TTL.
 */
export function createAdminSession(): { token: string; maxAgeSeconds: number } {
  const nowMs = Date.now();
  pruneExpiredSessions(nowMs);

  const token = randomBytes(32).toString("hex");
  const tokenHash = hashSessionToken(token);
  activeSessions.set(tokenHash, nowMs + ADMIN_SESSION_TTL_SECONDS * 1000);

  return {
    token,
    maxAgeSeconds: ADMIN_SESSION_TTL_SECONDS
  };
}

/**
 * Validates whether a raw `Cookie` header contains an active, non-expired admin session token.
 * Also fails closed if `ADMIN_API_KEY` has been removed from the server environment.
 *
 * @param {string | undefined} cookieHeader - Raw `req.headers.cookie` value.
 * @returns {boolean} True when the session cookie maps to a live server-side admin session.
 */
export function hasValidAdminSessionCookie(cookieHeader: string | undefined): boolean {
  // Fail closed immediately if the server no longer has an admin secret provisioned
  if (!getAdminApiKey()) {
    return false;
  }

  const rawToken = parseCookieValue(cookieHeader, ADMIN_SESSION_COOKIE_NAME);
  if (!rawToken) {
    return false;
  }

  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = activeSessions.get(tokenHash);
  if (expiresAt === undefined) {
    return false;
  }

  if (expiresAt <= Date.now()) {
    activeSessions.delete(tokenHash);
    return false;
  }

  return true;
}

/**
 * Revokes the admin session identified by the request's `Cookie` header, if present.
 *
 * @param {string | undefined} cookieHeader - Raw `req.headers.cookie` value.
 */
export function revokeAdminSessionCookie(cookieHeader: string | undefined): void {
  const rawToken = parseCookieValue(cookieHeader, ADMIN_SESSION_COOKIE_NAME);
  if (!rawToken) {
    return;
  }
  activeSessions.delete(hashSessionToken(rawToken));
}

/**
 * Clears all active in-memory admin sessions (used for clean test isolation or emergency revocation).
 */
export function clearAllAdminSessions(): void {
  activeSessions.clear();
}

/**
 * Evaluates whether an incoming Express request carries verified server-side admin credentials.
 *
 * Checks `X-ApexBook-Admin-Key` first (for non-browser API clients/tests); if that header is
 * explicitly provided but invalid/duplicated, sets `invalidHeaderProvided = true` without falling
 * back to cookies. Otherwise checks the server-issued `HttpOnly` `apexbook_admin_session` cookie.
 *
 * @param {Request} req - Incoming Express HTTP request.
 * @returns {AdminAuthResult} Structured authentication evaluation result.
 */
export function authenticateAdminRequest(req: Request): AdminAuthResult {
  const rawAdminKeyHeader = req.headers[APEXBOOK_ADMIN_KEY_HEADER];

  if (rawAdminKeyHeader !== undefined) {
    const isValidHeader =
      typeof rawAdminKeyHeader === "string" && verifyAdminApiKey(rawAdminKeyHeader);
    return {
      authenticated: isValidHeader,
      invalidHeaderProvided: !isValidHeader
    };
  }

  return {
    authenticated: hasValidAdminSessionCookie(req.headers.cookie),
    invalidHeaderProvided: false
  };
}
