import { getDatabase } from "./database.js";
import { ServiceItem, Specialist } from "@apexbook/shared";
import { v4 as uuidv4 } from "uuid";

export const SEED_SERVICES: ServiceItem[] = [
  {
    id: "srv-01",
    name: "Standard Consultation",
    category: "Consultation",
    durationMinutes: 30,
    pricePhp: 500,
    description: "One-on-one specialist assessment, health screening, and care recommendations."
  },
  {
    id: "srv-02",
    name: "Full Service Package",
    category: "Full Package",
    durationMinutes: 60,
    pricePhp: 1200,
    description: "Comprehensive 60-minute in-depth treatment, therapy, and dedicated care protocol."
  },
  {
    id: "srv-03",
    name: "Priority Express Session",
    category: "Express",
    durationMinutes: 30,
    pricePhp: 800,
    description: "Fast-track 30-minute expedited session for urgent updates and follow-ups."
  },
  {
    id: "srv-04",
    name: "Comprehensive Assessment & Plan",
    category: "Consultation",
    durationMinutes: 90,
    pricePhp: 2000,
    description: "Extended 90-minute multi-point evaluation with a customized monthly action plan."
  }
];

export const SEED_SPECIALISTS: Specialist[] = [
  {
    id: "stf-01",
    name: "Dr. Camille Reyes",
    role: "Lead Specialist",
    avatarInitials: "CR",
    serviceIds: ["srv-01", "srv-02", "srv-03", "srv-04"]
  },
  {
    id: "stf-02",
    name: "Marco Bautista",
    role: "Senior Associate",
    avatarInitials: "MB",
    serviceIds: ["srv-01", "srv-02", "srv-03"]
  },
  {
    id: "stf-03",
    name: "Bianca Lim",
    role: "Junior Specialist",
    avatarInitials: "BL",
    serviceIds: ["srv-01", "srv-03"]
  }
];

