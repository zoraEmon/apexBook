# Software Requirements Specification (SRS)
## ApexBook — Tier 1 Service & Appointment Portal with OpenClaw AI Agent

* **Document Version:** 1.0 (Production / Demo Architecture)
* **Timezone & Currency Standard:** `Asia/Manila` (`UTC+8`), Philippine Peso (`₱`)
* **Target System:** Unified RESTful Scheduling Engine + React Web Portal + OpenClaw Conversational Skill Bridge

---

## 1. System Architecture & Shared-State Topology

To allow both the **ApexBook Web Portal** and an external **OpenClaw** conversational agent to read and mutate the exact same appointment schedule without race conditions or browser-storage isolation, the system employs a lightweight, atomic **Node.js + SQLite (or Mutex-Locked In-Memory Store)** backend bridge.

```text
┌─────────────────────────────┐         ┌──────────────────────────────┐
│   ApexBook Web Portal       │         │   OpenClaw Agent Runtime     │
│ (React + Vite + Tailwind)   │         │ (Skill / Tool Executor)      │
│ • Customer Booking View     │         │ • Natural Language Intent    │
│ • Admin Calendar Dashboard  │         │ • Tool Schema Validation     │
└──────────────┬──────────────┘         └──────────────┬───────────────┘
               │ HTTP REST + SSE                       │ HTTP REST (Tool Calls)
               └───────────────────┬───────────────────┘
                                   ▼
                 ┌───────────────────────────────────┐
                 │   ApexBook Core API (Node/Express)│
                 │  • Atomic Slot Lock & Validation  │
                 │  • Interval Overlap Engine        │
                 │  • Real-Time Event Broadcaster    │
                 │  • SQLite / Seeded State Store    │
                 └───────────────────────────────────┘
```

---

## 2. Core Data Models & Persistence Schema

### 2.1 `services` Entity
Defines the bookable catalog items.
| Column / Field | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `id` | `string` | `PRIMARY KEY` | Unique slug (e.g., `"srv-01"`) |
| `name` | `string` | `NOT NULL` | Display title (e.g., `"Standard Consultation"`) |
| `category` | `string` | `NOT NULL` | `"Consultation"` \| `"Full Package"` \| `"Express"` |
| `duration_minutes` | `integer` | `NOT NULL, % 30 == 0` | Slot duration (`30`, `60`, or `90`) |
| `price_php` | `integer` | `NOT NULL, >= 0` | On-site payable rate in Philippine Pesos (`₱`) |
| `description` | `string` | `NOT NULL` | Concise 1-sentence service description |

### 2.2 `specialists` Entity
Defines staff members and their service eligibility mappings.
| Column / Field | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `id` | `string` | `PRIMARY KEY` | Unique slug (e.g., `"stf-01"`) |
| `name` | `string` | `NOT NULL` | Specialist full name (e.g., `"Dr. Camille Reyes"`) |
| `role` | `string` | `NOT NULL` | Role title (e.g., `"Lead Specialist"`) |
| `avatar_initials` | `string` | `LENGTH == 2` | Two-letter monogram for UI badges |
| `service_ids` | `string[]` | `NOT NULL` | Array of permitted `services.id` values |

### 2.3 `appointments` Entity
Defines individual booked time blocks across both channels.
| Column / Field | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `id` | `string` | `PRIMARY KEY (UUIDv4)` | Internal database primary key |
| `reference_code` | `string` | `UNIQUE, NOT NULL` | Public booking ID formatted as `APX-[A-Z0-9]{3}` |
| `service_id` | `string` | `FOREIGN KEY -> services.id` | Selected service ID |
| `specialist_id` | `string` | `FOREIGN KEY -> specialists.id` | Assigned specialist ID |
| `date` | `string` | `YYYY-MM-DD, NOT NULL` | Booking date in `Asia/Manila` |
| `start_time` | `string` | `HH:mm (24h), NOT NULL` | Start timestamp (e.g., `"09:30"`) |
| `end_time` | `string` | `HH:mm (24h), NOT NULL` | Computed: `start_time + duration_minutes` |
| `customer_name` | `string` | `NOT NULL` | Normalized title-case customer name |
| `customer_phone` | `string` | `NOT NULL` | Validated PH mobile (`09XXXXXXXXX`) |
| `notes` | `string` | `NULLABLE` | Optional customer instructions (max 200 chars) |
| `status` | `enum` | `DEFAULT 'Confirmed'` | `'Confirmed' \| 'Completed' \| 'No-Show' \| 'Cancelled'` |
| `source` | `enum` | `NOT NULL` | `'WEB_PORTAL' \| 'OPENCLAW_BOT'` |
| `created_at` | `string` | `ISO-8601, NOT NULL` | UTC creation timestamp |

---

## 3. Core Algorithmic & Functional Requirements

### FR-01: Dynamic Interval Overlap & Slot Generation Engine
The system shall compute open time slots dynamically rather than storing static slot flags:
1. **Operating Window:** Business hours operate from `09:00` ($540\text{ mins}$) to `18:00` ($1080\text{ mins}$) in $30\text{-minute}$ intervals.
2. **Closing Boundary Rule:** For a service with duration $D$ (in minutes), a candidate start time $S_{\text{new}}$ (in minutes from midnight) is valid if and only if:
   $$S_{\text{new}} + D \le 1080$$
   *(Example: A $60\text{-minute}$ service cannot start at `17:30` because $1050 + 60 = 1110 > 1080$.)*
