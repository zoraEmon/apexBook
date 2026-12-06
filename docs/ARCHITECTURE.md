# ApexBook — System Architecture & Design Specification
**Tier 1 Service & Appointment Portal with OpenClaw AI Conversational Agent**

* **Document Version:** 1.0 (Production & Demo Architecture)
* **Standard Timezone & Currency:** `Asia/Manila` (`UTC+8`), Philippine Peso (`₱`)
* **Project Repository:** `apexBook`

---

## 1. Executive Summary & Architecture Drivers

### 1.1 Context & Problem Statement
Service-based Small and Medium Enterprises (SMEs) in the Philippines (e.g., clinics, salons, tutoring centers, fitness studios, consultancies) frequently lose booking opportunities due to fragmented scheduling: walk-in customers or web visitors book via web forms, while social messaging prospects (Messenger, WhatsApp, Telegram) inquire via DMs handled manually by front-desk staff using notebooks or disconnected spreadsheets. This creates:
1. **Double-booking collisions** between chat and web bookings.
2. **Slow response times** during peak hours or after-hours.
3. **High operational friction** with manual schedule management.

### 1.2 System Vision
**ApexBook** provides a unified, zero-friction scheduling engine combining:
* **ApexBook Web Portal:** A responsive React application with a friction-free **Customer Booking View** and an **Admin Calendar Dashboard**.
* **OpenClaw Conversational AI Assistant:** A conversational agent that parses customer intent, queries real-time specialist availability, and confirms bookings directly into the shared state.
* **Unified Atomic Backend:** A lightweight Node/Express and SQLite engine with a dynamic interval overlap engine and Server-Sent Events (SSE) real-time bus.

```mermaid
flowchart LR
    Customer["Web Customer"] -->|Web UI Booking| WebPortal["ApexBook Web Portal"]
    ChatUser["Messaging Customer"] -->|Natural Chat| OpenClaw["OpenClaw AI Assistant"]
    Owner["Business Owner / Staff"] -->|Admin Dashboard| WebPortal
    
    WebPortal -->|REST API + SSE| CoreAPI["ApexBook Core API"]
    OpenClaw -->|REST Tool Calls| CoreAPI
    CoreAPI -->|Atomic Transactions| Database[("SQLite Shared Store")]
```

### 1.3 Core Architectural Drivers & Quality Attributes
* **Zero Double-Bookings (Atomic Concurrency):** Serialized write-locking prevents concurrent multi-channel booking collisions.
* **Sub-1.5s Cross-Channel Synchronization:** Any appointment created, updated, or cancelled through OpenClaw immediately reflects on the web portal without manual page refreshes.
* **Grounding & Zero Hallucinations:** OpenClaw is strictly grounded via deterministic tool execution; it cannot verbalize booking confirmations without a persisted `APX-XXX` reference code from the API.
* **Zero Operational Bloat (Tier 1 Demo Focus):** No complex user authentication/passwords, no payment checkout flows, no external SMS gateways, and no heavy calendar libraries.

---

## 2. System Architecture & Topology

### 2.1 Multi-Tier Architecture Overview
ApexBook is organized as a unified monorepo containing three primary operational tiers:

