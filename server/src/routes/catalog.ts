/**
 * @file catalog.ts
 * @description Express router for GET /api/catalog.
 * Serves the unified SME service catalog (rates in ₱, durations) and qualified specialists
 * consumed by both the Web Portal and the OpenClaw AI assistant.
 *
 * Architecture Role: Service Tier — HTTP Route Handler (BR-01 Single Source of Truth).
 */

import { Router } from "express";
import { getDatabase } from "../db/database.js";
import {
  CatalogResponse,
  ServiceCategory,
  ServiceItem,
  Specialist
} from "@apexbook/shared";

/**
 * Raw SQLite row shape for records fetched from the `services` table.
 */
interface DBServiceCatalogRow {
  /** Service slug ID. */
  id: string;
  /** Display name. */
  name: string;
  /** Service category. */
  category: ServiceCategory;
  /** Duration in minutes (30, 60, or 90). */
  duration_minutes: number;
  /** On-site rate in Philippine Pesos (₱). */
  price_php: number;
  /** Concise description. */
  description: string;
}

/**
 * Raw SQLite row shape for records fetched from the `specialists` table.
 */
interface DBSpecialistCatalogRow {
  /** Specialist slug ID. */
  id: string;
  /** Full name. */
  name: string;
  /** Role title. */
  role: string;
  /** Two-letter monogram. */
  avatar_initials: string;
  /** JSON-serialized array of eligible service IDs. */
  service_ids: string;
}

/** Express router mounted at `/api/catalog`. */
export const catalogRouter = Router();

/**
 * GET /api/catalog
 * Returns all services (ordered by price ascending) and all specialists.
 */
catalogRouter.get("/", (_req, res) => {
  try {
    const db = getDatabase();

    const serviceRows = db
      .prepare("SELECT * FROM services ORDER BY price_php ASC")
      .all() as DBServiceCatalogRow[];

    const services: ServiceItem[] = serviceRows.map((r) => ({
      id: r.id,
      name: r.name,
      category: r.category,
      durationMinutes: r.duration_minutes,
      pricePhp: r.price_php,
      description: r.description
    }));

    const specialistRows = db
      .prepare("SELECT * FROM specialists ORDER BY id ASC")
      .all() as DBSpecialistCatalogRow[];

    const specialists: Specialist[] = specialistRows.map((r) => ({
      id: r.id,
      name: r.name,
      role: r.role,
      avatarInitials: r.avatar_initials,
      serviceIds: JSON.parse(r.service_ids) as string[]
    }));

    const response: CatalogResponse = { services, specialists };
    return res.json(response);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown internal error";
    return res.status(500).json({ error: "INTERNAL_ERROR", message });
  }
});