3. **Interval Collision Rule:** Let active appointments be all records matching `specialist_id` and `date` where `status IN ('Confirmed', 'Completed')`. A candidate booking $[S_{\text{new}}, E_{\text{new}})$ overlaps an existing booking $[S_{\text{old}}, E_{\text{old}})$ if and only if:
   $$S_{\text{new}} < E_{\text{old}} \quad \text{AND} \quad E_{\text{new}} > S_{\text{old}}$$
4. **"Any Available" Load-Balanced Assignment:** When a user or OpenClaw requests `specialistId = "ANY"`, the engine evaluates availability across all specialists eligible for `serviceId` and assigns the available specialist with the **lowest active booking count** on that `date`.

### FR-02: Atomic Concurrency Control (Anti-Double-Booking)
* **Serialized Write Lock:** All `POST /api/appointments` requests must acquire an exclusive write lock (e.g., SQLite `BEGIN IMMEDIATE` transaction or Node.js async mutex) before re-evaluating FR-01 and inserting the row.
* **Deterministic Conflict Recovery:** If two channels attempt to book the same slot concurrently, the losing transaction must abort cleanly with HTTP `409 Conflict` (`ERR_SLOT_TAKEN`) and return up to `3` nearest open `startTime` strings on that date so OpenClaw can immediately offer alternatives.

### FR-03: Specialist Qualification Enforcement
* The API must validate `specialist.service_ids.includes(serviceId)` prior to slot calculation or insertion. Violations must return HTTP `422 Unprocessable Entity` (`ERR_SPECIALIST_INELIGIBLE`).

### FR-04: Real-Time Cross-Channel Synchronization
* The backend must expose a Server-Sent Events endpoint (`GET /api/events`) emitting `BOOKING_CREATED`, `BOOKING_UPDATED`, and `DEMO_RESET` payloads.
* The ApexBook Web Portal must listen to this stream so appointments created or cancelled via OpenClaw immediately update the Customer slot picker and Admin Calendar View (displaying an **`OpenClaw AI`** source badge) within `< 1.5s` without requiring a manual page reload.

---

## 4. REST API Contract Specification

### 4.1 `GET /api/catalog`
Returns the full list of `services` and `specialists`.
* **Response (`200 OK`):** `{ "services": ServiceItem[], "specialists": Specialist[] }`

### 4.2 `GET /api/availability`
* **Query Parameters:** `date` (`YYYY-MM-DD`, required), `serviceId` (required), `specialistId` (optional; defaults to `"ANY"`).
* **Response (`200 OK`):**
```json
{
  "date": "2026-12-01",
  "serviceId": "srv-02",
  "durationMinutes": 60,
  "slots": [
    { "startTime": "09:00", "endTime": "10:00", "available": true, "availableSpecialistIds": ["stf-01", "stf-02"] },
    { "startTime": "09:30", "endTime": "10:30", "available": false, "availableSpecialistIds": [] }
  ]
}
```

### 4.3 `POST /api/appointments`
* **Request Payload:**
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
* **Success (`201 Created`):** Returns the persisted `Appointment` object including generated `referenceCode` (e.g., `"APX-84B"`).
* **Conflict (`409 Conflict`):**
```json
{
  "error": "ERR_SLOT_TAKEN",
  "message": "The requested time slot is no longer available.",
  "suggestedSlots": ["11:00", "13:30", "15:00"]
}
```

### 4.4 `GET /api/appointments/:referenceCode`
Retrieves booking details for status checks. When queried via OpenClaw, requires `?phone=09XXXXXXXXX` verification.

### 4.5 `PATCH /api/appointments/:referenceCode/status`
* **Optional Headers:**
  * `X-ApexBook-Source: ADMIN_DASHBOARD | WEB_PORTAL | OPENCLAW_BOT`
  * `X-ApexBook-Admin-Key: <server-provisioned ADMIN_API_KEY>` (for non-browser server-to-server admin clients; browser AdminView instead authenticates via an `HttpOnly; SameSite=Strict` session cookie issued by `POST /api/admin/session` so `ADMIN_API_KEY` is never exposed in the client bundle)
* **Request Payload (strict — unknown/deprecated fields such as `isBotRequest` are rejected with `422 VALIDATION_FAILED`):**
  `{ "status": "Confirmed" | "Completed" | "No-Show" | "Cancelled", "customerPhone"?: "09171234567", "source"?: "ADMIN_DASHBOARD" | "WEB_PORTAL" | "OPENCLAW_BOT" }`