```mermaid
flowchart TD
    subgraph ClientTier["Client Tier (Browser)"]
        CustomerView["Customer Booking View\n(Catalog, Slot Picker, Receipt)"]
        AdminView["Admin Calendar View\n(KPIs, Source Badges, Status Actions)"]
        ChatSim["OpenClaw Chat Simulator\n(Interactive Demo Client)"]
        SSEListener["SSE Client Listener\n(useSSE Hook)"]
    end

    subgraph ServiceTier["Service Tier (Node.js / Express)"]
        API Router["Express API Router"]
        SlotEngine["Slot & Interval Overlap Engine\n(Boundary & Collision Math)"]
        BookingService["Booking & Concurrency Manager\n(Serialized Mutex & Lock)"]
        EventBroadcaster["Real-time SSE Broadcaster"]
        SeedManager["Dynamic Seed & Reset Service"]
    end

    subgraph OpenClawTier["OpenClaw Agent Tier"]
        AgentRuntime["OpenClaw Runtime / Runner"]
        ToolExecutor["Tool Call Adapter\n(apexbook_* Tools)"]
        PromptGuard["Grounding & Guardrail Prompt"]
    end

    subgraph PersistenceTier["Persistence Tier (SQLite)"]
        SQLiteDB[("SQLite Database (WAL Mode)\nservices | specialists | appointments")]
    end

    CustomerView -->|HTTP REST| API Router
    AdminView -->|HTTP REST| API Router
    ChatSim -->|Invoke Tool Calls| ToolExecutor
    AgentRuntime -->|Execute Tools| ToolExecutor
    ToolExecutor -->|HTTP REST| API Router

    API Router --> BookingService
    BookingService --> SlotEngine
    BookingService --> EventBroadcaster
    BookingService --> SQLiteDB
    SeedManager --> SQLiteDB
    SeedManager --> EventBroadcaster

    EventBroadcaster -.->|SSE Stream /api/events| SSEListener
    SSEListener -.->|Trigger Re-fetch| CustomerView
    SSEListener -.->|Trigger Re-fetch| AdminView
```

### 2.2 Shared-State Synchronization Strategy
To ensure immediate consistency across channels:
1. When OpenClaw or Web creates, updates, or cancels an appointment, `BookingService` commits to SQLite within an exclusive transaction.
2. Upon successful commit, `EventBroadcaster` immediately pushes a Server-Sent Event (`BOOKING_CREATED`, `BOOKING_UPDATED`, or `DEMO_RESET`) to all connected browser clients.
3. The client-side `useSSE` hook receives the event and updates React Query / local cache within `< 1.5s`, causing booked slots to turn disabled and admin KPI counters to update seamlessly.

---

## 3. Data Architecture & Database Schema

### 3.1 Entity Relationship Diagram

```mermaid
erDiagram
    SERVICES ||--o{ SPECIALIST_SERVICES : "qualified for"
    SPECIALISTS ||--o{ SPECIALIST_SERVICES : "has qualification"
    SERVICES ||--o{ APPOINTMENTS : "booked under"
    SPECIALISTS ||--o{ APPOINTMENTS : "assigned to"

    SERVICES {
        string id PK "e.g. srv-01"
        string name "Standard Consultation"
        string category "Consultation | Full Package | Express"
        integer duration_minutes "30 | 60 | 90"
        integer price_php "Rate in PHP"
        string description "Service details"
    }

    SPECIALISTS {
        string id PK "e.g. stf-01"
        string name "Dr. Camille Reyes"
        string role "Lead Specialist"
        string avatar_initials "CR"
        string service_ids_json "JSON array of service IDs"
    }

    APPOINTMENTS {
        string id PK "UUIDv4"
        string reference_code UK "APX-XXX format"
        string service_id FK "References services(id)"
        string specialist_id FK "References specialists(id)"
        string date "YYYY-MM-DD (Asia/Manila)"
        string start_time "HH:mm (24h)"
        string end_time "HH:mm (24h)"
        string customer_name "Customer full name"
        string customer_phone "09XXXXXXXXX"
        string notes "Optional remarks"
        string status "Confirmed | Completed | No-Show | Cancelled"
        string source "WEB_PORTAL | OPENCLAW_BOT"
        string created_at "ISO-8601 UTC timestamp"
    }
```

### 3.2 Relational DDL (SQLite Specification)

