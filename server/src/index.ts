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
import { closeDatabase, getDatabase } from "./db/database.js";
import { seedDatabase } from "./db/seeder.js";
import { catalogRouter } from "./routes/catalog.js";
import { availabilityRouter } from "./routes/availability.js";
import { appointmentsRouter } from "./routes/appointments.js";
import { eventsRouter } from "./routes/events.js";
import { demoRouter } from "./routes/demo.js";
import { adminRouter } from "./routes/admin.js";

/**
 * Builds and configures the ApexBook Express application, ensuring SQLite schema
 * initialization and automatic demo seeding when the `services` table is empty.
 *
 * @returns {Express} Configured Express application instance ready to listen.
 */
export function createApp(): Express {
  const app = express();

  // Only trust reverse-proxy headers (X-Forwarded-Proto / X-Forwarded-For) when explicitly enabled
  // via TRUST_PROXY so direct clients cannot spoof TLS status or rate-limit source IPs.
  app.set("trust proxy", CONFIG.TRUST_PROXY);

  // Parse explicit allowed browser origins from CONFIG.CLIENT_ORIGIN (comma-separated).
  // Never reflect arbitrary `Origin` headers with `credentials: true` to protect HttpOnly admin cookies.
  const allowedOrigins = new Set(
    CONFIG.CLIENT_ORIGIN.split(",")
      .map((origin) => origin.trim())
      .filter(Boolean)
  );

  app.use(
    cors({
      origin: (requestOrigin, callback) => {
        // Permit non-browser clients (OpenClaw runtime, curl, server tests) with no Origin header
        // and explicitly allowlisted Web Portal origins.
        if (!requestOrigin || allowedOrigins.has(requestOrigin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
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
  app.use("/api/admin", adminRouter);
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
  const httpServer = app.listen(CONFIG.PORT, () => {
    console.log(`ApexBook Core API running on http://localhost:${CONFIG.PORT}`);
    console.log(`Timezone: ${CONFIG.TIMEZONE}`);
  });

  // Handle server startup errors gracefully (e.g., port already in use) instead of throwing an unhandled error event
  httpServer.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      console.error(
        `Error: Port ${CONFIG.PORT} is already in use. Stop the existing process (e.g., "fuser -k ${CONFIG.PORT}/tcp") or run with a different PORT (e.g., "PORT=3002 npm run dev:server").`
      );
    } else {
      console.error("ApexBook Core API server error:", err.message);
    }
    closeDatabase();
    process.exit(1);
  });

  /**
   * Gracefully closes the HTTP listener and SQLite connection on termination signals
   * so restarts (`tsx watch`, `Ctrl+C`, Docker stop) release the port cleanly.
   */
  const shutdown = (): void => {
    httpServer.close(() => {
      closeDatabase();
      process.exit(0);
    });
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
