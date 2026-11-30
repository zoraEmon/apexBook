import { Router } from "express";
import { z } from "zod";
import { getDatabase } from "../db/database.js";
import { BookingService } from "../services/bookingService.js";
import { Appointment, BookingStatus } from "@apexbook/shared";

export const appointmentsRouter = Router();

const createAppointmentSchema = z.object({
  serviceId: z.string().min(1),
  specialistId: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD"),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, "StartTime must be HH:mm"),
  customerName: z.string().min(2, "Customer name must be at least 2 characters"),
  customerPhone: z.string().regex(/^09\d{9}$/, "Phone must be a valid 11-digit Philippine mobile (09XXXXXXXXX)"),
  notes: z.string().max(200).optional(),
  source: z.enum(["WEB_PORTAL", "OPENCLAW_BOT"])
});

appointmentsRouter.get("/", (req, res) => {
  try {
    const db = getDatabase();
    const rows = db.prepare("SELECT * FROM appointments ORDER BY date DESC, start_time DESC").all() as any[];
    const appointments: Appointment[] = rows.map((r) => ({
      id: r.id,
      referenceCode: r.reference_code,
      serviceId: r.service_id,
      specialistId: r.specialist_id,
      date: r.date,
      startTime: r.start_time,
      endTime: r.end_time,
      customerName: r.customer_name,
      customerPhone: r.customer_phone,
      notes: r.notes || undefined,
      status: r.status as BookingStatus,
      source: r.source,
      createdAt: r.created_at
    }));

    res.json(appointments);
  } catch (err: any) {
    res.status(500).json({ error: "INTERNAL_ERROR", message: err.message });
  }
});

appointmentsRouter.post("/", async (req, res) => {
  try {
    const parseResult = createAppointmentSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(422).json({
        error: "VALIDATION_FAILED",
        details: parseResult.error.format()
      });
    }

    const created = await BookingService.createBooking(parseResult.data);
    res.status(201).json(created);
  } catch (err: any) {
    if (err.statusCode) {
      return res.status(err.statusCode).json(err);
    }
    res.status(500).json({ error: "INTERNAL_ERROR", message: err.message });
  }
});

appointmentsRouter.get("/:referenceCode", (req, res) => {
  try {
    const { referenceCode } = req.params;
    const { phone } = req.query;

    const db = getDatabase();
    const row = db.prepare("SELECT * FROM appointments WHERE reference_code = ?").get(referenceCode) as any;

    if (!row) {
      return res.status(404).json({ error: "NOT_FOUND", message: `Appointment ${referenceCode} not found.` });
    }

    if (phone && row.customer_phone !== phone) {
      return res.status(403).json({ error: "FORBIDDEN", message: "Phone number verification failed." });
    }

    const appointment: Appointment = {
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
      status: row.status as BookingStatus,
      source: row.source,
      createdAt: row.created_at
    };

    res.json(appointment);
  } catch (err: any) {
    res.status(500).json({ error: "INTERNAL_ERROR", message: err.message });
  }
});

appointmentsRouter.patch("/:referenceCode/status", async (req, res) => {
  try {
    const { referenceCode } = req.params;
    const { status, customerPhone, isBotRequest } = req.body;

    if (!status || !["Confirmed", "Completed", "No-Show", "Cancelled"].includes(status)) {
      return res.status(400).json({ error: "INVALID_STATUS", message: "Invalid status value provided." });
    }

    const updated = await BookingService.updateStatus(
      referenceCode,
      status as BookingStatus,
      customerPhone,
      Boolean(isBotRequest)
    );

    res.json(updated);
  } catch (err: any) {
    if (err.statusCode) {
      return res.status(err.statusCode).json(err);
    }
    res.status(500).json({ error: "INTERNAL_ERROR", message: err.message });
  }
});
