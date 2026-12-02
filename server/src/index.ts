/**
 * @file index.ts
 * @description Express application factory and HTTP server entry point for ApexBook Core API.
 * Exports `createApp()` so both the production/dev server and automated verification test suites
 * can instantiate the full API + SQLite auto-seeder without port conflicts.
 *
 * Architecture Role: Service Tier — API Server Bootstrap.
 * Target Timezone: Asia/Manila (UTC+8)
 */

import express, { Express } from "express";
import cors from "cors";
import { fileURLToPath } from "node:url";
import { CONFIG } from "./config.js";
import { getDatabase } from "./db/database.js";
import { seedDatabase } from "./db/seeder.js";
import { catalogRouter } from "./routes/catalog.js";
import { availabilityRouter } from "./routes/availability.js";
import { appointmentsRouter } from "./routes/appointments.js";
import { eventsRouter } from "./routes/events.js";
import { demoRouter } from "./routes/demo.js";

/**
 * Builds and configures the ApexBook Express application, ensuring SQLite schema
 * initialization and automatic demo seeding when the `services` table is empty.
 *
 * @returns {Express} Configured Express application instance ready to listen.
 */
export function createApp(): Express {
  const app = express();

  // Allow cross-origin requests from the Vite dev server and external OpenClaw runtimes
  app.use(
    cors({
      origin: true,
      credentials: true
    })
  );

  // Parse incoming JSON request bodies
  app.use(express.json());

  // Initialize SQLite database and auto-seed if fresh/empty
  const db = getDatabase();
  const countCheck = db.prepare("SELECT COUNT(*) as count FROM services").get() as {
    count: number;
  };
  if (countCheck.count === 0) {
    seedDatabase();
  }

  // Health check endpoint for Docker and uptime monitoring
  app.get("/api/health", (_req, res) => {
    res.json({
      status: "ok",
      timezone: CONFIG.TIMEZONE,
      timestamp: new Date().toISOString()
    });
  });

  // Mount domain REST & SSE route modules
  app.use("/api/catalog", catalogRouter);
  app.use("/api/availability", availabilityRouter);
  app.use("/api/appointments", appointmentsRouter);
  app.use("/api/events", eventsRouter);
  app.use("/api/demo", demoRouter);

  return app;
}

// Start the HTTP server only when this file is executed directly (not when imported by tests)
const currentFilePath = fileURLToPath(import.meta.url);
if (process.argv[1] === currentFilePath) {
  const app = createApp();
  app.listen(CONFIG.PORT, () => {
    console.log(`ApexBook Core API running on http://localhost:${CONFIG.PORT}`);
    console.log(`Timezone: ${CONFIG.TIMEZONE}`);
  });
}
