/**
 * @file events.ts
 * @description Express router for GET /api/events (Server-Sent Events real-time stream).
 * Registers browser clients with EventBus, sends an initial CONNECTED handshake, and maintains
 * a 25-second keep-alive heartbeat comment so proxies and browsers do not drop idle streams.
 *
 * Architecture Role: Service Tier — Real-Time Cross-Channel Synchronization (FR-04).
 */

import { Router } from "express";
import { v4 as uuidv4 } from "uuid";
import { eventBus } from "../services/eventBus.js";

/** Interval in milliseconds for SSE keep-alive heartbeat comments. */
const HEARTBEAT_INTERVAL_MS = 25000;

/** Express router mounted at `/api/events`. */
export const eventsRouter = Router();

/**
 * GET /api/events
 * Opens a long-lived text/event-stream connection emitting BOOKING_CREATED,
 * BOOKING_UPDATED, and DEMO_RESET events in real time.
 */
eventsRouter.get("/", (req, res) => {
  // Configure required SSE headers and disable reverse-proxy buffering
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");

  const clientId = uuidv4();
  eventBus.addClient(clientId, res);

  // Send immediate handshake event so the client transitions to "Live Sync" state
  res.write(
    `event: CONNECTED\ndata: ${JSON.stringify({
      clientId,
      timestamp: new Date().toISOString()
    })}\n\n`
  );

  // Emit periodic SSE comment heartbeat to keep idle connections alive
  const heartbeat = setInterval(() => {
    try {
      res.write(`: heartbeat ${Date.now()}\n\n`);
    } catch {
      clearInterval(heartbeat);
      eventBus.removeClient(clientId);
    }
  }, HEARTBEAT_INTERVAL_MS);

  // Clean up heartbeat timer and EventBus registration when client disconnects
  req.on("close", () => {
    clearInterval(heartbeat);
    eventBus.removeClient(clientId);
  });
});
