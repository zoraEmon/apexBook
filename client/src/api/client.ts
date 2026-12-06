/**
 * @file client.ts
 * @description Typed HTTP REST client communicating with the ApexBook Core API (`/api/*`).
 * Wraps fetch requests with structured `ApiError` parsing so UI components and the OpenClaw
 * Chat Simulator can deterministically handle 409 slot conflicts (`suggestedSlots`),
 * 422 validation errors, and 403 authorization failures.
 *
 * Architecture Role: Client Tier — Typed API Bridge.
 */

import {
  APEXBOOK_SOURCE_HEADER,
  type AdminSessionStatusResponse,
  type ApiErrorResponse,
  type Appointment,
  type AvailabilityResponse,
  type BookingStatus,
  type CatalogResponse,
  type CreateAppointmentRequest,
  type DemoResetResponse,
  type StatusUpdateSource
} from "@apexbook/shared";

/**
 * Normalizes a raw API base URL by trimming whitespace and stripping trailing slashes.
 *
 * @param {string | undefined} rawBaseUrl - Raw `VITE_API_URL` value.
 * @returns {string} Normalized base URL without trailing slashes (or empty string when unset).
 */
function normalizeApiBaseUrl(rawBaseUrl: string | undefined): string {
  return (rawBaseUrl ?? "").trim().replace(/\/+$/, "");
}

/**
 * Resolves the optional API base URL from Vite's public `VITE_API_URL` environment variable
 * (e.g., `http://localhost:3001` in Docker Compose setups), falling back to same-origin relative
 * `/api/...` paths when unset. Safely guards `import.meta.env` for non-Vite Node test runtimes.
 */
const viteEnv = import.meta.env as ImportMetaEnv | undefined;
const API_BASE_URL: string = normalizeApiBaseUrl(viteEnv?.VITE_API_URL);

/**
 * Resolves a relative `/api/...` endpoint path against `VITE_API_URL` when configured,
 * or returns the relative same-origin path unchanged when `VITE_API_URL` is unset.
 *
 * Deduplicates an accidental `/api` suffix on `baseUrl` when `path` already starts with `/api`
 * (e.g., `VITE_API_URL=http://localhost:3001/api` + `/api/catalog` -> `http://localhost:3001/api/catalog`).
 *
 * @param {string} path - Relative API endpoint path (e.g., "/api/catalog").
 * @param {string} [baseUrlOverride] - Optional explicit base URL override (primarily for unit tests).
 * @returns {string} Resolved URL suitable for `fetch` or `EventSource`.
 */
export function buildApiUrl(path: string, baseUrlOverride?: string): string {
  const effectiveBase =
    baseUrlOverride !== undefined ? normalizeApiBaseUrl(baseUrlOverride) : API_BASE_URL;
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;

  if (!effectiveBase) {
    return path;
  }

  // Avoid doubling `/api/api/...` if an operator configured VITE_API_URL with a trailing `/api`
  if (
    effectiveBase.endsWith("/api") &&
    (normalizedPath === "/api" || normalizedPath.startsWith("/api/"))
  ) {
    return `${effectiveBase.slice(0, -4)}${normalizedPath}`;
  }

  return `${effectiveBase}${normalizedPath}`;
}

/**
 * Typed error class thrown when any ApexBook API endpoint returns a non-2xx HTTP response.
 */
export class ApiError extends Error {
  /** HTTP status code returned by the server. */
  public readonly statusCode: number;
  /** Machine-readable error code (e.g., "ERR_SLOT_TAKEN"). */
  public readonly error: string;
  /** Up to 3 nearest alternative start times returned on 409 ERR_SLOT_TAKEN. */
  public readonly suggestedSlots?: string[];

  /**
   * Constructs a typed ApiError from an HTTP status code and parsed JSON error payload.
   *
   * @param {number} statusCode - HTTP status code.
   * @param {ApiErrorResponse} payload - Parsed error JSON from server.
   */
  constructor(statusCode: number, payload: ApiErrorResponse) {
    super(payload.message || "Request failed");
    this.name = "ApiError";
    this.statusCode = statusCode;
    this.error = payload.error || "INTERNAL_ERROR";
    this.suggestedSlots = payload.suggestedSlots;
  }
}

