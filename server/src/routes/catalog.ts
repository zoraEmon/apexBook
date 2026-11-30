import { Router } from "express";
import { getDatabase } from "../db/database.js";
import { CatalogResponse, ServiceItem, Specialist } from "@apexbook/shared";

export const catalogRouter = Router();

catalogRouter.get("/", (req, res) => {
  try {
    const db = getDatabase();

    const serviceRows = db.prepare("SELECT * FROM services ORDER BY price_php ASC").all() as any[];
    const services: ServiceItem[] = serviceRows.map((r) => ({
      id: r.id,
      name: r.name,
      category: r.category,
      durationMinutes: r.duration_minutes,
      pricePhp: r.price_php,
      description: r.description
    }));

    const specialistRows = db.prepare("SELECT * FROM specialists").all() as any[];
    const specialists: Specialist[] = specialistRows.map((r) => ({
      id: r.id,
      name: r.name,
      role: r.role,
      avatarInitials: r.avatar_initials,
      serviceIds: JSON.parse(r.service_ids)
    }));

    const response: CatalogResponse = { services, specialists };
    res.json(response);
  } catch (err: any) {
    res.status(500).json({ error: "INTERNAL_ERROR", message: err.message });
  }
});
