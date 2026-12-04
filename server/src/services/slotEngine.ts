/**
 * @file slotEngine.ts
 * @description Dynamic 30-minute time slot generator, interval overlap detector, specialist
 * eligibility validator, and "Any Available" load-balancing engine for ApexBook.
 *
 * Architecture Role: Service Tier — deterministic scheduling math enforcing FR-01 and FR-03.
 * Target Timezone: Asia/Manila (UTC+8)
 * Operating Hours: 09:00 (540 mins) to 18:00 (1080 mins) in 30-minute increments.
 */

import { CONFIG } from "../config.js";
import { getDatabase } from "../db/database.js";
import { Specialist, TimeSlot } from "@apexbook/shared";

/**
 * Snapshot of the current wall-clock date and time in Asia/Manila (UTC+8).
 */
export interface ManilaNow {
  /** Calendar date in YYYY-MM-DD format anchored to Asia/Manila. */
  date: string;
  /** Elapsed whole minutes since 00:00 Asia/Manila (0–1439). */
  minutes: number;
}

/**
 * Raw SQLite row shape for records fetched from the `specialists` table.
 */
interface DBSpecialistRow {
  /** Specialist slug ID (e.g., "stf-01"). */
  id: string;
  /** Specialist full name. */
  name: string;
  /** Specialist role title. */
  role: string;
  /** Two-letter monogram. */
  avatar_initials: string;
  /** JSON-serialized string array of eligible service IDs. */
  service_ids: string;
}

/**
 * Raw SQLite row shape for active appointments queried during overlap calculation.
 */
interface DBAppointmentRow {
  /** Appointment UUIDv4. */
  id: string;
  /** Assigned specialist ID. */
  specialist_id: string;
  /** 24-hour start time (HH:mm). */
  start_time: string;
  /** 24-hour end time (HH:mm). */
  end_time: string;
  /** Lifecycle status ('Confirmed' | 'Completed'). */
  status: string;
}

/**
 * Converts a 24-hour "HH:mm" time string into total minutes from midnight.
 *
 * @param {string} timeStr - Time string in "HH:mm" format (e.g., "09:30").
 * @returns {number} Minutes elapsed since 00:00 (e.g., 570).
 */
export function timeToMinutes(timeStr: string): number {
  const [hours, minutes] = timeStr.split(":").map(Number);
  return hours * 60 + minutes;
}

/**
 * Converts total minutes from midnight into a zero-padded 24-hour "HH:mm" string.
 *
 * @param {number} minutes - Total minutes since midnight (e.g., 570).
 * @returns {string} Zero-padded 24-hour time string (e.g., "09:30").
 */
export function minutesToTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/**
 * Evaluates whether two half-open time intervals [startA, endA) and [startB, endB) overlap.
 * Adjacent intervals (e.g., [09:00, 09:30) and [09:30, 10:00)) do NOT collide.
 *
 * @param {number} startA - Start minute of interval A.
 * @param {number} endA - End minute of interval A.
 * @param {number} startB - Start minute of interval B.
 * @param {number} endB - End minute of interval B.
 * @returns {boolean} True if intervals intersect by at least 1 minute.
 */
export function intervalsOverlap(
  startA: number,
  endA: number,
  startB: number,
  endB: number
): boolean {
  return startA < endB && endA > startB;
}

/**
 * Computes the current calendar date (`YYYY-MM-DD`) and elapsed minutes since midnight
 * anchored strictly to `Asia/Manila` (`UTC+8`), independent of the host OS timezone.
 *
 * @param {Date} [referenceNow=new Date()] - Optional clock reference for deterministic testing.
 * @returns {ManilaNow} Current Manila calendar date and minutes elapsed since 00:00.
 */
