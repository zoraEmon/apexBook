/**
 * @file appointments.ts
 * @description Express router for appointment CRUD & status transitions (`/api/appointments`).
 * Validates payloads with Zod, delegates atomic creation and status updates to BookingService,
 * and supports phone-verified lookup/cancellation for OpenClaw and customer self-service.
 *
 * Architecture Role: Service Tier — HTTP Route Handler.
 * Target Timezone: Asia/Manila (UTC+8)
 * Phone Format: 09XXXXXXXXX (11-digit PH mobile)
 */

import { timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { getAdminApiKey } from "../config.js";
import { getDatabase } from "../db/database.js";
import {
  BookingService,
  BookingServiceError,
  DBAppointmentRecord,
  mapAppointmentRow
} from "../services/bookingService.js";
import {
  APEXBOOK_ADMIN_KEY_HEADER,
  APEXBOOK_SOURCE_HEADER,
  Appointment,
  BookingStatus,
  normalizePhilippinePhone,
  PH_PHONE_REGEX,
  STATUS_UPDATE_SOURCES,
  StatusUpdateSource
} from "@apexbook/shared";

/** Express router mounted at `/api/appointments`. */
export const appointmentsRouter = Router();

/**
 * Verifies the `X-ApexBook-Admin-Key` request header against the server's configured
 * `ADMIN_API_KEY` using constant-time byte comparison (`crypto.timingSafeEqual`).
 *
 * Fails closed whenever:
 * - No admin API key is configured on the server (e.g., production without `ADMIN_API_KEY`).
 * - The header is missing, empty, or duplicated (array in Express).
 * - Byte lengths differ or the secret does not match.
 *
 * @param {string | string[] | undefined} rawAdminKeyHeader - Raw header value from Express `req.headers`.
 * @returns {boolean} True if and only if the request presents a valid server-configured admin key.
 */
function isVerifiedAdminRequest(rawAdminKeyHeader: string | string[] | undefined): boolean {
  const expectedKey = getAdminApiKey();
  if (!expectedKey || typeof rawAdminKeyHeader !== "string") {
    return false;
  }

  const providedBuffer = Buffer.from(rawAdminKeyHeader.trim(), "utf8");
  const expectedBuffer = Buffer.from(expectedKey, "utf8");

  if (providedBuffer.length !== expectedBuffer.length) {
    return false;
  }

  return timingSafeEqual(providedBuffer, expectedBuffer);
}

/**
 * Reusable Zod schema normalizing spaces/hyphens from a Philippine mobile number before
 * validating the canonical 11-digit `09XXXXXXXXX` format (SRS §5.2).
 */
const normalizedPhPhoneSchema = z
  .string()
  .transform(normalizePhilippinePhone)
  .refine(
    (val) => PH_PHONE_REGEX.test(val),
    "Phone must be a valid 11-digit Philippine mobile (09XXXXXXXXX)"
  );

/**
 * Zod validation schema for POST /api/appointments request bodies.
 * Strips spaces/hyphens from `customerPhone` before validating the 11-digit PH format.
 */
const createAppointmentSchema = z.object({
  serviceId: z.string().min(1, "serviceId is required"),
  specialistId: z.string().min(1, "specialistId is required"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD"),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, "StartTime must be HH:mm"),
  customerName: z.string().trim().min(2, "Customer name must be at least 2 characters"),
  customerPhone: normalizedPhPhoneSchema,
  notes: z.string().max(200, "Notes cannot exceed 200 characters").optional(),
  source: z.enum(["WEB_PORTAL", "OPENCLAW_BOT"])
});

/**
 * Zod validation schema for PATCH /api/appointments/:referenceCode/status request bodies.
 * Normalizes and validates `customerPhone` and optional `source` channel (SRS §4.5).
 * Uses `.strict()` so removed/unknown fields (such as legacy `isBotRequest`) are rejected
 * with 422 VALIDATION_FAILED rather than silently stripped and upgraded to admin privileges.
 */
const updateStatusSchema = z
  .object({
    status: z.enum(["Confirmed", "Completed", "No-Show", "Cancelled"]),
    customerPhone: normalizedPhPhoneSchema.optional(),
    source: z.enum(STATUS_UPDATE_SOURCES).optional()
  })
  .strict();

/**
 * GET /api/appointments
 * Returns all persisted appointments ordered by date and start_time ascending for schedule displays.
 */
appointmentsRouter.get("/", (_req, res) => {
  try {
    const db = getDatabase();
    const rows = db
      .prepare("SELECT * FROM appointments ORDER BY date ASC, start_time ASC")
      .all() as DBAppointmentRecord[];

    const appointments: Appointment[] = rows.map(mapAppointmentRow);
    return res.json(appointments);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown internal error";
    return res.status(500).json({ error: "INTERNAL_ERROR", message });
  }
});

/**
 * POST /api/appointments
 * Validates request payload and atomically creates a new appointment with an APX-XXX code.
 */
appointmentsRouter.post("/", async (req, res) => {
  try {
    const parseResult = createAppointmentSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(422).json({
        error: "VALIDATION_FAILED",
        message: "Invalid booking request payload.",
        details: parseResult.error.format()
      });
    }

    const created = await BookingService.createBooking(parseResult.data);
    return res.status(201).json(created);
  } catch (err: unknown) {
    if (err instanceof BookingServiceError) {
      return res.status(err.statusCode).json({
        error: err.error,
        message: err.message,
        ...(err.suggestedSlots ? { suggestedSlots: err.suggestedSlots } : {})
      });
    }
    const message = err instanceof Error ? err.message : "Unknown internal error";
    return res.status(500).json({ error: "INTERNAL_ERROR", message });
  }
});

/**
 * GET /api/appointments/:referenceCode
 * Retrieves a single appointment by its APX-XXX reference code (case-insensitive).
 * When `?phone=09XXXXXXXXX` is supplied (required by OpenClaw), verifies phone ownership.
 */
appointmentsRouter.get("/:referenceCode", (req, res) => {
  try {
    const normalizedRef = req.params.referenceCode.trim().toUpperCase();
    const rawPhoneQuery = req.query.phone;
    let phoneParam: string | undefined;

    if (rawPhoneQuery !== undefined) {
      // Reject duplicate or non-string `?phone=` query params to prevent HTTP parameter pollution bypass
      if (typeof rawPhoneQuery !== "string") {
        return res.status(422).json({
          error: "VALIDATION_FAILED",
          message: "Phone must be a single valid 11-digit Philippine mobile (09XXXXXXXXX)."
        });
      }

      phoneParam = normalizePhilippinePhone(rawPhoneQuery);
      // Validate normalized PH mobile format when `?phone=` is provided (SRS §5.2)
      if (!PH_PHONE_REGEX.test(phoneParam)) {
        return res.status(422).json({
          error: "VALIDATION_FAILED",
          message: "Phone must be a valid 11-digit Philippine mobile (09XXXXXXXXX)."
        });
      }
    }

    const db = getDatabase();
    const row = db
      .prepare("SELECT * FROM appointments WHERE reference_code = ?")
      .get(normalizedRef) as DBAppointmentRecord | undefined;

    if (!row) {
      return res.status(404).json({
        error: "NOT_FOUND",
        message: `Appointment ${normalizedRef} not found.`
      });
    }

    // Verify customer mobile ownership when phone query parameter is provided
    if (phoneParam !== undefined && row.customer_phone !== phoneParam) {
      return res.status(403).json({
        error: "FORBIDDEN",
        message: "Phone number verification failed."
      });
    }

    return res.json(mapAppointmentRow(row));
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown internal error";
    return res.status(500).json({ error: "INTERNAL_ERROR", message });
  }
});

/**
 * PATCH /api/appointments/:referenceCode/status
 * Transitions an appointment's lifecycle status and emits a real-time BOOKING_UPDATED SSE event.
 * Derives caller permissions from the `X-ApexBook-Source` header and/or `source` body field (SRS §4.5).
 */
appointmentsRouter.patch("/:referenceCode/status", async (req, res) => {
  try {
    const normalizedRef = req.params.referenceCode.trim().toUpperCase();

    // 1. Parse and validate optional X-ApexBook-Source header (reject duplicate/unknown header values)
    const rawSourceHeader = req.headers[APEXBOOK_SOURCE_HEADER];
    let headerSource: StatusUpdateSource | undefined;

    if (rawSourceHeader !== undefined) {
      if (typeof rawSourceHeader !== "string") {
        return res.status(422).json({
          error: "VALIDATION_FAILED",
          message: `Header ${APEXBOOK_SOURCE_HEADER} must be a single valid source value.`
        });
      }

      const normalizedHeader = rawSourceHeader.trim().toUpperCase();
      if (!(STATUS_UPDATE_SOURCES as readonly string[]).includes(normalizedHeader)) {
        return res.status(422).json({
          error: "VALIDATION_FAILED",
          message: `Invalid ${APEXBOOK_SOURCE_HEADER} header. Must be ADMIN_DASHBOARD, WEB_PORTAL, or OPENCLAW_BOT.`
        });
      }
      headerSource = normalizedHeader as StatusUpdateSource;
    }

    // 2. Validate request body (status, optional normalized customerPhone, optional source)
    const parseResult = updateStatusSchema.safeParse(req.body);

    if (!parseResult.success) {
      // Check phone validation errors first so malformed customerPhone always returns 422 VALIDATION_FAILED
      const hasPhoneError = parseResult.error.issues.some(
        (issue) => issue.path[0] === "customerPhone"
      );
      if (hasPhoneError) {
        return res.status(422).json({
          error: "VALIDATION_FAILED",
          message: "Phone must be a valid 11-digit Philippine mobile (09XXXXXXXXX).",
          details: parseResult.error.format()
        });
      }

      const hasSourceError = parseResult.error.issues.some((issue) => issue.path[0] === "source");
      if (hasSourceError) {
        return res.status(422).json({
          error: "VALIDATION_FAILED",
          message: "Invalid source value. Must be ADMIN_DASHBOARD, WEB_PORTAL, or OPENCLAW_BOT.",
          details: parseResult.error.format()
        });
      }

      const hasUnrecognizedKeys = parseResult.error.issues.some(
        (issue) => issue.code === "unrecognized_keys"
      );
      if (hasUnrecognizedKeys) {
        return res.status(422).json({
          error: "VALIDATION_FAILED",
          message:
            "Unknown or deprecated fields in status update payload (use source / X-ApexBook-Source instead of isBotRequest).",
          details: parseResult.error.format()
        });
      }

      const hasStatusError = parseResult.error.issues.some((issue) => issue.path[0] === "status");
      if (hasStatusError) {
        return res.status(400).json({
          error: "INVALID_STATUS",
          message:
            "Invalid status value provided. Must be Confirmed, Completed, No-Show, or Cancelled."
        });
      }

      return res.status(422).json({
        error: "VALIDATION_FAILED",
        message: "Invalid status update payload.",
        details: parseResult.error.format()
      });
    }

    const { status, customerPhone, source: bodySource } = parseResult.data;

    // 3. Reject conflicting header vs body source to prevent channel spoofing
    if (headerSource !== undefined && bodySource !== undefined && headerSource !== bodySource) {
      return res.status(403).json({
        error: "FORBIDDEN",
        message: "Conflicting request source between header and body."
      });
    }

    // 4. Verify server-side admin credentials; unauthenticated callers can never escalate
    //    to ADMIN_DASHBOARD by supplying `source: "ADMIN_DASHBOARD"` or omitting `source` (SRS §4.5).
    const rawAdminKeyHeader = req.headers[APEXBOOK_ADMIN_KEY_HEADER];
    const isAdminAuthenticated = isVerifiedAdminRequest(rawAdminKeyHeader);

    // Reject requests that supply an invalid/duplicated admin key header rather than silently downgrading
    if (rawAdminKeyHeader !== undefined && !isAdminAuthenticated) {
      return res.status(401).json({
        error: "UNAUTHORIZED",
        message: "Invalid admin credentials."
      });
    }

    const claimedSource: StatusUpdateSource | undefined = headerSource ?? bodySource;

    // Explicitly claiming ADMIN_DASHBOARD without valid server-side admin credentials is rejected
    if (claimedSource === "ADMIN_DASHBOARD" && !isAdminAuthenticated) {
      return res.status(401).json({
        error: "UNAUTHORIZED",
        message: "Admin credentials are required for ADMIN_DASHBOARD status transitions."
      });
    }

    // Fail closed when `source` is omitted: only server-verified admin requests resolve to
    // ADMIN_DASHBOARD; unauthenticated callers default to restricted WEB_PORTAL self-service.
    const effectiveSource: StatusUpdateSource =
      claimedSource ?? (isAdminAuthenticated ? "ADMIN_DASHBOARD" : "WEB_PORTAL");

    const updated = await BookingService.updateStatus(
      normalizedRef,
      status as BookingStatus,
      customerPhone,
      effectiveSource
    );

    return res.json(updated);
  } catch (err: unknown) {
    if (err instanceof BookingServiceError) {
      return res.status(err.statusCode).json({
        error: err.error,
        message: err.message
      });
    }
    const message = err instanceof Error ? err.message : "Unknown internal error";
    return res.status(500).json({ error: "INTERNAL_ERROR", message });
  }
});