```sql
-- Enable Write-Ahead Logging for fast read/write concurrency
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- 1. Services Table
CREATE TABLE IF NOT EXISTS services (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT CHECK(category IN ('Consultation', 'Full Package', 'Express')) NOT NULL,
    duration_minutes INTEGER CHECK(duration_minutes IN (30, 60, 90)) NOT NULL,
    price_php INTEGER CHECK(price_php >= 0) NOT NULL,
    description TEXT NOT NULL
);

-- 2. Specialists Table
CREATE TABLE IF NOT EXISTS specialists (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    avatar_initials TEXT CHECK(length(avatar_initials) = 2) NOT NULL,
    service_ids TEXT NOT NULL -- Stored as JSON string array, e.g. '["srv-01","srv-02"]'
);

-- 3. Appointments Table
CREATE TABLE IF NOT EXISTS appointments (
    id TEXT PRIMARY KEY,
    reference_code TEXT NOT NULL UNIQUE,
    service_id TEXT NOT NULL REFERENCES services(id),
    specialist_id TEXT NOT NULL REFERENCES specialists(id),
    date TEXT NOT NULL, -- YYYY-MM-DD
    start_time TEXT NOT NULL, -- HH:mm (24-hour)
    end_time TEXT NOT NULL, -- HH:mm (24-hour)
    customer_name TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    notes TEXT,
    status TEXT CHECK(status IN ('Confirmed', 'Completed', 'No-Show', 'Cancelled')) DEFAULT 'Confirmed' NOT NULL,
    source TEXT CHECK(source IN ('WEB_PORTAL', 'OPENCLAW_BOT')) NOT NULL,
    created_at TEXT NOT NULL -- ISO-8601 UTC
);

-- Indexes for performance and conflict query lookup
CREATE INDEX IF NOT EXISTS idx_appointments_lookup 
ON appointments(date, specialist_id, status);

CREATE INDEX IF NOT EXISTS idx_appointments_ref 
ON appointments(reference_code);
```

### 3.3 Reference Code Generator (`APX-XXX`)
Every confirmed booking generates an alphanumeric 6-character identifier following the pattern `APX-[A-Z0-9]{3}`:
* **Alphabet:** Uppercase alphanumeric characters excluding visually ambiguous letters (e.g., `0`, `O`, `1`, `I` replaced by unambiguous subset `2-9`, `A-H`, `J-N`, `P-Z`).
* **Uniqueness Enforcement:** An application loop with a DB unique constraint check ensures zero collision probability.

### 3.4 Dynamic Seed Data Specification
To ensure that demos always present realistic, non-stale dates, the seed generator anchors appointments dynamically relative to the current local date in `Asia/Manila` (`TODAY` and `TOMORROW`):

* **Services (4 items):**
  1. `srv-01`: Standard Consultation — 30 mins — `₱500` (Category: Consultation)
  2. `srv-02`: Full Service Package — 60 mins — `₱1,200` (Category: Full Package)
  3. `srv-03`: Priority Express Session — 30 mins — `₱800` (Category: Express)
  4. `srv-04`: Comprehensive Assessment & Plan — 90 mins — `₱2,000` (Category: Consultation)
* **Specialists (3 items):**
  1. `stf-01`: Dr. Camille Reyes (Lead Specialist, Initials: `CR`) — Services: `srv-01`, `srv-02`, `srv-03`, `srv-04`
  2. `stf-02`: Marco Bautista (Senior Associate, Initials: `MB`) — Services: `srv-01`, `srv-02`, `srv-03`
  3. `stf-03`: Bianca Lim (Junior Specialist, Initials: `BL`) — Services: `srv-01`, `srv-03`
* **Pre-seeded Appointments (7 items):**
  * Distributed across `TODAY` and `TOMORROW`.
  * Mix of `WEB_PORTAL` and `OPENCLAW_BOT` sources.
  * Statuses: 5 `Confirmed`, 1 `Completed`, 1 `Cancelled`.
  * Blocks recognizable slots so the slot-picker and Admin Calendar grid immediately show live activity upon initial launch or after `POST /api/demo/reset`.

---

## 4. Algorithmic Engines & Business Logic

### 4.1 Dynamic Slot Calculation & Overlap Rules
Slots are computed on-the-fly to guarantee absolute freshness without stale database cache flags.

1. **Operating Time Boundary:**
   * Business hours: `09:00` ($540$ minutes) to `18:00` ($1080$ minutes).
   * Slot intervals: 30 minutes ($09:00, 09:30, 10:00, \dots, 17:30$).
2. **Closing Boundary Rule:**
   For a service duration $D$ minutes, candidate start time $S_{candidate}$ (in minutes from midnight) is valid if:
   $$S_{candidate} + D \le 1080$$
   *Example:* A 60-minute service can start at `17:00` ($1020 + 60 = 1080$), but cannot start at `17:30` ($1050 + 60 = 1110 > 1080$).
