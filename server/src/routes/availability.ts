import { Router } from "express";
import { getDatabase } from "../db/database.js";
import { getAvailableSlots } from "../services/slotEngine.js";
import { AvailabilityResponse } from "@apexbook/shared";

export const availabilityRouter = Router();

availabilityRouter.get("/", (req, res) => {
  try {
    const { date, serviceId, specialistId } = req.query;

    if (!date || typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ error: "INVALID_DATE", message: "Date must be YYYY-MM-DD format." });
    }

    if (!serviceId || typeof serviceId !== "string") {
      return res.status(400).json({ error: "MISSING_SERVICE_ID", message: "serviceId is required." });
    }

    const db = getDatabase();
    const service = db.prepare("SELECT * FROM services WHERE id = ?").get(serviceId) as any;
    if (!service) {
      return res.status(404).json({ error: "SERVICE_NOT_FOUND", message: `Service ${serviceId} does not exist.` });
    }

    const durationMinutes = service.duration_minutes as number;
    const slots = getAvailableSlots(
      date,
      serviceId,
      durationMinutes,
      typeof specialistId === "string" ? specialistId : "ANY"
    );

    const response: AvailabilityResponse = {
      date,
      serviceId,
      durationMinutes,
      slots
    };

    res.json(response);
  } catch (err: any) {
    res.status(500).json({ error: "INTERNAL_ERROR", message: err.message });
  }
});