export function getManilaNow(referenceNow: Date = new Date()): ManilaNow {
  // Philippines observes fixed UTC+8 year-round (no DST), so shifting UTC epoch by +8h is exact
  const manilaEpochMs = referenceNow.getTime() + 8 * 60 * 60 * 1000;
  const manilaUtcView = new Date(manilaEpochMs);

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
 * Checks whether a YYYY-MM-DD calendar date is strictly earlier than today in Asia/Manila (UTC+8).
 *
 * @param {string} dateStr - Calendar date in YYYY-MM-DD format.
 * @param {Date} [referenceNow=new Date()] - Optional clock reference for deterministic testing.
 * @returns {boolean} True if the date is in the past relative to Manila today.
 */
export function isPastManilaDate(dateStr: string, referenceNow: Date = new Date()): boolean {
  const { date: todayManila } = getManilaNow(referenceNow);
  // Lexicographical comparison is exact for ISO YYYY-MM-DD strings
  return dateStr < todayManila;
}

/**
 * Checks whether a 24-hour "HH:mm" start time on today's Manila calendar date has already
 * passed (or already started) relative to the current Asia/Manila clock (NFR-03).
 *
 * @param {string} dateStr - Target calendar date in YYYY-MM-DD format (Asia/Manila).
 * @param {string} startTime - Candidate 24-hour start time in HH:mm format.
 * @param {Date} [referenceNow=new Date()] - Optional clock reference for deterministic testing.
 * @returns {boolean} True if `dateStr` is Manila today and `startTime` is <= current Manila time.
 */
export function isPastManilaTimeOnToday(
  dateStr: string,
  startTime: string,
  referenceNow: Date = new Date()
): boolean {
  const { date: todayManila, minutes: currentManilaMinutes } = getManilaNow(referenceNow);

  // Only today's date requires intra-day time comparison; future dates are never past
  if (dateStr !== todayManila) {
    return false;
  }

  // Treat slots at or before the current Manila minute as elapsed so already-started slots cannot be booked
  return timeToMinutes(startTime) <= currentManilaMinutes;
}

/**
 * Evaluates whether a given `(date, startTime)` slot is in the past relative to Asia/Manila (UTC+8).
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

/**
 * Loads all specialists from SQLite and parses their JSON service eligibility arrays.
 *
 * @returns {Specialist[]} Strongly typed list of all staff specialists.
 */
export function getAllSpecialists(): Specialist[] {
  const db = getDatabase();
  const rows = db
    .prepare("SELECT id, name, role, avatar_initials, service_ids FROM specialists ORDER BY id ASC")
    .all() as DBSpecialistRow[];

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    role: r.role,
    avatarInitials: r.avatar_initials,
    serviceIds: JSON.parse(r.service_ids) as string[]
  }));
}

/**
 * Verifies whether a specific specialist exists and is qualified to perform the given service (FR-03).
 *
 * @param {string} serviceId - Target ServiceItem.id.
 * @param {string} specialistId - Target Specialist.id (not "ANY").
 * @returns {boolean} True if the specialist exists and includes `serviceId` in `serviceIds`.
 */
export function isSpecialistEligibleForService(serviceId: string, specialistId: string): boolean {
  const specialists = getAllSpecialists();
  const match = specialists.find((s) => s.id === specialistId);
  if (!match) {
    return false;
  }
  return match.serviceIds.includes(serviceId);
}

/**
 * Dynamically computes all 30-minute candidate slots for a given date, service, and specialist.
 * Enforces the 18:00 closing boundary rule (S + D <= 1080), marks past dates and elapsed
 * start times on today's Asia/Manila date as unavailable (NFR-03), and checks collisions
 * exclusively against active ('Confirmed' or 'Completed') appointments.
 *
 * @param {string} date - Target date in YYYY-MM-DD format (Asia/Manila).
 * @param {string} serviceId - Target ServiceItem.id.
 * @param {number} durationMinutes - Service duration in minutes (30, 60, or 90).
 * @param {string} [requestedSpecialistId="ANY"] - Specific Specialist.id or "ANY".
 * @param {Date} [referenceNow=new Date()] - Optional clock reference for deterministic testing.
 * @returns {TimeSlot[]} Ordered list of TimeSlot objects with availability flags and free specialist IDs.
 */
