/**
 * @file bookingService.ts
 * @description Core transactional booking service for ApexBook.
 * Serializes concurrent multi-channel writes (Web Portal + OpenClaw Bot) using an async mutex
 * paired with SQLite `BEGIN IMMEDIATE` transactions, enforces all domain validation rules
 * (FR-01, FR-02, FR-03, NFR-03), and broadcasts real-time SSE updates upon commit.
 *
 * Architecture Role: Service Tier — Atomic Concurrency & State Mutation Manager.
 * Target Timezone: Asia/Manila (UTC+8)
 * Currency Standard: Philippine Peso (₱)
 * Reference Code Format: APX-XXX
 */

import { Mutex } from "async-mutex";
import { v4 as uuidv4 } from "uuid";
import { getDatabase } from "../db/database.js";
import { eventBus } from "./eventBus.js";
import {
  getAvailableSlots,
  intervalsOverlap,
  isPastManilaDate,
  isPastManilaTimeOnToday,
  isSpecialistEligibleForService,
  minutesToTime,
  selectBestSpecialist,
  timeToMinutes
} from "./slotEngine.js";
import {
  ApiErrorCode,
  Appointment,
  BookingSource,
  BookingStatus,
  CreateAppointmentRequest,
  normalizePhilippinePhone,
  StatusUpdateSource
} from "@apexbook/shared";
import { CONFIG } from "../config.js";

/**
 * Raw SQLite row shape for records in the `services` table.
 */
interface DBServiceRow {
  /** Service slug ID. */
  id: string;
  /** Duration in minutes (30, 60, or 90). */
  duration_minutes: number;
}

/**
 * Raw SQLite row shape for records in the `appointments` table.
 */
export interface DBAppointmentRecord {
  /** Internal UUIDv4 primary key. */
  id: string;
  /** Public APX-XXX reference code. */
  reference_code: string;
  /** Foreign key referencing services.id. */
  service_id: string;
  /** Foreign key referencing specialists.id. */
  specialist_id: string;
  /** Calendar date YYYY-MM-DD (Asia/Manila). */
  date: string;
  /** 24-hour start time (HH:mm). */
  start_time: string;
  /** 24-hour end time (HH:mm). */
  end_time: string;
  /** Customer full name. */
  customer_name: string;
  /** 11-digit PH mobile number (09XXXXXXXXX). */
  customer_phone: string;
  /** Optional customer notes (nullable in SQLite). */
  notes: string | null;
  /** Lifecycle status. */
  status: BookingStatus;
  /** Booking origin channel. */
  source: BookingSource;
  /** ISO-8601 UTC timestamp. */
  created_at: string;
}

/**
 * Structured domain error thrown by BookingService and serialized cleanly by Express routes.
 */
export class BookingServiceError extends Error {
  /** HTTP status code to return to the caller (e.g., 400, 403, 404, 409, 422). */
  public readonly statusCode: number;
  /** Machine-readable API error code. */
  public readonly error: ApiErrorCode;
  /** Optional alternative start times provided on 409 ERR_SLOT_TAKEN conflicts. */
  public readonly suggestedSlots?: string[];

  /**
   * Creates a typed BookingServiceError.
   *
   * @param {number} statusCode - HTTP status code.
   * @param {ApiErrorCode} error - Canonical error code.
   * @param {string} message - Human-readable error message.
   * @param {string[]} [suggestedSlots] - Up to 3 nearest open slot start times for conflict recovery.
   */
  constructor(
    statusCode: number,
    error: ApiErrorCode,
    message: string,
    suggestedSlots?: string[]
  ) {
    super(message);
    this.name = "BookingServiceError";
    this.statusCode = statusCode;
    this.error = error;
    this.suggestedSlots = suggestedSlots;
  }
}

/** Exclusive in-process mutex ensuring serialized write execution across concurrent requests. */
const bookingMutex = new Mutex();

/**
 * Maps a raw SQLite `appointments` row into the shared camelCase `Appointment` domain model.
 *
 * @param {DBAppointmentRecord} row - Raw SQLite row.
 * @returns {Appointment} Strongly typed Appointment object.
 */
