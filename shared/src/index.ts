/**
 * ApexBook Shared Types and Domain Interfaces
 * Timezone Standard: Asia/Manila (UTC+8)
 * Currency Standard: Philippine Peso (₱)
 */

export type ServiceCategory = "Consultation" | "Full Package" | "Express";

export interface ServiceItem {
  id: string;               // e.g., "srv-01"
  name: string;             // e.g., "Standard Consultation"
  category: ServiceCategory;
  durationMinutes: number;  // 30 | 60 | 90
  pricePhp: number;         // e.g., 500, 1200, 2000
  description: string;
}

export interface Specialist {
  id: string;               // e.g., "stf-01"
  name: string;             // e.g., "Dr. Camille Reyes"
  role: string;             // e.g., "Lead Specialist"
  avatarInitials: string;   // e.g., "CR"
  serviceIds: string[];     // Eligible ServiceItem IDs
}

export type BookingStatus = "Confirmed" | "Completed" | "No-Show" | "Cancelled";
export type BookingSource = "WEB_PORTAL" | "OPENCLAW_BOT";

export interface Appointment {
  id: string;               // UUIDv4
  referenceCode: string;    // "APX-XXX" (e.g. "APX-84B")
  serviceId: string;
  specialistId: string;
  date: string;             // "YYYY-MM-DD" in Asia/Manila
  startTime: string;        // "HH:mm" (24h, e.g., "09:30")
  endTime: string;          // Derived: startTime + durationMinutes
  customerName: string;
  customerPhone: string;    // "09XXXXXXXXX" (11-digit PH mobile)
  notes?: string;
  status: BookingStatus;
  source: BookingSource;
  createdAt: string;        // ISO-8601 UTC
}

// Slot and Availability Models
export interface TimeSlot {
  startTime: string;        // "HH:mm"
  endTime: string;          // "HH:mm"
  available: boolean;
  availableSpecialistIds: string[];
}

export interface AvailabilityResponse {
  date: string;             // "YYYY-MM-DD"
  serviceId: string;
  durationMinutes: number;
  slots: TimeSlot[];
}

// API DTOs
export interface CatalogResponse {
  services: ServiceItem[];
  specialists: Specialist[];
}

export interface CreateAppointmentRequest {
  serviceId: string;
  specialistId: string;     // Specialist ID or "ANY"
  date: string;             // "YYYY-MM-DD"
  startTime: string;        // "HH:mm"
  customerName: string;
  customerPhone: string;    // "09XXXXXXXXX"
  notes?: string;
  source: BookingSource;
}

export interface ConflictErrorResponse {
  error: "ERR_SLOT_TAKEN";
  message: string;
  suggestedSlots: string[]; // Up to 3 alternative open start times
}

export interface UpdateStatusRequest {
  status: BookingStatus;
  customerPhone?: string;   // Mandatory for OPENCLAW_BOT requests
}

// SSE Real-Time Event Types
export type SSEEventType = "BOOKING_CREATED" | "BOOKING_UPDATED" | "DEMO_RESET";

export interface SSEEventPayloadMap {
  BOOKING_CREATED: Appointment;
  BOOKING_UPDATED: {
    referenceCode: string;
    status: BookingStatus;
  };
  DEMO_RESET: {
    timestamp: string;
    servicesCount: number;
    specialistsCount: number;
    appointmentsCount: number;
  };
}
