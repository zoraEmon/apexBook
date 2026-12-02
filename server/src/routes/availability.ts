/**
 * @file availability.ts
 * @description Express router for GET /api/availability.
 * Computes real-time 30-minute candidate booking slots for a requested date, service,
 * and optional specialist while enforcing FR-03 specialist qualification rules.
 *
 * Architecture Role: Service Tier — HTTP Route Handler.
 * Target Timezone: Asia/Manila (UTC+8)
 */

import { Router } from "express";
import { getDatabase } from "../db/database.js";
import {
  getAvailableSlots,
  isSpecialistEligibleForService
} from "../services/slotEngine.js";
import { AvailabilityResponse } from "@apexbook/shared";

/**
 * Raw SQLite row shape for looking up service duration.
 */
interface DBServiceDurationRow {
  /** Service duration in minutes (30, 60, or 90). */
  duration_minutes: number;
}

/** Express router mounted at `/api/availability`. */
export const availabilityRouter = Router();

/**
 * GET /api/availability
 * Returns dynamically calculated 30-minute time slots for a given Manila date, serviceId,
 * and optional specialistId ("ANY" by default).
 */
availabilityRouter.get("/", (req, res) => {
  try {
    const { date, serviceId, specialistId } = req.query;

    // 1. Validate required ISO date parameter (YYYY-MM-DD)
    if (!date || typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res
        .status(400)
        .json({ error: "INVALID_DATE", message: "Date must be YYYY-MM-DD format." });
    }

    // 2. Validate required serviceId query parameter
    if (!serviceId || typeof serviceId !== "string") {
      return res
        .status(400)
        .json({ error: "MISSING_SERVICE_ID", message: "serviceId is required." });
    }

    // 3. Look up service to obtain its duration in minutes
    const db = getDatabase();
    const service = db
      .prepare("SELECT duration_minutes FROM services WHERE id = ?")
      .get(serviceId) as DBServiceDurationRow | undefined;

    if (!service) {
      return res.status(404).json({
        error: "SERVICE_NOT_FOUND",
        message: `Service ${serviceId} does not exist.`
      });
    }

    // 4. Enforce specialist eligibility when a specific specialistId is requested (FR-03)
    const targetSpecialist =
      typeof specialistId === "string" && specialistId.trim().length > 0
        ? specialistId.trim()
        : "ANY";

    if (
      targetSpecialist !== "ANY" &&
      !isSpecialistEligibleForService(serviceId, targetSpecialist)
    ) {
      return res.status(422).json({
        error: "ERR_SPECIALIST_INELIGIBLE",
        message: `Specialist ${targetSpecialist} is not qualified to perform service ${serviceId}.`
      });
    }

    // 5. Compute dynamic slots using the interval overlap engine
    const durationMinutes = service.duration_minutes;
    const slots = getAvailableSlots(date, serviceId, durationMinutes, targetSpecialist);

    const response: AvailabilityResponse = {
      date,
      serviceId,
      durationMinutes,
      slots
    };

    return res.json(response);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown internal error";
    return res.status(500).json({ error: "INTERNAL_ERROR", message });
  }
});
