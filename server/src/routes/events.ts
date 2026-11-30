import { Router } from "express";
import { v4 as uuidv4 } from "uuid";
import { eventBus } from "../services/eventBus.js";

export const eventsRouter = Router();

eventsRouter.get("/", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");

  const clientId = uuidv4();
  eventBus.addClient(clientId, res);

  // Initial handshake
  res.write(`event: CONNECTED\ndata: ${JSON.stringify({ clientId, timestamp: new Date().toISOString() })}\n\n`);

  req.on("close", () => {
    eventBus.removeClient(clientId);
  });
});
