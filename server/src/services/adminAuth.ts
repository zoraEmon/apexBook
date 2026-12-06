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

/** Upper bound on concurrent active in-memory admin sessions to prevent unbounded heap growth. */
export const MAX_ACTIVE_SESSIONS = 200;

/** Sliding window duration (15 minutes) for failed admin login brute-force throttling. */
export const ADMIN_AUTH_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

/** Maximum failed admin session login attempts allowed per client IP within the sliding window. */
export const MAX_FAILED_ADMIN_AUTH_ATTEMPTS = 15;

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
 * In-memory metadata stored for an active server-side admin session.
 */
interface AdminSessionRecord {
  /** UTC epoch timestamp in milliseconds when this session expires. */
  expiresAt: number;
  /**
   * SHA-256 fingerprint of the active `ADMIN_API_KEY` at mint time.
   * Ensures rotating `ADMIN_API_KEY` immediately invalidates previously issued sessions.
   */
  keyFingerprint: string;
}

/**
 * In-memory store mapping SHA-256 hashes of active session tokens to their session metadata.
 * Storing hashes avoids keeping raw bearer tokens in heap maps.
 */
const activeSessions = new Map<string, AdminSessionRecord>();

/**
 * In-memory sliding-window tracker mapping client IP strings to UTC epoch timestamps (ms)
 * of recent failed admin authentication attempts.
 */
const failedAuthAttempts = new Map<string, number[]>();

/**
 * Computes the hex-encoded SHA-256 digest of a raw token or secret for map keys and fingerprints.
 *
 * @param {string} rawValue - Raw string to hash (session token or active `ADMIN_API_KEY`).
 * @returns {string} SHA-256 hex digest.
 */
function hashSecretValue(rawValue: string): string {
  return createHash("sha256").update(rawValue, "utf8").digest("hex");
}

/**
 * Removes expired entries from the in-memory admin session map to bound memory usage.
 *
 * @param {number} nowMs - Current epoch timestamp in milliseconds.
 */
function pruneExpiredSessions(nowMs: number): void {
  for (const [tokenHash, record] of activeSessions.entries()) {
    if (record.expiresAt <= nowMs) {
      activeSessions.delete(tokenHash);
    }
  }
}

/**
 * Evaluates whether the caller's IP has exceeded the failed admin authentication threshold
 * within the sliding window (`ADMIN_AUTH_RATE_LIMIT_WINDOW_MS`).
 *
 * @param {string} clientKey - Normalized client identifier (typically `req.ip`).
 * @param {number} [nowMs=Date.now()] - Current epoch timestamp in milliseconds.
 * @returns {{ limited: boolean; retryAfterSeconds: number }} Throttle status and retry guidance.
 */
export function checkAdminAuthRateLimit(
  clientKey: string,
  nowMs: number = Date.now()
): { limited: boolean; retryAfterSeconds: number } {
  const windowStart = nowMs - ADMIN_AUTH_RATE_LIMIT_WINDOW_MS;
  const recentAttempts = (failedAuthAttempts.get(clientKey) ?? []).filter(
    (timestamp) => timestamp > windowStart
  );

  // Clean up stale buckets so idle clients do not accumulate memory
  if (recentAttempts.length === 0) {
    failedAuthAttempts.delete(clientKey);
    return { limited: false, retryAfterSeconds: 0 };
  }

  failedAuthAttempts.set(clientKey, recentAttempts);

  if (recentAttempts.length >= MAX_FAILED_ADMIN_AUTH_ATTEMPTS) {
    const oldestInWindow = recentAttempts[0];
    const retryAfterMs = Math.max(1000, oldestInWindow + ADMIN_AUTH_RATE_LIMIT_WINDOW_MS - nowMs);
    return {
      limited: true,
      retryAfterSeconds: Math.ceil(retryAfterMs / 1000)
    };
  }

  return { limited: false, retryAfterSeconds: 0 };
}

