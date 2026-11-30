import { Router } from "express";
import { seedDatabase } from "../db/seeder.js";
import { eventBus } from "../services/eventBus.js";

export const demoRouter = Router();

demoRouter.post("/reset", (req, res) => {
  try {
    const result = seedDatabase();
    
    eventBus.broadcast("DEMO_RESET", {
      timestamp: new Date().toISOString(),
      ...result
    });

    res.json({
      message: "Demo state reset successfully.",
      ...result
    });
  } catch (err: any) {
    res.status(500).json({ error: "RESET_FAILED", message: err.message });
  }
});
