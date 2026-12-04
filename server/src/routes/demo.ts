/**
 * @file demo.ts
 * @description Express router for POST /api/demo/reset.
 * Atomically restores the default 4 services, 3 specialists, and 7 Manila-anchored sample
 * appointments, then broadcasts DEMO_RESET over SSE to refresh all connected clients.
 *
 * Architecture Role: Service Tier — Idempotent Demo State Control (BR-05, NFR-04).
 */

import { Router } from "express";
import { seedDatabase } from "../db/seeder.js";
import { eventBus } from "../services/eventBus.js";
import { DemoResetResponse } from "@apexbook/shared";

/** Express router mounted at `/api/demo`. */
export const demoRouter = Router();

/**
 * POST /api/demo/reset
 * Resets SQLite tables to clean initial demo state and broadcasts DEMO_RESET via SSE.
 */
demoRouter.post("/reset", (_req, res) => {
  try {
    const result = seedDatabase();

    // Notify all connected Customer, Admin, and Chat views to refresh immediately
    eventBus.broadcast("DEMO_RESET", {
      timestamp: new Date().toISOString(),
      ...result
    });

    const response: DemoResetResponse = {
      message: "Demo state reset successfully.",
      ...result
    };

    return res.json(response);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown reset failure";
    return res.status(500).json({ error: "RESET_FAILED", message });
  }
});