3. **Interval Collision Logic:**
   Active conflicting appointments are records on `date` with `status IN ('Confirmed', 'Completed')`.
   A candidate slot $[S_{new}, E_{new})$ collides with an existing appointment $[S_{old}, E_{old})$ if:
   $$S_{new} < E_{old} \quad \text{AND} \quad E_{new} > S_{old}$$
   If an appointment is `Cancelled` or `No-Show`, it is excluded from collisions, making the slot immediately available.

### 4.2 "Any Available" Specialist Load-Balancing Engine
When a customer or OpenClaw requests `specialistId = "ANY"`:
1. The engine filters all specialists eligible for the service (`specialist.serviceIds.includes(serviceId)`).
2. For each candidate slot, the engine evaluates which eligible specialists have no colliding active booking.
3. If multiple specialists are free at the requested time, the engine assigns the specialist who has the **lowest count of active bookings** on that calendar date.
4. If tied, it deterministically picks by ID order.

### 4.3 Atomic Concurrency Control & Conflict Recovery
To prevent race conditions where a web user and OpenClaw submit the same slot at the exact same millisecond:

```mermaid
sequenceDiagram
    autonumber
    actor WebUser as Customer (Web)
    actor ClawBot as OpenClaw Agent
    participant Lock as Booking Mutex / Tx
    participant DB as SQLite DB
    participant Bus as SSE Broadcaster

    WebUser->>Lock: POST /api/appointments (10:00, stf-01)
    ClawBot->>Lock: POST /api/appointments (10:00, stf-01)
    
    Note over Lock: Request 1 acquires exclusive lock
    Lock->>DB: Check overlap for stf-01 on date
    DB-->>Lock: 0 overlaps found
    Lock->>DB: INSERT appointment (APX-49B)
    Lock->>Bus: Emit BOOKING_CREATED
    Lock-->>WebUser: 201 Created (referenceCode: APX-49B)
    
    Note over Lock: Request 2 executes
    Lock->>DB: Check overlap for stf-01 on date
    DB-->>Lock: 1 overlap found (APX-49B at 10:00)
    Lock-->>ClawBot: 409 Conflict (ERR_SLOT_TAKEN, suggestedSlots: ["10:30", "11:00", "14:00"])
```

* **Serialized Execution:** Node.js mutex (`async-mutex`) wraps the check-and-insert transaction.
* **Deterministic Suggestion:** If collision occurs, `suggestedSlots` calculates up to 3 next available slots for the service on that day so the OpenClaw assistant or web UI can immediately offer instant recovery without additional round trips.

---

## 5. API Contracts & Real-Time Specifications

### 5.1 REST Endpoints

#### 1. Catalog Lookup
* **`GET /api/catalog`**
* **Response (`200 OK`):**
```json
{
  "services": [
    {
      "id": "srv-01",
      "name": "Standard Consultation",
      "category": "Consultation",
      "durationMinutes": 30,
      "pricePhp": 500,
      "description": "One-on-one specialist assessment and treatment plan"
    }
  ],
  "specialists": [
    {
      "id": "stf-01",
      "name": "Dr. Camille Reyes",
      "role": "Lead Specialist",
      "avatarInitials": "CR",
      "serviceIds": ["srv-01", "srv-02", "srv-03", "srv-04"]
    }
  ]
}
```

#### 2. Availability Query
* **`GET /api/availability?date=YYYY-MM-DD&serviceId=srv-02&specialistId=ANY`**
* **Response (`200 OK`):**
```json
{
  "date": "2026-12-01",
  "serviceId": "srv-02",
  "durationMinutes": 60,
  "slots": [
    {
      "startTime": "09:00",
      "endTime": "10:00",
      "available": true,
      "availableSpecialistIds": ["stf-01", "stf-02"]
    },
    {
      "startTime": "09:30",
      "endTime": "10:30",
      "available": false,
      "availableSpecialistIds": []
    }
  ]
}
```

