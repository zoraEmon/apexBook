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
  createAdminSession,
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
 * Determines whether the `Secure` attribute should be set on admin session cookies
 * based on direct TLS termination (`req.secure`) or reverse-proxy `X-Forwarded-Proto`.
 *
 * @param {Request} req - Incoming Express request.
 * @returns {boolean} True when the request arrived over HTTPS.
 */
function shouldUseSecureCookie(req: Request): boolean {
  const forwardedProto = req.headers["x-forwarded-proto"];
  const isForwardedHttps =
    typeof forwardedProto === "string" &&
    forwardedProto.split(",")[0]?.trim().toLowerCase() === "https";
  return req.secure || isForwardedHttps;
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
    return res.status(401).json({
      error: "UNAUTHORIZED",
      message: "Invalid admin credentials."
    });
  }

  // Accept credential from JSON body (`adminKey`) or `X-ApexBook-Admin-Key` header
  const candidateKey = parseResult.data.adminKey ?? rawHeaderKey;
  if (!verifyAdminApiKey(candidateKey)) {
    return res.status(401).json({
      error: "UNAUTHORIZED",
      message: "Invalid admin credentials."
    });
  }

  // Rotate any prior session token and mint a fresh opaque HttpOnly session cookie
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
