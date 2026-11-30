import express from "express";
import cors from "cors";
import { CONFIG } from "./config.js";
import { getDatabase } from "./db/database.js";
import { seedDatabase } from "./db/seeder.js";
import { catalogRouter } from "./routes/catalog.js";
import { availabilityRouter } from "./routes/availability.js";
import { appointmentsRouter } from "./routes/appointments.js";
import { eventsRouter } from "./routes/events.js";
import { demoRouter } from "./routes/demo.js";

const app = express();

app.use(cors({
  origin: true,
  credentials: true
}));

app.use(express.json());

// Initialize database
const db = getDatabase();

// Check if seed is required (e.g. empty services table)
const countCheck = db.prepare("SELECT COUNT(*) as count FROM services").get() as { count: number };
if (countCheck.count === 0) {
  console.log("Empty database detected. Seeding default demo data...");
  seedDatabase();
}

// Health check
app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    timezone: CONFIG.TIMEZONE,
    timestamp: new Date().toISOString()
  });
});

// Routes
app.use("/api/catalog", catalogRouter);
app.use("/api/availability", availabilityRouter);
app.use("/api/appointments", appointmentsRouter);
app.use("/api/events", eventsRouter);
app.use("/api/demo", demoRouter);

// Start server
app.listen(CONFIG.PORT, () => {
  console.log(`ApexBook Core API running on http://localhost:${CONFIG.PORT}`);
  console.log(`Timezone: ${CONFIG.TIMEZONE}`);
});