#### 3. Create Appointment
* **`POST /api/appointments`**
* **Request:**
```json
{
  "serviceId": "srv-02",
  "specialistId": "stf-01",
  "date": "2026-12-01",
  "startTime": "10:00",
  "customerName": "Maria Clara Santos",
  "customerPhone": "09171234567",
  "notes": "Prefer morning session",
  "source": "OPENCLAW_BOT"
}
```
* **Success (`201 Created`):**
```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "referenceCode": "APX-84B",
  "serviceId": "srv-02",
  "specialistId": "stf-01",
  "date": "2026-12-01",
  "startTime": "10:00",
  "endTime": "11:00",
  "customerName": "Maria Clara Santos",
  "customerPhone": "09171234567",
  "notes": "Prefer morning session",
  "status": "Confirmed",
  "source": "OPENCLAW_BOT",
  "createdAt": "2026-12-01T02:00:00.000Z"
}
```
* **Conflict (`409 Conflict`):**
```json
{
  "error": "ERR_SLOT_TAKEN",
  "message": "The requested time slot is no longer available.",
  "suggestedSlots": ["11:00", "13:30", "15:00"]
}
```

#### 4. Reference Code Lookup
* **`GET /api/appointments/:referenceCode?phone=09171234567`**
* **Response (`200 OK`):** Returns Appointment object or `404 Not Found`.

#### 5. Status Transition
* **`PATCH /api/appointments/:referenceCode/status`**
* **Optional Headers:**
  * `X-ApexBook-Source: ADMIN_DASHBOARD | WEB_PORTAL | OPENCLAW_BOT`
  * `X-ApexBook-Admin-Key: <server-provisioned ADMIN_API_KEY>` (for server-to-server admin clients; browser AdminView uses the `HttpOnly; SameSite=Strict` cookie issued by `/api/admin/session` so `ADMIN_API_KEY` never enters the client bundle)
* **Request Payload (strict — unknown/deprecated fields such as `isBotRequest` return `422 VALIDATION_FAILED`):**
  `{ "status": "Confirmed" | "Completed" | "No-Show" | "Cancelled", "customerPhone"?: "09171234567", "source"?: "ADMIN_DASHBOARD" | "WEB_PORTAL" | "OPENCLAW_BOT" }`
* **Authorization Rules (Fail-Closed, aligned with SRS §4.5):**
  * Conflicting `X-ApexBook-Source` header vs `body.source` returns `403 FORBIDDEN`.
  * `ADMIN_DASHBOARD` transitions require a verified `HttpOnly` admin session cookie (`/api/admin/session`) or valid `X-ApexBook-Admin-Key` matching the explicitly provisioned server `ADMIN_API_KEY` (`401 UNAUTHORIZED` if missing, invalid, or unconfigured).
  * Omitting `source` and `X-ApexBook-Source` without verified admin authentication fails closed to restricted `WEB_PORTAL` self-service (never `ADMIN_DASHBOARD`).
  * Non-admin / unauthenticated channels (`OPENCLAW_BOT`, `WEB_PORTAL`, or omitted source) may only set `status = "Cancelled"` with a matching `customerPhone` (`403 FORBIDDEN` otherwise).
  * Verified `ADMIN_DASHBOARD` requests may apply any valid status transition (subject to `409 ERR_SLOT_TAKEN` reactivation conflict checks).

#### 6. Admin Session Management
* **`GET /api/admin/session`** — Returns `{ "authenticated": boolean, "configured": boolean }` without exposing `ADMIN_API_KEY`.
* **`POST /api/admin/session`** — Verifies `{ "adminKey": string }` and/or `X-ApexBook-Admin-Key` in constant time against server `ADMIN_API_KEY` (with brute-force throttling returning `429 RATE_LIMITED`), rotates any prior session, and sets an `HttpOnly; SameSite=Strict; Path=/api` session cookie (`401 UNAUTHORIZED` if invalid, conflicting, or unconfigured).
* **`DELETE /api/admin/session`** — Revokes the server-side admin session and clears the cookie.

#### 7. Demo Reset
* **`POST /api/demo/reset`**
* **Response (`200 OK`):** `{ "message": "Demo data reset successfully", "appointmentsCount": 7 }`

