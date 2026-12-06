/**
 * @file index.ts
 * @description Shared TypeScript domain models, API DTOs, error contracts, and SSE event payloads
 * consumed across the ApexBook server, React web client, and OpenClaw tool adapter.
 *
 * Target Timezone: Asia/Manila (UTC+8)
 * Currency Standard: Philippine Peso (₱)
 * Phone Standard: 11-digit PH mobile (09XXXXXXXXX)
 * Reference Code Standard: APX-XXX
 */

/**
 * Canonical regular expression validating a normalized 11-digit Philippine mobile number
 * starting with `09` (`09XXXXXXXXX`) per SRS §5.2.
 */
export const PH_PHONE_REGEX = /^09\d{9}$/;

/**
 * Strips all whitespace and hyphens from a raw user-supplied Philippine mobile number
 * before validating against `PH_PHONE_REGEX` (SRS §5.2).
 *
 * Examples:
 * - `"0917-123-4567"` -> `"09171234567"`
 * - `"0917 123 4567"` -> `"09171234567"`
 * - `" 0917 - 123 4567 "` -> `"09171234567"`
 *
 * @param {string} rawPhone - User-entered phone string possibly containing spaces or hyphens.
 * @returns {string} Compact normalized phone string with spaces and hyphens removed.
 */
export function normalizePhilippinePhone(rawPhone: string): string {
  return rawPhone.replace(/[\s-]+/g, "").trim();
}

/** Fixed UTC offset for Asia/Manila (UTC+8, no Daylight Saving Time) in milliseconds. */
const MANILA_UTC_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * Snapshot of the current wall-clock calendar date and elapsed minutes in Asia/Manila (UTC+8).
 */
export interface ManilaNow {
  /** Calendar date in YYYY-MM-DD format anchored to Asia/Manila. */
  date: string;
  /** Elapsed whole minutes since 00:00 Asia/Manila (0–1439). */
  minutes: number;
}

/**
 * Converts a 24-hour "HH:mm" time string into total minutes elapsed since midnight.
 *
 * @param {string} time24 - 24-hour time string in "HH:mm" format (e.g., "09:30").
 * @returns {number} Minutes since 00:00 (e.g., 570).
 */
export function timeToMinutes(time24: string): number {
  const [hours, minutes] = time24.split(":").map(Number);
  return hours * 60 + minutes;
}

/**
 * Computes the current calendar date (`YYYY-MM-DD`) and elapsed minutes since midnight
 * anchored strictly to `Asia/Manila` (`UTC+8`), independent of the host OS or browser timezone.
 *
 * @param {Date} [referenceNow=new Date()] - Optional clock reference for deterministic testing.
 * @returns {ManilaNow} Current Manila calendar date and minutes elapsed since 00:00.
 */
export function getManilaNow(referenceNow: Date = new Date()): ManilaNow {
  // Philippines observes fixed UTC+8 year-round (no DST), so shifting UTC epoch by +8h is exact
  const manilaUtcView = new Date(referenceNow.getTime() + MANILA_UTC_OFFSET_MS);
  const year = manilaUtcView.getUTCFullYear();
  const month = String(manilaUtcView.getUTCMonth() + 1).padStart(2, "0");
  const day = String(manilaUtcView.getUTCDate()).padStart(2, "0");
  const minutes = manilaUtcView.getUTCHours() * 60 + manilaUtcView.getUTCMinutes();

  return {
    date: `${year}-${month}-${day}`,
    minutes
  };
}

/**
 * Computes an ISO calendar date string (`YYYY-MM-DD`) anchored strictly to `Asia/Manila` (`UTC+8`),
 * optionally offset by a whole number of days from Manila today without host-DST drift.
 *
 * @param {number} [offsetDays=0] - Whole days to add (e.g., -1 = Yesterday, 0 = Today, 1 = Tomorrow).
 * @param {Date} [referenceNow=new Date()] - Optional clock reference for deterministic testing.
 * @returns {string} ISO calendar date string in YYYY-MM-DD format.
 */