export function getManilaDateString(offsetDays = 0): string {
  const now = new Date();
  // Adjust to UTC+8 (Asia/Manila)
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  const manilaTime = new Date(utc + 3600000 * 8);
  if (offsetDays !== 0) {
    manilaTime.setDate(manilaTime.getDate() + offsetDays);
  }
  const year = manilaTime.getFullYear();
  const month = String(manilaTime.getMonth() + 1).padStart(2, "0");
  const day = String(manilaTime.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function seedDatabase(): { servicesCount: number; specialistsCount: number; appointmentsCount: number } {
  const db = getDatabase();

  const transaction = db.transaction(() => {
    // 1. Clear existing tables
    db.exec("DELETE FROM appointments;");
    db.exec("DELETE FROM specialists;");
    db.exec("DELETE FROM services;");

    // 2. Insert Services
    const insertService = db.prepare(`
      INSERT INTO services (id, name, category, duration_minutes, price_php, description)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const s of SEED_SERVICES) {
      insertService.run(s.id, s.name, s.category, s.durationMinutes, s.pricePhp, s.description);
    }

    // 3. Insert Specialists
    const insertSpecialist = db.prepare(`
      INSERT INTO specialists (id, name, role, avatar_initials, service_ids)
      VALUES (?, ?, ?, ?, ?)
    `);
    for (const sp of SEED_SPECIALISTS) {
      insertSpecialist.run(sp.id, sp.name, sp.role, sp.avatarInitials, JSON.stringify(sp.serviceIds));
    }

    // 4. Insert 7 Sample Appointments across Today and Tomorrow
    const today = getManilaDateString(0);
    const tomorrow = getManilaDateString(1);

    const insertAppointment = db.prepare(`
      INSERT INTO appointments (
        id, reference_code, service_id, specialist_id, date, start_time, end_time,
        customer_name, customer_phone, notes, status, source, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const samples = [
      // Today Bookings
      {
        id: uuidv4(),
        referenceCode: "APX-101",
        serviceId: "srv-01",
        specialistId: "stf-01",
        date: today,
        startTime: "09:00",
        endTime: "09:30",
        customerName: "Juan Dela Cruz",
        customerPhone: "09171234567",
        notes: "Initial consultation",
        status: "Completed",
        source: "WEB_PORTAL",
        createdAt: new Date().toISOString()
      },
      {
        id: uuidv4(),
        referenceCode: "APX-204",
        serviceId: "srv-02",
        specialistId: "stf-01",
        date: today,
        startTime: "10:30",
        endTime: "11:30",
        customerName: "Maria Clara Santos",
        customerPhone: "09189876543",
        notes: "Requested via chat assistant",
        status: "Confirmed",
        source: "OPENCLAW_BOT",
        createdAt: new Date().toISOString()
      },
      {
        id: uuidv4(),
        referenceCode: "APX-315",
        serviceId: "srv-03",
        specialistId: "stf-02",
        date: today,
        startTime: "14:00",
        endTime: "14:30",
        customerName: "Carlos Alcaraz",
        customerPhone: "09205551234",
        notes: "Express follow-up",
        status: "Confirmed",
        source: "WEB_PORTAL",
        createdAt: new Date().toISOString()
      },
      {
        id: uuidv4(),
        referenceCode: "APX-49B",
        serviceId: "srv-01",
        specialistId: "stf-03",
        date: today,
        startTime: "15:30",
        endTime: "16:00",
        customerName: "Patricia Tan",
        customerPhone: "09228884321",
        notes: "Booked via OpenClaw bot",
        status: "Confirmed",
        source: "OPENCLAW_BOT",
        createdAt: new Date().toISOString()
      },

      // Tomorrow Bookings
      {
        id: uuidv4(),
        referenceCode: "APX-521",
        serviceId: "srv-04",
        specialistId: "stf-01",
        date: tomorrow,
        startTime: "09:30",
        endTime: "11:00",
        customerName: "Gabriel Ramos",
        customerPhone: "09193338888",
        notes: "Comprehensive care assessment",
        status: "Confirmed",
        source: "WEB_PORTAL",
        createdAt: new Date().toISOString()
      },
      {
        id: uuidv4(),
        referenceCode: "APX-63A",
        serviceId: "srv-02",
        specialistId: "stf-02",
        date: tomorrow,
        startTime: "13:00",
        endTime: "14:00",
        customerName: "Sofia Mendoza",
        customerPhone: "09176543210",
        notes: "Booked via OpenClaw bot",
        status: "Confirmed",
        source: "OPENCLAW_BOT",
        createdAt: new Date().toISOString()
      },
      {
        id: uuidv4(),
        referenceCode: "APX-770",
        serviceId: "srv-01",
        specialistId: "stf-02",
        date: tomorrow,
        startTime: "16:00",
        endTime: "16:30",
        customerName: "Enrique Gil",
        customerPhone: "09257771122",
        notes: "Cancelled by client",
        status: "Cancelled",
        source: "WEB_PORTAL",
        createdAt: new Date().toISOString()
      }
    ];

    for (const a of samples) {
      insertAppointment.run(
        a.id,
        a.referenceCode,
        a.serviceId,
        a.specialistId,
        a.date,
        a.startTime,
        a.endTime,
        a.customerName,
        a.customerPhone,
        a.notes,
        a.status,
        a.source,
        a.createdAt
      );
    }
  });

  transaction();

  return {
    servicesCount: SEED_SERVICES.length,
    specialistsCount: SEED_SPECIALISTS.length,
    appointmentsCount: 7
  };
}

if (process.argv[1] && process.argv[1].endsWith("seeder.ts")) {
  console.log("Seeding ApexBook SQLite database...");
  const result = seedDatabase();
  console.log(`Seeding complete: ${result.servicesCount} services, ${result.specialistsCount} specialists, ${result.appointmentsCount} appointments.`);
}
