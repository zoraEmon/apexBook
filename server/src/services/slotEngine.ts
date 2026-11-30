import { CONFIG } from "../config.js";
import { getDatabase } from "../db/database.js";
import { Specialist, TimeSlot } from "@apexbook/shared";

export function timeToMinutes(timeStr: string): number {
  const [hours, minutes] = timeStr.split(":").map(Number);
  return hours * 60 + minutes;
}

export function minutesToTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function intervalsOverlap(
  startA: number,
  endA: number,
  startB: number,
  endB: number
): boolean {
  return startA < endB && endA > startB;
}

interface DBAppointmentRow {
  id: string;
  specialist_id: string;
  start_time: string;
  end_time: string;
  status: string;
}

export function getAvailableSlots(
  date: string,
  serviceId: string,
  durationMinutes: number,
  requestedSpecialistId?: string
): TimeSlot[] {
  const db = getDatabase();

  // 1. Fetch eligible specialists
  const specialistRows = db.prepare("SELECT id, name, role, avatar_initials, service_ids FROM specialists").all() as any[];
  const allSpecialists: Specialist[] = specialistRows.map((r) => ({
    id: r.id,
    name: r.name,
    role: r.role,
    avatarInitials: r.avatar_initials,
    serviceIds: JSON.parse(r.service_ids)
  }));

  const eligibleSpecialists = allSpecialists.filter((s) => s.serviceIds.includes(serviceId));
  if (requestedSpecialistId && requestedSpecialistId !== "ANY") {
    const isEligible = eligibleSpecialists.some((s) => s.id === requestedSpecialistId);
    if (!isEligible) {
      return [];
    }
  }

  const targetSpecialists = (requestedSpecialistId && requestedSpecialistId !== "ANY")
    ? eligibleSpecialists.filter((s) => s.id === requestedSpecialistId)
    : eligibleSpecialists;

  // 2. Fetch active appointments on that date
  const activeAppts = db.prepare(`
    SELECT id, specialist_id, start_time, end_time, status
    FROM appointments
    WHERE date = ? AND status IN ('Confirmed', 'Completed')
  `).all(date) as DBAppointmentRow[];

  // 3. Generate 30-min candidate slots
  const slots: TimeSlot[] = [];
  const { START_MINUTES, END_MINUTES, SLOT_INTERVAL } = CONFIG.BUSINESS_HOURS;

  for (let sMin = START_MINUTES; sMin < END_MINUTES; sMin += SLOT_INTERVAL) {
    const eMin = sMin + durationMinutes;

    // Closing boundary rule: S + D <= 1080 (18:00)
    if (eMin > END_MINUTES) {
      continue;
    }

    const availableSpecialistIds: string[] = [];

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

export function selectBestSpecialist(
  date: string,
  candidateSpecialistIds: string[]
): string {
  if (candidateSpecialistIds.length === 1) {
    return candidateSpecialistIds[0];
  }

  const db = getDatabase();
  const counts = db.prepare(`
    SELECT specialist_id, COUNT(*) as count
    FROM appointments
    WHERE date = ? AND status IN ('Confirmed', 'Completed')
    GROUP BY specialist_id
  `).all(date) as { specialist_id: string; count: number }[];

  const countMap = new Map<string, number>();
  for (const c of counts) {
    countMap.set(c.specialist_id, c.count);
  }

  let minCount = Infinity;
  let selected = candidateSpecialistIds[0];

  for (const id of candidateSpecialistIds) {
    const count = countMap.get(id) || 0;
    if (count < minCount) {
      minCount = count;
      selected = id;
    }
  }

  return selected;
}