### 5.2 Server-Sent Events (SSE) Protocol
* **Endpoint:** `GET /api/events`
* **Headers:** `Content-Type: text/event-stream`, `Cache-Control: no-cache`, `Connection: keep-alive`
* **Event Payloads:**
  ```text
  event: BOOKING_CREATED
  data: {"referenceCode":"APX-84B","date":"2026-12-01","startTime":"10:00","specialistId":"stf-01","source":"OPENCLAW_BOT"}

  event: BOOKING_UPDATED
  data: {"referenceCode":"APX-84B","status":"Cancelled"}

  event: DEMO_RESET
  data: {"timestamp":"2026-12-01T02:05:00.000Z"}
  ```

---

## 6. OpenClaw Conversational Skill Integration

### 6.1 Tool Manifest Specification (JSON Schema)
The OpenClaw runtime uses four deterministic tools:

1. `apexbook_get_catalog`: Fetches service catalog, rates (`₱`), and staff.
2. `apexbook_check_availability`: Checks open slots for a specific date and service.
3. `apexbook_create_booking`: Creates appointment and yields `APX-XXX` code.
4. `apexbook_lookup_or_cancel`: Looks up booking or marks it cancelled.

### 6.2 Prompt Guardrails & Hallucination Prevention
```markdown
You are the ApexBook Booking Assistant. Your primary responsibility is assisting SME clients with booking appointments.
Grounding Rules:
1. ONLY quote services, durations, and rates in ₱ returned by apexbook_get_catalog().
2. NEVER invent or verbalize an appointment confirmation or reference code without an explicit 201 Created from apexbook_create_booking().
3. Mobile numbers must be valid 11-digit Philippine numbers starting with 09 (e.g., 09171234567). Ask customer politely if invalid.
4. Refuse medical or technical diagnoses and discount requests politely.
5. All payments are settled on-site in Philippine Pesos (₱).
```

### 6.3 Integrated Demo Presentation Simulator
To facilitate sales presentations where external messaging setups (WhatsApp/Telegram bots) may be cumbersome to project:
* The web application includes an **Interactive OpenClaw Chat Simulator** in the view switcher.
* Presenters can talk to the agent in one tab, switch to the Admin Calendar in another tab, and watch slots update in real-time.

---

## 7. Frontend User Interface Architecture

### 7.1 View Architecture & Navigation Bar
The top navigation bar provides:
1. **Brand Identity:** ApexBook with active timezone indicator (`Asia/Manila GMT+8`).
2. **1-Click View Switcher:**
   * 📅 `Customer View` (Booking portal for online clients)
   * 📊 `Admin View` (Operations calendar & revenue KPIs)
   * 💬 `OpenClaw Bot View` (Interactive conversational agent simulator)
3. **Demo Action:** **"Reset Demo Data"** button with confirmation feedback.

### 7.2 Customer Booking View
* **Step 1: Service Catalog:** Visual cards with `₱` price badges, duration pill (`30/60/90 mins`), and concise description.
* **Step 2: Specialist & Slot Selection:** Specialist dropdown/avatar selector, date selector (Today, Tomorrow, Pick Date), and dynamic 30-minute slot matrix.
  * Booked/colliding slots are rendered disabled with clear strikethrough/gray status.
* **Step 3: Customer Details Form:** Inputs for Customer Name, Philippine Mobile (`09XXXXXXXXX`), and Optional Notes.
* **Step 4: Confirmation Receipt:** Card displaying `APX-XXX` code, QR placeholder, service summary, specialist name, date/time, and pay-on-site notice.

### 7.3 Admin Calendar Dashboard
* **KPI Metrics Ribbon:**
  * Total Bookings
  * Confirmed Count
  * Completed Count
  * Projected Revenue (`₱`) — dynamically computed:
    $$\sum (\text{Confirmed} + \text{Completed}) \times \text{price\_php}$$