export function mapAppointmentRow(row: DBAppointmentRecord): Appointment {
  return {
    id: row.id,
    referenceCode: row.reference_code,
    serviceId: row.service_id,
    specialistId: row.specialist_id,
    date: row.date,
    startTime: row.start_time,
    endTime: row.end_time,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    notes: row.notes || undefined,
    status: row.status,
    source: row.source,
    createdAt: row.created_at
  };
}

/**
 * Generates a unique-candidate 6-character booking reference code formatted as `APX-XXX`.
 * Excludes visually ambiguous characters (0, O, 1, I) per ARCHITECTURE.md Section 3.3.
 *
 * @returns {string} Candidate booking reference code (e.g., "APX-84B").
 */
function generateReferenceCode(): string {
  const chars = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  let suffix = "";
  for (let i = 0; i < 3; i++) {
    suffix += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `APX-${suffix}`;
}

/**
 * Service encapsulating atomic appointment creation and lifecycle status transitions.
 */
export class BookingService {
  /**
   * Atomically validates, locks, and persists a new customer appointment.
   *
   * Acquires the exclusive booking mutex and executes validation + insertion inside a
   * SQLite `BEGIN IMMEDIATE` transaction so concurrent Web and OpenClaw requests can never
   * double-book an overlapping specialist interval.
   *
   * @param {CreateAppointmentRequest} payload - Validated booking creation request.
   * @returns {Promise<Appointment>} Persisted Appointment with generated `APX-XXX` reference code.
   * @throws {BookingServiceError} 400 (past date/time, operating hours, or slot interval),
   *   404 (service not found), 409 (slot taken with nearest `suggestedSlots`), or 422 (specialist ineligible).
   */
  static async createBooking(payload: CreateAppointmentRequest): Promise<Appointment> {
    return await bookingMutex.runExclusive(async () => {
      const db = getDatabase();

      // 1. Validate that the requested service exists in the catalog
      const serviceRow = db
        .prepare("SELECT id, duration_minutes FROM services WHERE id = ?")
        .get(payload.serviceId) as DBServiceRow | undefined;

      if (!serviceRow) {
        throw new BookingServiceError(
          404,
          "SERVICE_NOT_FOUND",
          `Service ${payload.serviceId} not found.`
        );
      }
      const durationMinutes = serviceRow.duration_minutes;

      // 2. Enforce specialist qualification when a specific specialist is requested (FR-03)
      if (
        payload.specialistId !== "ANY" &&
        !isSpecialistEligibleForService(payload.serviceId, payload.specialistId)
      ) {
        throw new BookingServiceError(
          422,
          "ERR_SPECIALIST_INELIGIBLE",
          `Specialist ${payload.specialistId} is not qualified to perform service ${payload.serviceId}.`
        );
      }

      // 3. Validate 30-minute interval alignment and operating hours closing boundary (FR-01, TC-03)
      const startMinutes = timeToMinutes(payload.startTime);
      const endMinutes = startMinutes + durationMinutes;
      const { START_MINUTES, END_MINUTES, SLOT_INTERVAL } = CONFIG.BUSINESS_HOURS;

      if (startMinutes % SLOT_INTERVAL !== 0) {
        throw new BookingServiceError(
          400,
          "ERR_INVALID_SLOT_INTERVAL",
          "Start time must be aligned to 30-minute increments (e.g., 09:00, 09:30)."
        );
      }

      if (startMinutes < START_MINUTES || endMinutes > END_MINUTES) {
        throw new BookingServiceError(
          400,
          "ERR_EXCEEDS_OPERATING_HOURS",
          "Requested time exceeds business operating hours (09:00 - 18:00 Asia/Manila)."
        );
      }

      // 4. Execute temporal checks, availability re-check, and INSERT atomically inside SQLite BEGIN IMMEDIATE
      const executeAtomicInsert = db.transaction((): Appointment => {
        // Capture Asia/Manila clock at the write-lock boundary so NFR-03 never evaluates a stale minute
        const now = new Date();

        // Reject past calendar dates and elapsed start times on today's Manila date symmetrically with HTTP 400
        if (isPastManilaDate(payload.date, now)) {
          throw new BookingServiceError(
            400,
            "ERR_PAST_DATE",
            `Cannot book an appointment on a past date (${payload.date}). Please select today or a future date.`
          );
        }

        if (isPastManilaTimeOnToday(payload.date, payload.startTime, now)) {
          throw new BookingServiceError(
            400,
            "ERR_PAST_TIME",
            `Cannot book a past time slot (${payload.startTime}) on today's date (${payload.date} Asia/Manila). Please select a future time slot or another date.`
          );
        }

        const slots = getAvailableSlots(
          payload.date,
          payload.serviceId,
          durationMinutes,
          payload.specialistId,
          now
        );
        const targetSlot = slots.find((s) => s.startTime === payload.startTime);

        if (!targetSlot || !targetSlot.available || targetSlot.availableSpecialistIds.length === 0) {
          // Compute up to 3 nearest available start times sorted by proximity to requested time
          const suggestedSlots = slots
            .filter((s) => s.available)
            .sort(
              (a, b) =>
                Math.abs(timeToMinutes(a.startTime) - startMinutes) -
                Math.abs(timeToMinutes(b.startTime) - startMinutes)
            )
            .map((s) => s.startTime)
            .slice(0, 3);

          throw new BookingServiceError(
            409,
            "ERR_SLOT_TAKEN",
            "The requested time slot is no longer available.",
            suggestedSlots
          );
        }

        // Resolve "ANY" using daily load-balancing (lowest active booking count)
        const assignedSpecialistId =
          payload.specialistId === "ANY"
            ? selectBestSpecialist(payload.date, targetSlot.availableSpecialistIds)
            : payload.specialistId;

        // Generate a collision-free APX-XXX reference code
        let referenceCode = generateReferenceCode();
        const existingRefCheck = db.prepare(
          "SELECT reference_code FROM appointments WHERE reference_code = ?"
        );
        while (existingRefCheck.get(referenceCode)) {
          referenceCode = generateReferenceCode();
        }

        const appointment: Appointment = {
          id: uuidv4(),
          referenceCode,
          serviceId: payload.serviceId,
          specialistId: assignedSpecialistId,
          date: payload.date,
          startTime: payload.startTime,
          endTime: minutesToTime(endMinutes),
          customerName: payload.customerName.trim(),
          customerPhone: normalizePhilippinePhone(payload.customerPhone),
          notes: payload.notes?.trim() || undefined,
          status: "Confirmed",
          source: payload.source,
          createdAt: new Date().toISOString()
        };

        // Persist the new appointment row
        db.prepare(
          `
          INSERT INTO appointments (
            id, reference_code, service_id, specialist_id, date, start_time, end_time,
            customer_name, customer_phone, notes, status, source, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
        ).run(
          appointment.id,
          appointment.referenceCode,
          appointment.serviceId,
          appointment.specialistId,
          appointment.date,
          appointment.startTime,
          appointment.endTime,
          appointment.customerName,
          appointment.customerPhone,
          appointment.notes ?? null,
          appointment.status,
          appointment.source,
          appointment.createdAt
        );

        return appointment;
      });

      // Commit with BEGIN IMMEDIATE write lock to guarantee DB-level atomicity
      const createdAppointment = executeAtomicInsert.immediate();

      // 6. Broadcast real-time SSE event to all connected Web Portal clients
      eventBus.broadcast("BOOKING_CREATED", createdAppointment);

      return createdAppointment;
    });
  }

  /**
   * Atomically updates an appointment's lifecycle status and broadcasts `BOOKING_UPDATED`.
   *
   * Server-verified Admin Dashboard requests (`source = "ADMIN_DASHBOARD"`) may transition freely
   * across all statuses. Requests originating from non-admin or unauthenticated channels
   * (`"OPENCLAW_BOT"` or `"WEB_PORTAL"` self-service — the fail-closed default) are restricted
   * strictly to `Cancelled` and must match the stored `customerPhone` (SRS §4.5).
   *
   * @param {string} referenceCode - Public booking reference code (case-insensitive, e.g., "APX-204").
   * @param {BookingStatus} newStatus - Target status ('Confirmed' | 'Completed' | 'No-Show' | 'Cancelled').
   * @param {string} [customerPhone] - 11-digit PH mobile number required for non-admin channels.
   * @param {StatusUpdateSource} [source="WEB_PORTAL"] - Verified caller channel (defaults fail-closed to non-admin).
   * @returns {Promise<Appointment>} Updated Appointment record.
   * @throws {BookingServiceError} 404 if booking not found, 403 if channel permission/phone verification fails,
   *   or 409 if reactivating an inactive booking collides with an occupied slot.
   */
  static async updateStatus(
    referenceCode: string,
    newStatus: BookingStatus,
    customerPhone?: string,
    source: StatusUpdateSource = "WEB_PORTAL"
  ): Promise<Appointment> {
    // Derive channel permissions before acquiring the DB lock or probing reference existence (SRS §4.5).
    // Unconditionally forbidden non-admin transitions (non-Cancelled or missing phone) return 403
    // immediately so callers cannot use 404 vs 403 as a booking reference-code existence oracle.
    const isRestrictedChannel = source !== "ADMIN_DASHBOARD";
    const sanitizedPhone = customerPhone ? normalizePhilippinePhone(customerPhone) : "";
    if (isRestrictedChannel) {
      if (newStatus !== "Cancelled") {
        throw new BookingServiceError(
          403,
          "FORBIDDEN",
          `${source} requests may only perform cancellation transitions.`
        );
      }
      if (!sanitizedPhone) {
        throw new BookingServiceError(
          403,
          "FORBIDDEN",
          "Customer phone verification failed."
        );
      }
    }

    return await bookingMutex.runExclusive(async () => {
      const db = getDatabase();
      const normalizedRef = referenceCode.trim().toUpperCase();

      const executeAtomicUpdate = db.transaction((): Appointment => {
        const row = db
          .prepare("SELECT * FROM appointments WHERE reference_code = ?")
          .get(normalizedRef) as DBAppointmentRecord | undefined;

        if (!row) {
          throw new BookingServiceError(
            404,
            "NOT_FOUND",
            `Appointment ${normalizedRef} not found.`
          );
        }

        // Enforce phone ownership match against the persisted appointment record for non-admin channels
        if (isRestrictedChannel && row.customer_phone !== sanitizedPhone) {
          throw new BookingServiceError(
            403,
            "FORBIDDEN",
            "Customer phone verification failed."
          );
        }

        // Prevent double-booking when reactivating an inactive appointment (Cancelled/No-Show -> Confirmed/Completed)
        const wasInactive = row.status === "Cancelled" || row.status === "No-Show";
        const willBeActive = newStatus === "Confirmed" || newStatus === "Completed";
        if (wasInactive && willBeActive) {
          // Query all other active appointments for the same specialist and Manila date
          const activeConflicts = db
            .prepare(
              `
              SELECT id, start_time, end_time
              FROM appointments
              WHERE specialist_id = ?
                AND date = ?
                AND id != ?
                AND status IN ('Confirmed', 'Completed')
            `
            )
            .all(row.specialist_id, row.date, row.id) as Array<{
            id: string;
            start_time: string;
            end_time: string;
          }>;

          const targetStart = timeToMinutes(row.start_time);
          const targetEnd = timeToMinutes(row.end_time);

          // Reject reactivation if any active booking overlaps [start_time, end_time)
          const hasCollision = activeConflicts.some((other) =>
            intervalsOverlap(
              targetStart,
              targetEnd,
              timeToMinutes(other.start_time),
              timeToMinutes(other.end_time)
            )
          );

          if (hasCollision) {
            throw new BookingServiceError(
              409,
              "ERR_SLOT_TAKEN",
              `Cannot set ${normalizedRef} to ${newStatus}: the ${row.start_time}–${row.end_time} slot has already been booked by another appointment.`
            );
          }
        }

        db.prepare("UPDATE appointments SET status = ? WHERE reference_code = ?").run(
          newStatus,
          normalizedRef
        );

        const updatedRow = db
          .prepare("SELECT * FROM appointments WHERE reference_code = ?")
          .get(normalizedRef) as DBAppointmentRecord;

        return mapAppointmentRow(updatedRow);
      });

      const updated = executeAtomicUpdate.immediate();

      // Emit SSE update so Customer slot grids and Admin KPIs refresh within < 1.5s
      eventBus.broadcast("BOOKING_UPDATED", {
        referenceCode: normalizedRef,
        status: newStatus
      });

      return updated;
    });
  }
}
