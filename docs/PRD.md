# Product Requirements Document (PRD)
## ApexBook — Tier 1 Service & Appointment Portal + OpenClaw AI Assistant

* **Product Name:** ApexBook (Portfolio Demo #1)
* **Target Verticals:** Clinics, salons, tutoring centers, gyms, repair shops, and consultation-based SMEs
* **Currency & Locale:** Philippine Peso (`₱`), `Asia/Manila` (`UTC+8`)
* **System Scope:** React Web Portal (`Customer View` + `Admin View`), lightweight Node/SQLite Core API Bridge, and OpenClaw Conversational Booking Skill

---

## 1. Product Overview & Value Proposition
ApexBook demonstrates a complete **Tier 1 SME Digitization Package**. It eliminates manual notebook/DM scheduling by uniting a clean customer-facing web booking portal, an automated **OpenClaw** conversational chat assistant, and a real-time owner operations dashboard onto a single synchronized schedule.

---

## 2. Core User Workflows

### Workflow A: Web Customer Booking (`Customer Booking View`)
1. **Service Selection:** Customer browses the service catalog showing name, duration (`30`/`60`/`90` mins), and on-site rate (`₱`).
2. **Specialist & Live Slot Selection:** Customer chooses a qualified specialist (or `"Any Available"`) and selects a date (`Today` or upcoming dates). Open 30-minute time slots are dynamically computed; slots already booked via web or OpenClaw are visually disabled in real time.
3. **Details & Instant Confirmation:** Customer submits their full name, 11-digit Philippine mobile number (`09XXXXXXXXX`), and optional notes.
4. **Reference Receipt:** System atomically locks the slot and displays a confirmation card with a unique 6-character code (`APX-XXX`).

### Workflow B: Conversational Customer Booking (`OpenClaw Bot`)
1. **Natural Inquiry:** Customer messages OpenClaw (e.g., *"How much is a full package and who's free tomorrow morning?"*).
2. **Grounded Lookup:** OpenClaw invokes `apexbook_get_catalog` and `apexbook_check_availability` against the live API.
3. **Frictionless Booking / Cancellation:** Once the customer provides their name and `09XX` mobile number, OpenClaw calls `apexbook_create_booking`, confirms the `APX-XXX` code, and blocks the slot on the web portal immediately. Customers can also look up or cancel bookings using their `APX-XXX` code + phone number.

### Workflow C: Business Owner Schedule Management (`Admin Calendar View`)
1. **1-Click Role Switch:** Presenter or owner toggles from `Customer View` to `Admin View` in the top navigation bar without needing a login screen.
2. **Live KPI & Channel Attribution:** Owner views daily/weekly bookings, live revenue metrics (`₱`), and source badges distinguishing `Web Portal` bookings from `OpenClaw AI` bookings.
3. **1-Click Status Actions:** Owner updates appointments (`Confirmed` → `Completed`, `No-Show`, or `Cancelled`). Cancelling immediately frees the time slot across both channels.
4. **Demo Reset:** Clicking **"Reset Demo Data"** restores the original seed catalog and sample schedule across both the web app and OpenClaw.

---

## 3. Exact Data Entities

```ts
export interface ServiceItem {
  id: string;               // e.g., "srv-01"
  name: string;             // e.g., "Standard Consultation"
  category: "Consultation" | "Full Package" | "Express";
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
  referenceCode: string;    // "APX-XXX"
  serviceId: string;
  specialistId: string;
  date: string;             // "YYYY-MM-DD" (Asia/Manila)
  startTime: string;        // "HH:mm" (24h, e.g., "09:30")
  endTime: string;          // Derived: startTime + durationMinutes
  customerName: string;
  customerPhone: string;    // "09XXXXXXXXX"
  notes?: string;
  status: BookingStatus;
  source: BookingSource;
  createdAt: string;        // ISO-8601
}
```

---

## 4. Seed Data Specification
On initial boot or `POST /api/demo/reset`, populate:
* **Services (4 items):**
  1. `Standard Consultation` — 30 mins — `₱500`
  2. `Full Service Package` — 60 mins — `₱1,200`
  3. `Priority Express Session` — 30 mins — `₱800`
  4. `Comprehensive Assessment & Plan` — 90 mins — `₱2,000`
* **Specialists (3 items):**
  1. `Dr. Camille Reyes` (Lead Specialist — all 4 services)
  2. `Marco Bautista` (Senior Associate — Services 1, 2, 3)
  3. `Bianca Lim` (Junior Specialist — Services 1, 3)
* **Sample Appointments (7 items):** Pre-seeded across `Today` and `Tomorrow` (including a mix of `WEB_PORTAL` and `OPENCLAW_BOT` sources, and `Confirmed`/`Completed` statuses) so the Admin Dashboard and slot-blocker are immediately active during demos.

---

## 5. Explicit Non-Goals (AI Guardrails — DO NOT BUILD)
To keep this Tier 1 system fast, reliable, and free of bloat, the AI **must not** generate:
1. **No Authentication / Login Flows:** No sign-up forms, passwords, JWTs, or OAuth screens. Role switching uses the 1-click Demo Toggle.
2. **No Payment Gateways or Checkout Flows:** No GCash, Maya, PayMongo, Stripe, or QR upload widgets. All `₱` rates are displayed as pay-on-site estimates.
3. **No Automated SMS/Email Cron Engines:** No Twilio, Semaphore, or Resend background jobs. Confirmations occur synchronously in the Web UI and OpenClaw chat.
4. **No Multi-Branch or Inventory/POS Features:** Single-location appointment scheduling only; no retail product carts or stock counters.
5. **No Heavy Calendar Libraries:** Do not install `FullCalendar` or `react-big-calendar`. Build a clean, responsive Tailwind CSS schedule grid and list view.

---

## 6. Acceptance Criteria (Definition of Done)
* [x] **Cross-Channel Slot Sync:** Booking a slot via OpenClaw immediately grays out that slot in the open Web Customer View and displays it in Admin View with an `OpenClaw AI` badge within `< 1.5s`.
* [x] **Zero Double-Bookings:** Concurrent booking attempts from Web and OpenClaw for the same specialist and overlapping time window result in one `APX-XXX` confirmation and one conflict recovery suggestion.
* [x] **Dynamic Slot Release:** Marking an appointment `Cancelled` in Admin View (or cancelling via OpenClaw) immediately re-opens that time slot for new bookings.
* [x] **Live Revenue Calculation:** Admin KPI cards dynamically recalculate daily revenue (`₱`) and booking counts when statuses change (`Cancelled` and `No-Show` excluded from revenue).
* [x] **1-Click Demo Reset:** Resetting demo data restores the exact 4 services, 3 specialists, and 7 seed appointments cleanly.