* **Channel Attribution:** Visual badges distinguishing `Web Portal` (blue) and `OpenClaw AI` (purple).
* **Schedule Timeline Grid:** Clean, responsive Tailwind CSS grid displaying hours (`09:00` - `18:00`) across specialists.
* **Inline Status Actions:** Quick dropdown/buttons to mark `Completed`, `No-Show`, or `Cancelled`. Cancelling triggers immediate slot liberation.

---

## 8. Monorepo Structure & Implementation Layout

```text
apexBook/
├── package.json                 # Workspace root scripts (dev, build, start)
├── tsconfig.json                # Base TypeScript configuration
├── docs/                        # Specifications & Architecture
│   ├── ARCHITECTURE.md          # This System Architecture Document
│   ├── BRS.md                   # Business Requirements Specification
│   ├── PRD.md                   # Product Requirements Document
│   └── SRS.md                   # Software Requirements Specification
├── shared/                      # Shared types & validation
│   └── types.ts                 # ServiceItem, Specialist, Appointment, API DTOs
├── server/                      # Node.js + Express Backend
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── index.ts             # Server entry point & SSE setup
│       ├── db/
│       │   ├── schema.sql       # SQLite DDL
│       │   ├── database.ts      # better-sqlite3 connection manager
│       │   └── seeder.ts        # Dynamic seed generator (Asia/Manila)
│       ├── services/
│       │   ├── slotEngine.ts    # Overlap calculation, boundary check, "ANY" balancer
│       │   ├── bookingService.ts# Concurrency lock, transactions, validations
│       │   └── eventBus.ts      # Server-Sent Events broadcaster
│       └── routes/
│           ├── catalog.ts       # GET /api/catalog
│           ├── availability.ts  # GET /api/availability
│           ├── appointments.ts  # POST, GET, PATCH /api/appointments
│           ├── events.ts        # GET /api/events (SSE)
│           └── demo.ts          # POST /api/demo/reset
├── client/                      # React + Vite + Tailwind Frontend
│   ├── package.json
│   ├── vite.config.ts
│   ├── tailwind.config.js
│   └── src/
│       ├── App.tsx              # Top view switcher & global state
│       ├── components/
│       │   ├── Navbar.tsx       # View switcher & Demo Reset button
│       │   ├── CustomerView/    # Service selection, slot picker, receipt modal
│       │   ├── AdminView/       # KPI cards, calendar schedule timeline, status controls
│       │   └── ChatSimulator/   # OpenClaw interactive conversational widget
│       ├── hooks/
│       │   └── useSSE.ts        # Real-time event listener
│       └── api/
│           └── client.ts        # Typed API bridge
└── openclaw/                    # OpenClaw Agent Manifest & Guardrails
    ├── skill.json               # OpenClaw tool definitions & schemas
    ├── prompts/
    │   └── system.md            # System prompt & anti-hallucination rules
    └── adapter.ts               # Local tool execution runtime adapter
```

---

## 9. Non-Functional Verification & Testing Strategy

| ID | Test Target | Verification Method | Pass Criteria |
| :--- | :--- | :--- | :--- |
| **TC-01** | **Concurrency Lock** | Run automated script launching 10 concurrent POST requests for `stf-01` at `10:00` on the same date. | Exactly 1 request receives `201 Created`; 9 receive `409 Conflict` with `suggestedSlots`. |
| **TC-02** | **SSE Latency** | Trigger booking via OpenClaw endpoint while Web Customer View is open. Measure time until slot turns disabled. | Latency $< 1.5$ seconds without page refresh. |
| **TC-03** | **Boundary Enforcement** | Request a 90-minute service (`srv-04`) starting at `17:00` or `17:30`. | Endpoint returns `400 Bad Request` (`ERR_EXCEEDS_OPERATING_HOURS`). |
| **TC-04** | **Phone Sanitization** | Submit booking with non-PH phone (e.g., `12345` or `08123456789`). | API rejects with `422 Unprocessable Entity`; OpenClaw prompts for `09XXXXXXXXX`. |
| **TC-05** | **Dynamic Reset Idempotency** | Call `POST /api/demo/reset` consecutively 3 times. | Data state restores to 4 services, 3 specialists, and 7 valid appointments cleanly. |
