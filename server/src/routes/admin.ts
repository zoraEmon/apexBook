/**
 * @file admin.ts
 * @description Express router for server-verified administrator session management (`/api/admin/session`).
 * Issues and revokes `HttpOnly; SameSite=Strict` opaque session cookies so the browser AdminView
 * can execute privileged `ADMIN_DASHBOARD` appointment status transitions without ever bundling
 * or exposing `ADMIN_API_KEY` in client-side JavaScript.
 *
 * Architecture Role: Service Tier — Admin Session HTTP Route Handler.
 */

import { Router, type Request } from "express";
import { z } from "zod";
import { APEXBOOK_ADMIN_KEY_HEADER, type AdminSessionStatusResponse } from "@apexbook/shared";
import { getAdminApiKey } from "../config.js";
import {
  ADMIN_SESSION_COOKIE_NAME,
  authenticateAdminRequest,
  checkAdminAuthRateLimit,
  clearFailedAdminAuthAttempts,
  createAdminSession,
  recordFailedAdminAuthAttempt,
  revokeAdminSessionCookie,
  verifyAdminApiKey
} from "../services/adminAuth.js";

/** Express router mounted at `/api/admin`. */
export const adminRouter = Router();

/**
 * Strict Zod validation schema for `POST /api/admin/session` payloads.
 * Allows passing `adminKey` in the JSON body (or omitting body when using `X-ApexBook-Admin-Key`).
 */
const createSessionSchema = z
  .object({
    adminKey: z.string().min(1, "adminKey must be a non-empty string").optional()
  })
  .strict();

/**
 * Determines whether the `Secure` attribute should be set on admin session cookies.
 *
 * Security invariant: Relies strictly on Express's `req.secure`, which evaluates direct TLS
 * connections and only honors `X-Forwarded-Proto` when `TRUST_PROXY` is explicitly configured
 * on the Express app (`app.set("trust proxy", CONFIG.TRUST_PROXY)`).
 *
 * @param {Request} req - Incoming Express request.
 * @returns {boolean} True when the request arrived over a trusted HTTPS connection.
 */
function shouldUseSecureCookie(req: Request): boolean {
  return Boolean(req.secure);
}

/**
 * Resolves a normalized client identifier for brute-force rate limiting on `/api/admin/session`.
 *
 * @param {Request} req - Incoming Express request.
 * @returns {string} Client IP address resolved via Express `trust proxy` configuration.
 */
function getClientRateLimitKey(req: Request): string {
  return req.ip || req.socket.remoteAddress || "unknown";
}

/**
 * Formats a `Set-Cookie` header value for the `apexbook_admin_session` cookie.
 *
 * @param {string} value - Opaque session token (or empty string when clearing).
 * @param {number} maxAgeSeconds - Cookie lifetime in seconds (0 to expire immediately).
 * @param {boolean} secure - Whether to append the `Secure` directive.
 * @returns {string} Serialized `Set-Cookie` header value.
 */
function formatSessionCookie(value: string, maxAgeSeconds: number, secure: boolean): string {
  const directives = [
    `${ADMIN_SESSION_COOKIE_NAME}=${value}`,
    "HttpOnly",
    "SameSite=Strict",
    "Path=/api",
    `Max-Age=${maxAgeSeconds}`
  ];
  if (secure) {
    directives.push("Secure");
  }
  return directives.join("; ");
}

/**
 * GET /api/admin/session
 * Reports whether the caller currently holds a valid admin session/credential and whether
 * `ADMIN_API_KEY` is provisioned on the server (never exposes the key itself).
 */
adminRouter.get("/session", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const configured = Boolean(getAdminApiKey());
  const auth = authenticateAdminRequest(req);

  const payload: AdminSessionStatusResponse = {
    authenticated: auth.authenticated,
    configured
  };
  return res.json(payload);
});

/**
 * POST /api/admin/session
 * Validates the operator-supplied admin secret against `process.env.ADMIN_API_KEY` and
 * issues an `HttpOnly; SameSite=Strict` session cookie on success.
 */
adminRouter.post("/session", (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  // Reject immediately when the server has no explicitly provisioned ADMIN_API_KEY (fail-closed)
  if (!getAdminApiKey()) {
    return res.status(401).json({
      error: "UNAUTHORIZED",
      message: "Admin API key is not configured on the server."
    });
  }

  // Enforce brute-force sliding-window throttling before verifying credentials
  const clientKey = getClientRateLimitKey(req);
  const rateLimit = checkAdminAuthRateLimit(clientKey);
  if (rateLimit.limited) {
    res.setHeader("Retry-After", String(rateLimit.retryAfterSeconds));
    return res.status(429).json({
      error: "RATE_LIMITED",
      message: "Too many failed admin authentication attempts. Please try again later."
    });
  }

  // Validate optional JSON body strictly so unexpected fields are rejected with 422
  const parseResult = createSessionSchema.safeParse(req.body ?? {});
  if (!parseResult.success) {
    return res.status(422).json({
      error: "VALIDATION_FAILED",
      message: "Invalid admin session request payload.",
      details: parseResult.error.format()
    });
  }

  const rawHeaderKey = req.headers[APEXBOOK_ADMIN_KEY_HEADER];
  if (rawHeaderKey !== undefined && typeof rawHeaderKey !== "string") {
    recordFailedAdminAuthAttempt(clientKey);
    return res.status(401).json({
      error: "UNAUTHORIZED",
      message: "Invalid admin credentials."
    });
  }

  // Verify credentials from JSON body (`adminKey`) and/or `X-ApexBook-Admin-Key` header.
  // When BOTH are supplied, BOTH must independently match ADMIN_API_KEY in constant time
  // so conflicting or invalid headers are never silently ignored.
  const bodyKey = parseResult.data.adminKey;
  const hasBodyKey = bodyKey !== undefined;
  const hasHeaderKey = rawHeaderKey !== undefined;
  const isValidCredentials =
    (hasBodyKey || hasHeaderKey) &&
    (!hasBodyKey || verifyAdminApiKey(bodyKey)) &&
    (!hasHeaderKey || verifyAdminApiKey(rawHeaderKey));

  if (!isValidCredentials) {
    recordFailedAdminAuthAttempt(clientKey);
    return res.status(401).json({
      error: "UNAUTHORIZED",
      message: "Invalid admin credentials."
    });
  }

  // Reset failed-attempt counter on valid login, rotate any prior session token, and mint cookie
  clearFailedAdminAuthAttempts(clientKey);
  revokeAdminSessionCookie(req.headers.cookie);
  const { token, maxAgeSeconds } = createAdminSession();
  res.setHeader(
    "Set-Cookie",
    formatSessionCookie(token, maxAgeSeconds, shouldUseSecureCookie(req))
  );

  const payload: AdminSessionStatusResponse = {
    authenticated: true,
    configured: true
  };
  return res.json(payload);
});

/**
 * DELETE /api/admin/session
 * Revokes the active server-side admin session and expires the browser cookie immediately.
 */
adminRouter.delete("/session", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  revokeAdminSessionCookie(req.headers.cookie);
  res.setHeader("Set-Cookie", formatSessionCookie("", 0, shouldUseSecureCookie(req)));

  const payload: AdminSessionStatusResponse = {
    authenticated: false,
    configured: Boolean(getAdminApiKey())
  };
  return res.json(payload);
});