/**
 * Safely parses an HTTP Response body as JSON, falling back to a structured ApiErrorResponse
 * when an upstream proxy or server returns empty or non-JSON text (e.g., 502 HTML).
 *
 * @template T Expected JSON response type.
 * @param {Response} res - Fetch API Response instance.
 * @returns {Promise<T | ApiErrorResponse>} Parsed JSON payload or structured fallback error.
 */
async function parseJsonSafely<T>(res: Response): Promise<T | ApiErrorResponse> {
  const rawText = await res.text();
  if (!rawText) {
    return {
      error: "INTERNAL_ERROR",
      message: `Empty response body (HTTP ${res.status}).`
    };
  }

  try {
    return JSON.parse(rawText) as T | ApiErrorResponse;
  } catch {
    return {
      error: "INTERNAL_ERROR",
      message: `Unexpected non-JSON response from server (HTTP ${res.status}).`
    };
  }
}

/**
 * Internal helper executing a JSON fetch call and throwing a structured ApiError on failure.
 *
 * Uses `new Headers(init?.headers)` so `Headers` instances, tuples, and plain records all merge
 * cleanly, and only attaches `Content-Type: application/json` when a request body is present so
 * cross-origin `GET` / `DELETE` calls (e.g., via `VITE_API_URL`) avoid unnecessary CORS preflights.
 *
 * @template T Expected JSON response type.
 * @param {string} url - Relative `/api/...` endpoint path.
 * @param {RequestInit} [init] - Optional fetch configuration.
 * @returns {Promise<T>} Parsed JSON response payload.
 * @throws {ApiError} When response.ok is false.
 */
async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(buildApiUrl(url), {
    credentials: "include",
    ...init,
    headers
  });

  const body = await parseJsonSafely<T>(res);
  if (!res.ok) {
    throw new ApiError(res.status, body as ApiErrorResponse);
  }
  return body as T;
}

/**
 * Fetches the unified service catalog and staff specialist directory (`GET /api/catalog`).
 *
 * @returns {Promise<CatalogResponse>} Services and specialists.
 */
export function fetchCatalog(): Promise<CatalogResponse> {
  return requestJson<CatalogResponse>("/api/catalog");
}

/**
 * Fetches dynamically computed 30-minute time slots (`GET /api/availability`).
 *
 * @param {string} date - Target date in YYYY-MM-DD format (Asia/Manila).
 * @param {string} serviceId - Selected ServiceItem.id.
 * @param {string} [specialistId="ANY"] - Specific Specialist.id or "ANY".
 * @returns {Promise<AvailabilityResponse>} Slot matrix with availability flags.
 */
export function fetchAvailability(
  date: string,
  serviceId: string,
  specialistId: string = "ANY"
): Promise<AvailabilityResponse> {
  const params = new URLSearchParams({ date, serviceId, specialistId });
  return requestJson<AvailabilityResponse>(`/api/availability?${params.toString()}`);
}

/**
 * Fetches all persisted appointments for the Admin Dashboard (`GET /api/appointments`).
 *
 * @returns {Promise<Appointment[]>} List of appointments sorted by date and startTime.
 */
export function fetchAppointments(): Promise<Appointment[]> {
  return requestJson<Appointment[]>("/api/appointments");
}

/**
 * Looks up a single appointment by its APX-XXX reference code and optional phone verification
 * (`GET /api/appointments/:referenceCode`).
 *
 * @param {string} referenceCode - 6-character reference code (e.g., "APX-204").
 * @param {string} [phone] - Optional 11-digit PH mobile number for ownership check.
 * @returns {Promise<Appointment>} Matching Appointment record.
 */
export function lookupAppointment(referenceCode: string, phone?: string): Promise<Appointment> {
  const encodedRef = encodeURIComponent(referenceCode.trim().toUpperCase());
  const query = phone ? `?phone=${encodeURIComponent(phone.trim())}` : "";
  return requestJson<Appointment>(`/api/appointments/${encodedRef}${query}`);
}

