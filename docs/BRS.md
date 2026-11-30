# BRS.md — Business Requirements Specification: ApexBook + OpenClaw Bot Integration

## 1. Document Control & Purpose
* **Project Name:** ApexBook (Tier 1 Service & Appointment Portal) with OpenClaw Conversational Agent
* **Document Type:** Business Requirements Specification (BRS)
* **Purpose:** Define the business objectives, operational workflows, functional boundaries, and success metrics for integrating an **OpenClaw** AI booking assistant with the **ApexBook** appointment scheduling system.
* **Target Audience:** Service-based SMEs (clinics, salons, tutoring centers, gyms, repair shops, consultancies) seeking automated 24/7 appointment capture via messaging channels alongside a web portal.

---

## 2. Business Objectives & Value Proposition
1. **Zero-Friction Booking Capture:** Allow customers to inquire about services, check real-time specialist availability, and book appointments directly through natural chat (via OpenClaw) without needing to navigate a web form.
2. **Single Source of Truth:** Synchronize chat-based bookings and web-portal bookings onto one unified schedule so double-bookings never occur across channels.
3. **Reduced Front-Desk Overhead:** Automate repetitive customer questions (service rates in `₱`, duration, specialist availability, and booking status checks) while giving the business owner a 1-click dashboard to manage daily operations.
4. **Live Client Pitch Readiness:** Provide a seamless demo environment where prospective SME clients can test both the web portal and the OpenClaw chat assistant against the exact same live schedule.

---

## 3. Stakeholders & User Personas

| Persona | Role | Primary Goal | Interaction Channel |
| :--- | :--- | :--- | :--- |
| **Walk-in / Web Customer** | End-user booking online | Browse services/rates, pick an open slot visually, and get a reference code. | ApexBook Web Portal (`Customer View`) |
| **Chat Customer** | End-user booking via messaging | Ask questions naturally, check open slots, and book/cancel via chat. | OpenClaw Bot (Chat Interface / Messaging App) |
| **Business Owner / Staff** | Operations & Schedule Manager | View daily/weekly bookings, update statuses (`Confirmed`, `Completed`, `No-Show`), and track daily `₱` revenue. | ApexBook Web Dashboard (`Admin View`) |
| **System Presenter** | Sales / Developer Demoing | Switch between Customer Web View, Admin View, and OpenClaw Chat seamlessly and reset demo state. | ApexBook Demo Wrapper + OpenClaw |

---

## 4. Core Business Requirements

### BR-01: Unified Service & Specialist Catalog
* Both the ApexBook web portal and the OpenClaw bot must read from the exact same `ServiceItem` and `Specialist` catalog.
* When a customer asks OpenClaw *"How much is a full package?"* or *"Who is available tomorrow?"*, the bot must ground its answers strictly in the structured catalog data (no hallucinated services, durations, or `₱` prices).

### BR-02: Real-Time Availability & Conflict Prevention
* A time slot booked through OpenClaw must immediately become unavailable on the ApexBook web portal, and vice versa.
* OpenClaw must validate specialist eligibility (`specialist.serviceIds`) and slot duration (`durationMinutes`) before confirming any booking.

### BR-03: Conversational Booking & Lookup Flows (OpenClaw Scope)
OpenClaw must support four core business intents via structured tool/skill calls:
1. **Catalog Inquiry (`get_services`):** List available services, durations, `₱` rates, and qualified specialists.
2. **Availability Check (`check_availability`):** Return open time slots for a requested date, service, and optional specialist.
3. **Create Appointment (`create_booking`):** Collect required fields (`serviceId`, `specialistId`, `date`, `startTime`, `customerName`, `customerPhone`), generate a unique `APX-XXX` reference code, and write the booking to the shared store.
4. **Check / Cancel Appointment (`get_booking_status` / `cancel_booking`):** Allow customers to look up or cancel an existing appointment using their `APX-XXX` reference code + phone number, immediately releasing the time slot.

### BR-04: Owner Schedule & Revenue Visibility
* The Owner Dashboard must display all appointments regardless of booking source (`Web Portal` vs. `OpenClaw Bot`), tagged with a subtle source badge so the owner sees how many bookings the AI bot captured.
* KPI metrics (Total Bookings, Confirmed, Completed, Projected Revenue in `₱`) must automatically reflect bookings created or cancelled through OpenClaw.

### BR-05: Demo State Control
* The system must support a 1-click **"Reset Demo Data"** operation that restores the default seed catalog and sample appointments across both the web UI and the OpenClaw backend state.

---

## 5. Business Rules & Operational Constraints
* **Currency & Pricing:** All monetary values must be displayed in Philippine Pesos (`₱`) as on-site payable estimates.
* **Operating Hours:** Default bookable window is `09:00` to `18:00` in 30-minute intervals; bookings cannot extend past closing time.
* **Reference Code Standard:** Every confirmed booking must generate a unique 6-character identifier formatted as `APX-XXX` (e.g., `APX-49B`).
* **Anti-Hallucination Rule:** OpenClaw is strictly prohibited from confirming a booking verbally unless the underlying `create_booking` tool returns a success payload with a persisted `referenceCode`.
* **Human Escalation Rule:** If a customer asks for custom pricing, medical/technical diagnosis, or refunds outside standard slots, OpenClaw must politely decline and direct them to contact the business directly.

---

## 6. Out of Scope (Explicit Exclusions)
To maintain a lean, reliable Tier 1 system without scope creep:
1. **No Online Payment Processing:** No GCash, Maya, PayMongo, or credit card checkout flows inside the web portal or chat bot.
2. **No Outbound Reminder Blast Engine:** No automated SMS/email cron jobs (customers receive instant on-screen or in-chat confirmation only).
3. **No Multi-Branch Routing:** Single-location schedule only.
4. **No Inventory / Product Cart:** Service time-slot appointments only; no retail SKU deductions.
5. **No End-User Account Passwords:** Customers identify bookings via `APX-XXX` reference code and mobile number; demo admin access uses the 1-click role toggle.

---

## 7. Key Performance & Acceptance Metrics (Demo & Pilot KPIs)
* **Booking Accuracy:** 100% of OpenClaw-created bookings match valid `serviceId`, `specialistId`, and non-overlapping `startTime`/`endTime` rules.
* **Cross-Channel Sync Latency:** `< 2 seconds` between a booking confirmation in OpenClaw and the slot appearing blocked in the ApexBook web portal.
* **Conversational Turn Efficiency:** A customer can complete a booking in OpenClaw within **3 to 4 conversational turns**.
* **Zero Ghost Bookings:** 0% occurrence of OpenClaw outputting a reference code that does not exist in the Admin Calendar View.