export function getAvailableSlots(
  date: string,
  serviceId: string,
  durationMinutes: number,
  requestedSpecialistId: string = "ANY",
  referenceNow: Date = new Date()
): TimeSlot[] {
  const db = getDatabase();

  // 1. Filter catalog specialists down to those qualified for this service
  const allSpecialists = getAllSpecialists();
  const eligibleSpecialists = allSpecialists.filter((s) => s.serviceIds.includes(serviceId));

  // Narrow to the requested specialist when not using "ANY" load-balancing
  if (requestedSpecialistId !== "ANY") {
    const isEligible = eligibleSpecialists.some((s) => s.id === requestedSpecialistId);
    if (!isEligible) {
      return [];
    }
  }

  const targetSpecialists =
    requestedSpecialistId !== "ANY"
      ? eligibleSpecialists.filter((s) => s.id === requestedSpecialistId)
      : eligibleSpecialists;

  // Capture current Asia/Manila clock snapshot once for consistent slot evaluation across the loop
  const { date: todayManila, minutes: currentManilaMinutes } = getManilaNow(referenceNow);
  const isPastDate = date < todayManila;
  const isToday = date === todayManila;

  // 2. Query only active appointments (Cancelled and No-Show immediately release their slots)
  // Skip DB query entirely for past calendar dates since every slot is unconditionally unavailable
  const activeAppts = isPastDate
    ? []
    : (db
        .prepare(
          `
      SELECT id, specialist_id, start_time, end_time, status
      FROM appointments
      WHERE date = ? AND status IN ('Confirmed', 'Completed')
    `
        )
        .all(date) as DBAppointmentRow[]);

  // 3. Iterate 30-minute candidate intervals across operating hours (09:00 - 18:00)
  const slots: TimeSlot[] = [];
  const { START_MINUTES, END_MINUTES, SLOT_INTERVAL } = CONFIG.BUSINESS_HOURS;

  for (let sMin = START_MINUTES; sMin < END_MINUTES; sMin += SLOT_INTERVAL) {
    const eMin = sMin + durationMinutes;

    // Enforce closing boundary rule: S_new + D <= 1080 (18:00)
    if (eMin > END_MINUTES) {
      continue;
    }

    // Mark past calendar dates and elapsed start times on today's Manila date unavailable (NFR-03)
    if (isPastDate || (isToday && sMin <= currentManilaMinutes)) {
      slots.push({
        startTime: minutesToTime(sMin),
        endTime: minutesToTime(eMin),
        available: false,
        availableSpecialistIds: []
      });
      continue;
    }

    const availableSpecialistIds: string[] = [];

    // Check each target specialist for any overlapping active appointment
    for (const specialist of targetSpecialists) {
      const specialistAppts = activeAppts.filter((a) => a.specialist_id === specialist.id);
      const hasConflict = specialistAppts.some((appt) => {
        const apptStart = timeToMinutes(appt.start_time);
        const apptEnd = timeToMinutes(appt.end_time);
        return intervalsOverlap(sMin, eMin, apptStart, apptEnd);
      });

      if (!hasConflict) {
        availableSpecialistIds.push(specialist.id);
      }
    }

    slots.push({
      startTime: minutesToTime(sMin),
      endTime: minutesToTime(eMin),
      available: availableSpecialistIds.length > 0,
      availableSpecialistIds
    });
  }

  return slots;
}

/**
 * Selects the optimal specialist for an "ANY" booking request using daily load-balancing.
 * Chooses the free eligible specialist with the lowest active appointment count on `date`,
 * breaking ties deterministically by ascending specialist ID order.
 *
 * @param {string} date - Target date in YYYY-MM-DD format (Asia/Manila).
 * @param {string[]} candidateSpecialistIds - Non-empty list of free eligible specialist IDs.
 * @returns {string} Selected Specialist.id.
 */
export function selectBestSpecialist(date: string, candidateSpecialistIds: string[]): string {
  // Sort deterministically by ID so ties always resolve predictably
  const sortedCandidates = [...candidateSpecialistIds].sort();
  if (sortedCandidates.length === 1) {
    return sortedCandidates[0];
  }

  const db = getDatabase();
  const counts = db
    .prepare(
      `
      SELECT specialist_id, COUNT(*) as count
      FROM appointments
      WHERE date = ? AND status IN ('Confirmed', 'Completed')
      GROUP BY specialist_id
    `
    )
    .all(date) as Array<{ specialist_id: string; count: number }>;

  // Build quick lookup map from specialist ID -> active booking count
  const countMap = new Map<string, number>();
  for (const row of counts) {
    countMap.set(row.specialist_id, row.count);
  }

  // Pick candidate with minimum active bookings on that date
  let minCount = Infinity;
  let selected = sortedCandidates[0];

  for (const id of sortedCandidates) {
    const count = countMap.get(id) ?? 0;
    if (count < minCount) {
      minCount = count;
      selected = id;
    }
  }

  return selected;
}