/**
 * Atomically creates a new appointment (`POST /api/appointments`).
 *
 * @param {CreateAppointmentRequest} payload - Validated booking creation payload.
 * @returns {Promise<Appointment>} Persisted Appointment with generated APX-XXX code.
 * @throws {ApiError} 409 ERR_SLOT_TAKEN (with `suggestedSlots`), 422, or 400.
 */
export function createAppointment(payload: CreateAppointmentRequest): Promise<Appointment> {
  return requestJson<Appointment>("/api/appointments", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

/**
 * Updates an appointment's lifecycle status (`PATCH /api/appointments/:referenceCode/status`).
 *
 * @param {string} referenceCode - Booking reference code (APX-XXX).
 * @param {BookingStatus} status - Target status ('Confirmed' | 'Completed' | 'No-Show' | 'Cancelled').
 * @param {object} [options] - Optional caller channel and phone verification fields (SRS §4.5).
 * @param {string} [options.customerPhone] - 11-digit PH mobile number (required for non-admin channels).
 * @param {StatusUpdateSource} [options.source] - Originating channel ('ADMIN_DASHBOARD' | 'WEB_PORTAL' | 'OPENCLAW_BOT').
 * @returns {Promise<Appointment>} Updated Appointment record.
 */
export function updateAppointmentStatus(
  referenceCode: string,
  status: BookingStatus,
  options?: { customerPhone?: string; source?: StatusUpdateSource }
): Promise<Appointment> {
  const encodedRef = encodeURIComponent(referenceCode.trim().toUpperCase());
  const headers: Record<string, string> = {};

  if (options?.source) {
    headers[APEXBOOK_SOURCE_HEADER] = options.source;
  }

  // Admin privileges are verified server-side via HttpOnly session cookie (never bundled in JS)
  return requestJson<Appointment>(`/api/appointments/${encodedRef}/status`, {
    method: "PATCH",
    headers: Object.keys(headers).length > 0 ? headers : undefined,
    body: JSON.stringify({
      status,
      ...(options?.customerPhone ? { customerPhone: options.customerPhone } : {}),
      ...(options?.source ? { source: options.source } : {})
    })
  });
}

/**
 * Queries whether the current browser holds a server-verified `HttpOnly` admin session
 * (`GET /api/admin/session`).
 *
 * @returns {Promise<AdminSessionStatusResponse>} Current authentication and server configuration flags.
 */
export function fetchAdminSession(): Promise<AdminSessionStatusResponse> {
  return requestJson<AdminSessionStatusResponse>("/api/admin/session");
}

/**
 * Exchanges a runtime operator-entered admin secret for a server-issued `HttpOnly`
 * admin session cookie (`POST /api/admin/session`). The secret is never stored in the browser.
 *
 * @param {string} adminKey - Operator-supplied key matching the server's `ADMIN_API_KEY`.
 * @returns {Promise<AdminSessionStatusResponse>} Confirmed authenticated session status.
 * @throws {ApiError} 401 UNAUTHORIZED when the key is invalid or unconfigured on the server.
 */
export function createAdminSession(adminKey: string): Promise<AdminSessionStatusResponse> {
  return requestJson<AdminSessionStatusResponse>("/api/admin/session", {
    method: "POST",
    body: JSON.stringify({ adminKey })
  });
}

/**
 * Revokes the active server-side admin session and clears the `HttpOnly` cookie
 * (`DELETE /api/admin/session`).
 *
 * @returns {Promise<AdminSessionStatusResponse>} Updated unauthenticated session status.
 */
export function revokeAdminSession(): Promise<AdminSessionStatusResponse> {
  return requestJson<AdminSessionStatusResponse>("/api/admin/session", {
    method: "DELETE"
  });
}

/**
 * Resets the SQLite database back to the clean default seed dataset (`POST /api/demo/reset`).
 *
 * @returns {Promise<DemoResetResponse>} Reset summary counts.
 */
export function resetDemoData(): Promise<DemoResetResponse> {
  return requestJson<DemoResetResponse>("/api/demo/reset", {
    method: "POST"
  });
}
