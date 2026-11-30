import { Mutex } from "async-mutex";
import { v4 as uuidv4 } from "uuid";
import { getDatabase } from "../db/database.js";
import { eventBus } from "./eventBus.js";
import {
  getAvailableSlots,
  minutesToTime,
  selectBestSpecialist,
  timeToMinutes
} from "./slotEngine.js";
import {
  Appointment,
  BookingStatus,
  CreateAppointmentRequest,
  ServiceItem,
  Specialist
} from "@apexbook/shared";

const bookingMutex = new Mutex();

function generateReferenceCode(): string {
  const chars = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  let suffix = "";
  for (let i = 0; i < 3; i++) {
    suffix += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `APX-${suffix}`;
}

export class BookingService {
  static async createBooking(payload: CreateAppointmentRequest): Promise<Appointment> {
    return await bookingMutex.runExclusive(async () => {
      const db = getDatabase();

      // 1. Validate service existence
      const serviceRow = db.prepare("SELECT * FROM services WHERE id = ?").get(payload.serviceId) as any;
      if (!serviceRow) {
        throw { statusCode: 404, message: `Service ${payload.serviceId} not found.` };
      }
      const durationMinutes = serviceRow.duration_minutes as number;

      // 2. Compute candidate end time
      const startMinutes = timeToMinutes(payload.startTime);
      const endMinutes = startMinutes + durationMinutes;

      // Validate boundary
      if (endMinutes > 1080 || startMinutes < 540) {
        throw { statusCode: 400, message: "Requested time is outside business operating hours (09:00 - 18:00)." };
      }

      // 3. Evaluate availability
      const slots = getAvailableSlots(payload.date, payload.serviceId, durationMinutes, payload.specialistId);
      const targetSlot = slots.find((s) => s.startTime === payload.startTime);

      if (!targetSlot || !targetSlot.available || targetSlot.availableSpecialistIds.length === 0) {
        // Find up to 3 nearest available alternative slots
        const suggestedSlots = slots
          .filter((s) => s.available)
          .map((s) => s.startTime)
          .slice(0, 3);

        throw {
          statusCode: 409,
          error: "ERR_SLOT_TAKEN",
          message: "The requested time slot is no longer available.",
          suggestedSlots
        };
      }

      // 4. Resolve specialist if ANY
      const assignedSpecialistId = payload.specialistId === "ANY"
        ? selectBestSpecialist(payload.date, targetSlot.availableSpecialistIds)
        : payload.specialistId;

      // 5. Generate unique reference code
      let referenceCode = generateReferenceCode();
      const existingRefCheck = db.prepare("SELECT reference_code FROM appointments WHERE reference_code = ?");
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
        customerPhone: payload.customerPhone.trim(),
        notes: payload.notes?.trim() || undefined,
        status: "Confirmed",
        source: payload.source,
        createdAt: new Date().toISOString()
      };

      // 6. Insert transaction
      const insert = db.prepare(`
        INSERT INTO appointments (
          id, reference_code, service_id, specialist_id, date, start_time, end_time,
          customer_name, customer_phone, notes, status, source, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      insert.run(
        appointment.id,
        appointment.referenceCode,
        appointment.serviceId,
        appointment.specialistId,
        appointment.date,
        appointment.startTime,
        appointment.endTime,
        appointment.customerName,
        appointment.customerPhone,
        appointment.notes || null,
        appointment.status,
        appointment.source,
        appointment.createdAt
      );

      // 7. Broadcast SSE event
      eventBus.broadcast("BOOKING_CREATED", appointment);

      return appointment;
    });
  }

  static async updateStatus(
    referenceCode: string,
    newStatus: BookingStatus,
    customerPhone?: string,
    isBotRequest: boolean = false
  ): Promise<Appointment> {
    return await bookingMutex.runExclusive(async () => {
      const db = getDatabase();
      const row = db.prepare("SELECT * FROM appointments WHERE reference_code = ?").get(referenceCode) as any;

      if (!row) {
        throw { statusCode: 404, message: `Appointment ${referenceCode} not found.` };
      }

      if (isBotRequest) {
        if (newStatus !== "Cancelled") {
          throw { statusCode: 403, message: "Bot assistant may only perform cancellation transitions." };
        }
        if (!customerPhone || row.customer_phone !== customerPhone.trim()) {
          throw { statusCode: 403, message: "Customer phone verification failed." };
        }
      }

      db.prepare("UPDATE appointments SET status = ? WHERE reference_code = ?").run(newStatus, referenceCode);

      const updatedRow = db.prepare("SELECT * FROM appointments WHERE reference_code = ?").get(referenceCode) as any;
      const updated: Appointment = {
        id: updatedRow.id,
        referenceCode: updatedRow.reference_code,
        serviceId: updatedRow.service_id,
        specialistId: updatedRow.specialist_id,
        date: updatedRow.date,
        startTime: updatedRow.start_time,
        endTime: updatedRow.end_time,
        customerName: updatedRow.customer_name,
        customerPhone: updatedRow.customer_phone,
        notes: updatedRow.notes || undefined,
        status: updatedRow.status as BookingStatus,
        source: updatedRow.source,
        createdAt: updatedRow.created_at
      };

      eventBus.broadcast("BOOKING_UPDATED", {
        referenceCode,
        status: newStatus
      });

      return updated;
    });
  }
}