/**
 * Records a failed admin authentication attempt for the given client identifier.
 *
 * @param {string} clientKey - Normalized client identifier (typically `req.ip`).
 * @param {number} [nowMs=Date.now()] - Current epoch timestamp in milliseconds.
 */
export function recordFailedAdminAuthAttempt(clientKey: string, nowMs: number = Date.now()): void {
  const windowStart = nowMs - ADMIN_AUTH_RATE_LIMIT_WINDOW_MS;
  const recentAttempts = (failedAuthAttempts.get(clientKey) ?? []).filter(
    (timestamp) => timestamp > windowStart
  );
  recentAttempts.push(nowMs);
  failedAuthAttempts.set(clientKey, recentAttempts);
}

/**
 * Clears recorded failed authentication attempts for a client identifier (called on valid login).
 *
 * @param {string} clientKey - Normalized client identifier (typically `req.ip`).
 */
export function clearFailedAdminAuthAttempts(clientKey: string): void {
  failedAuthAttempts.delete(clientKey);
}

/**
 * Clears all in-memory admin authentication rate-limit buckets (used for clean test isolation).
 */
export function clearAllAdminAuthRateLimits(): void {
  failedAuthAttempts.clear();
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
 * Creates and persists a new cryptographically random admin session token bound to the
 * currently provisioned `ADMIN_API_KEY` fingerprint. Enforces `MAX_ACTIVE_SESSIONS` by
 * evicting expired sessions first and then the oldest entry if still at capacity.
 *
 * @returns {{ token: string; maxAgeSeconds: number }} Raw opaque token (for `HttpOnly` cookie) and TTL.
 * @throws {Error} If `ADMIN_API_KEY` is not provisioned on the server.
 */
export function createAdminSession(): { token: string; maxAgeSeconds: number } {
  const activeKey = getAdminApiKey();
  if (!activeKey) {
    throw new Error("Cannot create admin session when ADMIN_API_KEY is unconfigured.");
  }

  const nowMs = Date.now();
  pruneExpiredSessions(nowMs);

  // Enforce bounded session map capacity by evicting the oldest active session when full
  while (activeSessions.size >= MAX_ACTIVE_SESSIONS) {
    const oldestHash = activeSessions.keys().next().value;
    if (!oldestHash) {
      break;
    }
    activeSessions.delete(oldestHash);
  }

  const token = randomBytes(32).toString("hex");
  const tokenHash = hashSecretValue(token);
  activeSessions.set(tokenHash, {
    expiresAt: nowMs + ADMIN_SESSION_TTL_SECONDS * 1000,
    keyFingerprint: hashSecretValue(activeKey)
  });

  return {
    token,
    maxAgeSeconds: ADMIN_SESSION_TTL_SECONDS
  };
}

/**
 * Validates whether a raw `Cookie` header contains an active, non-expired admin session token
 * bound to the currently provisioned `ADMIN_API_KEY`.
 * Fails closed immediately if `ADMIN_API_KEY` has been removed or rotated.
 *
 * @param {string | undefined} cookieHeader - Raw `req.headers.cookie` value.
 * @returns {boolean} True when the session cookie maps to a live server-side admin session.
 */
export function hasValidAdminSessionCookie(cookieHeader: string | undefined): boolean {
  // Fail closed immediately if the server no longer has an admin secret provisioned
  const activeKey = getAdminApiKey();
  if (!activeKey) {
    return false;
  }

  const rawToken = parseCookieValue(cookieHeader, ADMIN_SESSION_COOKIE_NAME);
  if (!rawToken) {
    return false;
  }

  const tokenHash = hashSecretValue(rawToken);
  const record = activeSessions.get(tokenHash);
  if (record === undefined) {
    return false;
  }

  if (record.expiresAt <= Date.now()) {
    activeSessions.delete(tokenHash);
    return false;
  }

  // Immediately invalidate sessions minted under a prior ADMIN_API_KEY after key rotation
  const currentKeyFingerprint = hashSecretValue(activeKey);
  if (record.keyFingerprint !== currentKeyFingerprint) {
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
  activeSessions.delete(hashSecretValue(rawToken));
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
