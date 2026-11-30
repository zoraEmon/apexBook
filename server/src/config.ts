import path from "node:path";
import dotenv from "dotenv";

dotenv.config();

export const CONFIG = {
  PORT: parseInt(process.env.PORT || "3001", 10),
  NODE_ENV: process.env.NODE_ENV || "development",
  CLIENT_ORIGIN: process.env.CLIENT_ORIGIN || "http://localhost:5173",
  DATABASE_PATH: process.env.DATABASE_PATH || path.resolve(process.cwd(), "data/apexbook.db"),
  TIMEZONE: process.env.TIMEZONE || "Asia/Manila",
  BUSINESS_HOURS: {
    START_MINUTES: 540,  // 09:00 (9 * 60)
    END_MINUTES: 1080,   // 18:00 (18 * 60)
    SLOT_INTERVAL: 30,   // 30 minutes
  }
};