* **Business Rules (Fail-Closed Authorization):**
  * `ADMIN_API_KEY` must be explicitly provisioned on the server; there is no hardcoded default key, and an unconfigured key fails closed across all environments.
  * If both `X-ApexBook-Source` and `body.source` are supplied and disagree, the server rejects the request with HTTP `403 FORBIDDEN`.
  * `ADMIN_DASHBOARD` privileges are granted **only** when the request carries a valid server-issued `HttpOnly` admin session cookie (`apexbook_admin_session`) or a valid `X-ApexBook-Admin-Key` header verified via constant-time comparison (`crypto.timingSafeEqual`).
  * Claiming `ADMIN_DASHBOARD` (via header or body) without a verified admin session/key, or supplying an invalid `X-ApexBook-Admin-Key` header, is rejected with HTTP `401 UNAUTHORIZED`.
  * When `X-ApexBook-Source` and `body.source` are omitted by an unauthenticated caller, the server **fails closed** to restricted non-admin self-service (`WEB_PORTAL`), never `ADMIN_DASHBOARD`.
  * Server-verified `ADMIN_DASHBOARD` requests may transition freely across all valid statuses (subject to `409 ERR_SLOT_TAKEN` reactivation conflict checks).
  * Non-admin or unauthenticated requests (`OPENCLAW_BOT`, `WEB_PORTAL`, or omitted source) may only set `status = "Cancelled"` and must match the stored `customerPhone` (`403 FORBIDDEN` otherwise), even if the browser also holds an admin session cookie.

### 4.5.1 `GET / POST / DELETE /api/admin/session`
Manages server-side opaque `HttpOnly; SameSite=Strict` admin sessions for the Web Portal AdminView without exposing `ADMIN_API_KEY` to browser JavaScript:
* `GET /api/admin/session` — Returns `{ "authenticated": boolean, "configured": boolean }` (`200 OK`).
* `POST /api/admin/session` — Accepts `{ "adminKey": string }` and/or `X-ApexBook-Admin-Key` (when both are sent, both must match), verifies against `process.env.ADMIN_API_KEY` in constant time with sliding-window brute-force throttling (`429 RATE_LIMITED`), rotates any prior session, and sets an `HttpOnly; SameSite=Strict; Path=/api` session cookie (`200 OK`, or `401 UNAUTHORIZED` on missing/invalid/conflicting/unconfigured key).
* `DELETE /api/admin/session` — Revokes the server-side session token and expires the cookie (`200 OK`).

### 4.6 `POST /api/demo/reset`
Atomically clears the `appointments` table, re-seeds the 4 default services, 3 specialists, and 7 sample appointments distributed across `TODAY` and `TOMORROW`, and broadcasts `DEMO_RESET`.

---

## 5. OpenClaw Agent Tooling & Behavioral Guardrails

### 5.1 Registered OpenClaw Tool Manifest
1. **`apexbook_get_catalog()`**
   * Maps to `GET /api/catalog`. Used whenever a user asks about services, durations, rates (`₱`), or specialists.
2. **`apexbook_check_availability(date, service_id, specialist_id?)`**
   * Maps to `GET /api/availability`. Resolves relative terms (*"today"*, *"tomorrow"*, *"next Monday"*) to `YYYY-MM-DD` in `Asia/Manila` prior to invocation.
3. **`apexbook_create_booking(service_id, specialist_id, date, start_time, customer_name, customer_phone, notes?)`**
   * Maps to `POST /api/appointments` with `source: "OPENCLAW_BOT"`.
4. **`apexbook_lookup_or_cancel(action, reference_code, customer_phone)`**
   * Maps to `GET /api/appointments/:referenceCode` or `PATCH /api/appointments/:referenceCode/status` (`status: "Cancelled"`).

### 5.2 Strict Agent Safety & Grounding Rules
* **Zero Hallucinated Confirmations:** OpenClaw must **never** generate or state an `APX-XXX` reference code unless `apexbook_create_booking` explicitly returns HTTP `201 Created`.
* **Phone Validation Prompting:** If a customer provides an invalid Philippine mobile number (must match `/^09\d{9}$/` after stripping spaces/hyphens), OpenClaw must politely ask for a valid 11-digit `09XX` number before calling `apexbook_create_booking`.
* **Explicit Scope Refusal:** OpenClaw must refuse requests for medical/technical advice, custom price discounts, or online payment links, stating clearly that rates in `₱` are settled on-site upon arrival.

---

## 6. Non-Functional Requirements & Verification Matrix

| Req ID | Category | Requirement Specification | Automated / Manual Verification Criteria |
| :--- | :--- | :--- | :--- |
| **NFR-01** | **Concurrency** | Zero double-bookings under simultaneous multi-channel writes | Fire 10 parallel `POST /api/appointments` calls for identical `specialistId`, `date`, and `startTime`; assert 1 `201` response and 9 `409` responses. |
| **NFR-02** | **Latency** | Cross-channel UI synchronization under `1.5 seconds` | Book a slot via OpenClaw; verify the slot disables in the open Customer Web View and appears in Admin View within `1.5s`. |
| **NFR-03** | **Validation** | Strict boundary and payload sanitization | Attempt to book a `90-min` service at `17:00`, an ineligible specialist, or a past date; verify HTTP `400`/`422` rejection. |
| **NFR-04** | **Idempotency** | Clean demo state restoration | Call `POST /api/demo/reset` twice consecutively; verify identical seed row counts and zero duplicate reference codes. |