export function getManilaDateString(
  offsetDays: number = 0,
  referenceNow: Date = new Date()
): string {
  // Apply fixed UTC+8 offset and optional day offset using UTC getters to avoid host timezone/DST drift
  const shiftedMs =
    referenceNow.getTime() + MANILA_UTC_OFFSET_MS + offsetDays * 24 * 60 * 60 * 1000;
  const manilaUtcView = new Date(shiftedMs);
  const year = manilaUtcView.getUTCFullYear();
  const month = String(manilaUtcView.getUTCMonth() + 1).padStart(2, "0");
  const day = String(manilaUtcView.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Checks whether a `YYYY-MM-DD` calendar date is strictly earlier than today in `Asia/Manila` (`UTC+8`).
 *
 * @param {string} dateStr - Calendar date in YYYY-MM-DD format.
 * @param {Date} [referenceNow=new Date()] - Optional clock reference for deterministic testing.
 * @returns {boolean} True if `dateStr` is strictly before Manila today.
 */
export function isPastManilaDate(dateStr: string, referenceNow: Date = new Date()): boolean {
  const { date: todayManila } = getManilaNow(referenceNow);
  // Lexicographical comparison is exact for zero-padded ISO YYYY-MM-DD strings
  return dateStr < todayManila;
}

/**
 * Checks whether a 24-hour "HH:mm" start time on today's Manila calendar date has already
 * passed (or already started) relative to the current `Asia/Manila` clock (NFR-03).
 *
 * @param {string} dateStr - Target calendar date in YYYY-MM-DD format (Asia/Manila).
 * @param {string} startTime - Candidate 24-hour start time in HH:mm format.
 * @param {Date} [referenceNow=new Date()] - Optional clock reference for deterministic testing.
 * @returns {boolean} True if `dateStr` is Manila today and `startTime` is <= current Manila minute.
 */
export function isPastManilaTimeOnToday(
  dateStr: string,
  startTime: string,
  referenceNow: Date = new Date()
): boolean {
  const { date: todayManila, minutes: currentManilaMinutes } = getManilaNow(referenceNow);

  // Only today's date requires intra-day comparison; future dates are never past
  if (dateStr !== todayManila) {
    return false;
  }

  // Treat slots at or before the current Manila minute as elapsed so already-started slots cannot be booked
  return timeToMinutes(startTime) <= currentManilaMinutes;
}

/**
 * Evaluates whether a `(dateStr, startTime)` slot has already passed in `Asia/Manila` (`UTC+8`).
 * Returns true for any past calendar date OR any elapsed start time on today's Manila date.
 *
 * @param {string} dateStr - Calendar date in YYYY-MM-DD format (Asia/Manila).
 * @param {string} startTime - Candidate 24-hour start time in HH:mm format.
 * @param {Date} [referenceNow=new Date()] - Optional clock reference for deterministic testing.
 * @returns {boolean} True if the slot is in the past and cannot be booked.
 */
export function isPastManilaSlot(
  dateStr: string,
  startTime: string,
  referenceNow: Date = new Date()
): boolean {
  return (
    isPastManilaDate(dateStr, referenceNow) ||
    isPastManilaTimeOnToday(dateStr, startTime, referenceNow)
  );
}

/** Allowed business categories for services in the SME catalog. */
export type ServiceCategory = "Consultation" | "Full Package" | "Express";

/**
 * Represents a bookable service offered by the SME.
 */
export interface ServiceItem {
  /** Unique primary key slug (e.g., "srv-01"). */
  id: string;
  /** Customer-facing display title (e.g., "Standard Consultation"). */
  name: string;
  /** Service classification used for catalog badges and grouping. */
  category: ServiceCategory;
  /** Duration in minutes; must be a multiple of 30 (30, 60, or 90). */
  durationMinutes: number;
  /** On-site payable rate in Philippine Pesos (₱). */
  pricePhp: number;
  /** Concise single-sentence service description shown in catalog cards. */
  description: string;
}

/**
 * Represents a staff specialist and their qualified service mappings.
 */
export interface Specialist {
  /** Unique primary key slug (e.g., "stf-01"). */
  id: string;
  /** Full display name (e.g., "Dr. Camille Reyes"). */
  name: string;
  /** Staff role title (e.g., "Lead Specialist"). */
  role: string;
  /** Two-letter uppercase monogram rendered in UI avatars (e.g., "CR"). */
  avatarInitials: string;
  /** Array of ServiceItem IDs that this specialist is qualified to perform. */
  serviceIds: string[];
}

/** Lifecycle status of an appointment record. */
export type BookingStatus = "Confirmed" | "Completed" | "No-Show" | "Cancelled";

/** Channel attribution indicating whether a booking came from the Web Portal or OpenClaw AI Bot. */
export type BookingSource = "WEB_PORTAL" | "OPENCLAW_BOT";

/** Canonical HTTP header carrying the originating caller channel for status mutations (SRS §4.5). */
export const APEXBOOK_SOURCE_HEADER = "x-apexbook-source";

/**
 * Canonical HTTP header carrying the server-verified admin API key required for
 * privileged `ADMIN_DASHBOARD` status transitions (SRS §4.5).
 */
export const APEXBOOK_ADMIN_KEY_HEADER = "x-apexbook-admin-key";

/** Allowed caller channels for appointment status transitions (`PATCH /api/appointments/:ref/status`). */
export const STATUS_UPDATE_SOURCES = ["ADMIN_DASHBOARD", "WEB_PORTAL", "OPENCLAW_BOT"] as const;

/** Caller channel union for appointment status transitions; non-admin channels are restricted to verified cancellations. */
export type StatusUpdateSource = (typeof STATUS_UPDATE_SOURCES)[number];

/**
 * Represents a persisted customer appointment in the unified schedule store.
 */
export interface Appointment {
  /** Internal UUIDv4 primary key. */
  id: string;
  /** Public 6-character booking code formatted as APX-XXX (e.g., "APX-84B"). */
  referenceCode: string;
  /** Foreign key referencing ServiceItem.id. */
  serviceId: string;
  /** Foreign key referencing Specialist.id. */
  specialistId: string;
  /** Appointment calendar date in YYYY-MM-DD format (Asia/Manila). */
  date: string;
  /** 24-hour start time in HH:mm format (e.g., "09:30"). */
  startTime: string;
  /** Derived 24-hour end time (startTime + service durationMinutes). */
  endTime: string;
  /** Customer full name. */
  customerName: string;
  /** Validated 11-digit Philippine mobile number (09XXXXXXXXX). */
  customerPhone: string;
  /** Optional customer notes or special requests (max 200 characters). */
  notes?: string;
  /** Current lifecycle status; only Confirmed and Completed block slots and count toward revenue. */
  status: BookingStatus;
  /** Originating booking channel for owner attribution badges. */
  source: BookingSource;
  /** ISO-8601 UTC creation timestamp. */
  createdAt: string;
}

/**
 * Represents a single dynamically computed 30-minute candidate booking slot.
 */
export interface TimeSlot {
  /** Candidate slot start time in 24-hour HH:mm format. */
  startTime: string;
  /** Candidate slot end time in 24-hour HH:mm format (startTime + durationMinutes). */
  endTime: string;
  /** True when at least one eligible specialist has no overlapping active appointment. */
  available: boolean;
  /** IDs of eligible specialists free during [startTime, endTime). */
  availableSpecialistIds: string[];
}

/**
 * Response payload for GET /api/availability.
 */
export interface AvailabilityResponse {
  /** Queried calendar date in YYYY-MM-DD format (Asia/Manila). */
  date: string;
  /** Queried ServiceItem.id. */
  serviceId: string;
  /** Service duration in minutes used to compute closing boundaries and overlaps. */
  durationMinutes: number;
  /** Ordered list of 30-minute candidate slots within operating hours (09:00–18:00). */
  slots: TimeSlot[];
}

/**
 * Response payload for GET /api/catalog.
 */
export interface CatalogResponse {
  /** All active services sorted by price ascending. */
  services: ServiceItem[];
  /** All staff specialists with their qualified service IDs. */
  specialists: Specialist[];
}

/**
 * Request body for POST /api/appointments.
 */
export interface CreateAppointmentRequest {
  /** Target ServiceItem.id. */
  serviceId: string;
  /** Specific Specialist.id or "ANY" for load-balanced specialist assignment. */
  specialistId: string;
  /** Booking date in YYYY-MM-DD format (Asia/Manila). */
  date: string;
  /** Desired 24-hour start time in HH:mm format aligned to 30-minute increments. */
  startTime: string;
  /** Customer full name (minimum 2 characters). */
  customerName: string;
  /** 11-digit Philippine mobile number matching /^09\d{9}$/. */
  customerPhone: string;
  /** Optional booking remarks (max 200 characters). */
  notes?: string;
  /** Channel creating this appointment ("WEB_PORTAL" or "OPENCLAW_BOT"). */
  source: BookingSource;
}

/**
 * Canonical machine-readable API error codes returned by ApexBook Core API.
 */
export type ApiErrorCode =
  | "ERR_SLOT_TAKEN"
  | "ERR_SPECIALIST_INELIGIBLE"
  | "ERR_EXCEEDS_OPERATING_HOURS"
  | "ERR_PAST_DATE"
  | "ERR_PAST_TIME"
  | "ERR_INVALID_SLOT_INTERVAL"
  | "VALIDATION_FAILED"
  | "INVALID_DATE"
  | "MISSING_SERVICE_ID"
  | "SERVICE_NOT_FOUND"
  | "INVALID_STATUS"
  | "NOT_FOUND"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "RATE_LIMITED"
  | "RESET_FAILED"
  | "INTERNAL_ERROR";

/**
 * Standard structured error payload returned by ApexBook Core API endpoints.
 */
export interface ApiErrorResponse {
  /** Machine-readable error code for deterministic client and bot handling. */
  error: ApiErrorCode | string;
  /** Human-readable error message safe to display in UI or conversational replies. */
  message: string;
  /** Optional list of up to 3 alternative start times returned on 409 ERR_SLOT_TAKEN. */
  suggestedSlots?: string[];
  /** Optional Zod validation details returned on 422 VALIDATION_FAILED. */
  details?: unknown;
}

/**
 * Specialized 409 Conflict error payload returned when a requested slot is already taken.
 */
export interface ConflictErrorResponse extends ApiErrorResponse {
  /** Always "ERR_SLOT_TAKEN" for slot collision conflicts. */
  error: "ERR_SLOT_TAKEN";
  /** Up to 3 nearest available alternative start times on the same date. */
  suggestedSlots: string[];
}

/**
 * Request body for PATCH /api/appointments/:referenceCode/status.
 */
export interface UpdateStatusRequest {
  /** Target lifecycle status to apply. */
  status: BookingStatus;
  /** Customer mobile number; mandatory for non-admin (WEB_PORTAL / OPENCLAW_BOT / unauthenticated) cancellations. */
  customerPhone?: string;
  /**
   * Originating caller channel metadata; `ADMIN_DASHBOARD` requires a verified server-side
   * admin session (`HttpOnly` cookie via `/api/admin/session`) or `X-ApexBook-Admin-Key` header (SRS §4.5).
   */
  source?: StatusUpdateSource;
}

/**
 * Response payload for GET/POST/DELETE /api/admin/session.
 */
export interface AdminSessionStatusResponse {
  /** True when the caller currently holds a server-verified admin session or valid admin key. */
  authenticated: boolean;
  /** True when `ADMIN_API_KEY` is explicitly provisioned on the server. */
  configured: boolean;
}

/**
 * Response payload for POST /api/demo/reset.
 */
export interface DemoResetResponse {
  /** Confirmation message. */
  message: string;
  /** Number of seeded services (4). */
  servicesCount: number;
  /** Number of seeded specialists (3). */
  specialistsCount: number;
  /** Number of seeded sample appointments (7). */
  appointmentsCount: number;
}

/** Supported Server-Sent Event (SSE) event names emitted on GET /api/events. */
export type SSEEventType = "BOOKING_CREATED" | "BOOKING_UPDATED" | "DEMO_RESET";

/**
 * Maps each SSEEventType to its strictly typed JSON payload.
 */
export interface SSEEventPayloadMap {
  /** Full newly created Appointment object. */
  BOOKING_CREATED: Appointment;
  /** Reference code and updated status following a PATCH transition. */
  BOOKING_UPDATED: {
    /** Public booking reference code (APX-XXX). */
    referenceCode: string;
    /** Newly applied lifecycle status. */
    status: BookingStatus;
  };
  /** Summary emitted after POST /api/demo/reset restores seed state. */
  DEMO_RESET: {
    /** ISO-8601 UTC timestamp of reset execution. */
    timestamp: string;
    /** Number of seeded services. */
    servicesCount: number;
    /** Number of seeded specialists. */
    specialistsCount: number;
    /** Number of seeded appointments. */
    appointmentsCount: number;
  };
}
