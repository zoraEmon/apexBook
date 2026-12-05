# 📋 ApexBook — Project Kanban & Detailed User Stories

> **Repository:** `apexBook`  
> **Branch:** `feat/tier1-web-portal-and-tests` (per [`docs/GIT_WORKFLOW.md`](docs/GIT_WORKFLOW.md))  
> **Standards:** `Asia/Manila` (`UTC+8`) • Philippine Peso (`₱`) • Phone `09XXXXXXXXX` • Reference `APX-XXX`  
> **Specifications:** [`docs/BRS.md`](docs/BRS.md) • [`docs/PRD.md`](docs/PRD.md) • [`docs/SRS.md`](docs/SRS.md) • [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) • [`GEMINI.md`](GEMINI.md)

---

## 📊 Live Board Status

```text
┌────────────────────┐     ┌────────────────────┐     ┌────────────────────┐     ┌────────────────────┐
│    📋 BACKLOG      │     │   🟡 IN PROGRESS   │     │   🧪 QA / REVIEW   │     │      ✅ DONE       │
│                    │ ──▶ │                    │ ──▶ │                    │ ──▶ │                    │
│  (All Tier 1 MVP   │     │   (All Tier 1 MVP  │     │  (Build & 5/5 QA   │     │  Milestones M1–M7  │
│   Tasks Complete)  │     │    Tasks Complete) │     │   Tests Passed)    │     │    (100% Done)     │
└────────────────────┘     └────────────────────┘     └────────────────────┘     └────────────────────┘
```

| Milestone | Epic / Scope | Status | Verification Evidence |
| :--- | :--- | :--- | :--- |
| **M1** | Monorepo Scaffold, Docs, DB Schema & Skill Manifest | ✅ Done | Commit `fd102e8` (`shared`, `server`, `client`, `openclaw`, `docs/`) |
| **M2** | Shared Types & Backend API Hardening (FR-01–FR-04, NFR-03) | ✅ Done | `ERR_SPECIALIST_INELIGIBLE`, `ERR_PAST_DATE`, `BEGIN IMMEDIATE`, zero `any` |
| **M3** | Automated Verification Suite (`TC-01` – `TC-05`) | ✅ Done | `npm run test` PASS (5/5 tests: concurrency, SSE <1.5s, boundaries, phone, idempotency) |
| **M4** | OpenClaw Tool Adapter & Client Core (`useSSE`, `Navbar`) | ✅ Done | `openclaw/adapter.ts`, typed API client, live SSE badge, Demo Reset |
| **M5** | Customer Booking Portal (`CustomerView`) | ✅ Done | Catalog, live slot matrix, conflict recovery, `APX-XXX` receipt, lookup/cancel |
| **M6** | Admin Calendar Dashboard (`AdminView`) | ✅ Done | Live `₱` KPIs, Tailwind specialist timeline grid, channel badges, status actions |
| **M7** | OpenClaw AI Bot Simulator & End-to-End QA | ✅ Done | Grounded 4-tool chat simulator, tool traces, `npm run build` & `npm run test` PASS |

---

## 🚀 Milestones, Tasks & Detailed User Stories

### 🏁 Milestone 1: Monorepo Scaffold, Docs & Initial API Bridge
*Goal: Establish npm workspaces monorepo, core specifications, SQLite schema/seeder, Express routes, and OpenClaw skill manifest.*

- [x] **Task 1.1: Monorepo Workspace & Specifications**
  - **User Story:** *As a* developer joining ApexBook, *I want* a structured npm workspaces monorepo (`shared`, `server`, `client`, `openclaw`) backed by BRS, PRD, SRS, Architecture, Docker, and Git Workflow docs, *so that* every implementation decision is grounded in clear requirements.
  - **Acceptance Criteria:**
    - **Given** the repository root, **When** inspecting workspaces and `docs/`, **Then** `shared`, `server`, `client`, `openclaw`, `GEMINI.md`, `AGENTS.md`, and all 6 spec docs exist and compile.
- [x] **Task 1.2: SQLite Schema, Seeder & Initial REST/SSE Routes**
  - **User Story:** *As the* ApexBook backend, *I want* SQLite WAL tables (`services`, `specialists`, `appointments`), a dynamic `Asia/Manila` seeder (4 services, 3 specialists, 7 sample appointments), and Express REST + SSE endpoints, *so that* both Web and OpenClaw share a single source of truth.
  - **Acceptance Criteria:**
    - **Given** a fresh server start, **When** `services` is empty, **Then** SQLite auto-seeds 4 services, 3 specialists, and 7 sample appointments anchored to Manila `TODAY` and `TOMORROW`.

---

### 🛡️ Milestone 2: Shared Types & Backend API Hardening (FR-01–FR-04, NFR-03)
*Goal: Close all SRS/Architecture compliance gaps, enforce strict TypeScript (zero `any`), and fulfill mandatory code commenting per `GEMINI.md`.*

- [x] **Task 2.1: Shared Error Contracts & TSDoc Alignment (`shared/src/index.ts`)**
  - **User Story:** *As a* full-stack engineer consuming `@apexbook/shared`, *I want* typed API error codes (`ERR_SLOT_TAKEN`, `ERR_SPECIALIST_INELIGIBLE`, `ERR_EXCEEDS_OPERATING_HOURS`, `ERR_PAST_DATE`, `ERR_INVALID_SLOT_INTERVAL`) and complete TSDoc annotations, *so that* client and server handle every domain error with compile-time safety.
  - **Acceptance Criteria:**
    - **Given** `@apexbook/shared` is built (`npm run build --workspace=shared`), **When** imported in `server` and `client`, **Then** all domain interfaces, DTOs, SSE payloads, and error response shapes are strictly typed and documented.
- [x] **Task 2.2: Specialist Eligibility, Past-Date & Boundary Enforcement (`slotEngine.ts`, `bookingService.ts`, `availability.ts`)**
  - **User Story:** *As the* ApexBook Core API, *I want* to validate specialist service eligibility (`FR-03`), reject past Manila calendar dates (`NFR-03`), verify 30-minute start intervals, and enforce the `18:00` closing boundary (`TC-03`), *so that* invalid web or OpenClaw requests fail fast with deterministic HTTP status codes.
  - **Acceptance Criteria:**
    - **Given** an ineligible specialist (`stf-03` for `srv-04`), **When** calling `GET /api/availability` or `POST /api/appointments`, **Then** the server returns `422` with `error: "ERR_SPECIALIST_INELIGIBLE"`.
    - **Given** a `90`-minute service (`srv-04`) at `17:00` or `17:30`, **When** calling `POST /api/appointments`, **Then** the server returns `400` with `error: "ERR_EXCEEDS_OPERATING_HOURS"`.
    - **Given** a date earlier than Manila `TODAY` or an elapsed start time on Manila `TODAY`, **When** calling `POST /api/appointments`, **Then** the server returns `400` with `error: "ERR_PAST_DATE"` or `"ERR_PAST_TIME"` (and `GET /api/availability` marks past slots `available: false`).
    - **Given** a `startTime` not aligned to 30-minute increments (e.g. `09:15`), **When** calling `POST /api/appointments`, **Then** the server returns `400` with `error: "ERR_INVALID_SLOT_INTERVAL"`.
- [x] **Task 2.3: Atomic SQLite Transactions, SSE Heartbeat & Strict Typing (`server/src/`)**
  - **User Story:** *As a* system architect ensuring zero double-bookings and reliable real-time updates, *I want* slot checks + inserts and status updates wrapped in serialized SQLite `BEGIN IMMEDIATE` transactions, a 25-second SSE heartbeat, case-insensitive `APX-XXX` lookup normalization, and zero `any` types with full `GEMINI.md` comments, *so that* concurrent multi-channel writes remain atomic and browser SSE connections never silently drop.
  - **Acceptance Criteria:**
    - **Given** simultaneous booking writes, **When** `BookingService.createBooking` runs, **Then** `async-mutex` + `db.transaction(...).immediate()` guarantees only one booking succeeds per overlapping specialist slot.
    - **Given** an idle `GET /api/events` stream, **When** 25s elapse, **Then** the server writes `: heartbeat\n\n` and cleans up the timer on client disconnect.
    - **Given** `createApp()` exported from `server/src/index.ts`, **When** imported by automated tests, **Then** tests can spin up an isolated HTTP server without port collisions.

---

### 🧪 Milestone 3: Automated Verification Suite (`TC-01` – `TC-05`)
*Goal: Implement automated tests covering every SRS Section 6 NFR and Architecture Section 9 Test Case.*

- [x] **Task 3.1: Concurrency Lock Test (`TC-01` / `NFR-01`)**
  - **User Story:** *As a* QA engineer validating multi-channel safety, *I want* an automated test firing 10 parallel `POST /api/appointments` requests for the same specialist, date, and slot, *so that* zero double-booking races are proven mathematically on every run.
  - **Acceptance Criteria:**
    - **Given** 10 simultaneous requests for `stf-01` on `TOMORROW` at `10:00`, **When** all promises settle, **Then** exactly 1 returns `201 Created` (`APX-XXX`) and 9 return `409 Conflict` (`ERR_SLOT_TAKEN`) with non-empty `suggestedSlots`.
- [x] **Task 3.2: SSE Sync Latency & Dynamic Slot Release Test (`TC-02` / `NFR-02`)**
  - **User Story:** *As a* QA engineer verifying cross-channel synchronization, *I want* an automated test opening an SSE stream, booking via `OPENCLAW_BOT`, and cancelling via status update, *so that* `< 1.5s` event delivery and immediate slot re-opening are verified.
  - **Acceptance Criteria:**
    - **Given** an active `GET /api/events` stream, **When** a booking is created and subsequently cancelled, **Then** `BOOKING_CREATED` and `BOOKING_UPDATED` arrive in `< 1500ms` and `GET /api/availability` flips the slot from `available: false` back to `available: true`.
- [x] **Task 3.3: Boundary, Eligibility, Load-Balancing, Phone & Reset Idempotency Tests (`TC-03` – `TC-05`)**
  - **User Story:** *As a* QA engineer verifying domain rules, *I want* automated tests for closing boundaries, specialist eligibility, past-date rejection, `"ANY"` load-balancing, PH phone validation, OpenClaw cancellation security, and 3x consecutive Demo Reset idempotency, *so that* regressions are caught immediately via `npm run test`.
  - **Acceptance Criteria:**
    - **Given** `npm run test` is executed, **When** `TC-01` through `TC-05` run against an isolated temp SQLite DB, **Then** every assertion passes with exit code `0`.

---

### 🔌 Milestone 4: OpenClaw Tool Adapter & Client Core (`openclaw/`, `client/`)
*Goal: Build the deterministic OpenClaw runtime adapter, Manila/PHP formatting helpers, typed API client, `useSSE` hook, and global `Navbar`.*

- [x] **Task 4.1: OpenClaw Deterministic Tool Adapter (`openclaw/adapter.ts`)**
  - **User Story:** *As an* OpenClaw runtime integrator, *I want* a typed TypeScript tool adapter executing all 4 tools in `openclaw/skill.json` against the ApexBook REST API, *so that* conversational agents invoke real endpoints with structured `{ toolName, statusCode, ok, data, error }` results.
  - **Acceptance Criteria:**
    - **Given** `executeOpenClawTool(toolName, args, baseUrl)`, **When** invoked for `apexbook_get_catalog`, `apexbook_check_availability`, `apexbook_create_booking`, or `apexbook_lookup_or_cancel`, **Then** it calls the corresponding REST route (setting `source: "OPENCLAW_BOT"` and `X-ApexBook-Source: OPENCLAW_BOT`) and returns a typed trace envelope.
- [x] **Task 4.2: Client Formatting Utilities & Typed API Bridge (`client/src/utils/format.ts`, `client/src/api/client.ts`)**
  - **User Story:** *As a* frontend developer, *I want* `Asia/Manila` date/time utilities, `₱` currency formatters, PH mobile validation regex, and a typed API client with structured `ApiError` parsing, *so that* all views display consistent Philippine locale formatting and handle `409`/`422`/`400` errors gracefully.
  - **Acceptance Criteria:**
    - **Given** any price, date, or time slot, **When** formatted via `utils/format.ts`, **Then** prices render as `₱1,200`, dates anchor to `Asia/Manila`, and `ApiError` preserves `statusCode`, `error`, `message`, and `suggestedSlots`.
- [x] **Task 4.3: Real-Time SSE Hook & Global Navigation Shell (`useSSE.ts`, `Navbar.tsx`)**
  - **User Story:** *As a* System Presenter or SME Owner, *I want* a persistent `useSSE` hook and top `Navbar` displaying the 1-click view switcher (`Customer View`, `Admin View`, `OpenClaw AI Bot`), `Asia/Manila (UTC+8)` indicator, live SSE status pill, and 1-click **"Reset Demo Data"** button, *so that* I can switch personas seamlessly and see live sync health at all times.
  - **Acceptance Criteria:**
    - **Given** the app is open, **When** `BOOKING_CREATED`, `BOOKING_UPDATED`, or `DEMO_RESET` fires on `/api/events`, **Then** `useSSE` notifies subscribers within `< 1.5s`, updates the `Live Sync` indicator, and **"Reset Demo Data"** cleanly resets state across all views.

---

### 📅 Milestone 5: Customer Booking Portal (`CustomerView`)
*Goal: Deliver the complete 4-step Web Customer booking workflow with real-time slot locking, conflict recovery, receipt card, and self-service lookup/cancel.*

- [x] **Task 5.1: Service Catalog Selector (`ServiceCatalog.tsx`)**
  - **User Story:** *As a* Web Customer, *I want* to browse services with category badges, durations (`30`/`60`/`90` mins), on-site `₱` rates, and concise descriptions, *so that* I can pick the right service before viewing schedules.
  - **Acceptance Criteria:**
    - **Given** catalog data loads, **When** a customer clicks a service card, **Then** it highlights as active, filters Step 2 to eligible specialists, and triggers an immediate availability fetch.
- [x] **Task 5.2: Specialist, Manila Date & Live 30-Minute Slot Matrix (`SlotPicker.tsx`)**
  - **User Story:** *As a* Web Customer, *I want* to choose an eligible specialist (or `"Any Available"`), pick `Today`, `Tomorrow`, or a future Manila date, and select an open 30-minute time slot that updates live when another channel books, *so that* I never waste time picking an already-taken slot.
  - **Acceptance Criteria:**
    - **Given** a service and date are chosen, **When** availability renders, **Then** open slots are selectable (`HH:mm – HH:mm`) while booked slots are disabled with gray/strikethrough styling; incoming SSE `BOOKING_CREATED` events disable newly taken slots within `< 1.5s` and alert the user if their highlighted slot was just taken.
- [x] **Task 5.3: Validated Customer Form & Conflict Recovery (`BookingForm.tsx`)**
  - **User Story:** *As a* Web Customer finalizing my appointment, *I want* live validation for my name, 11-digit PH mobile (`09XXXXXXXXX`), and 200-char notes — plus 1-click alternative slot buttons if a `409 Conflict` race occurs, *so that* I can complete booking smoothly without retyping my details.
  - **Acceptance Criteria:**
    - **Given** invalid mobile input (not `/^09\d{9}$/`), **When** submitting, **Then** inline validation prevents submission and guides the `09XXXXXXXXX` format.
    - **Given** a `409 ERR_SLOT_TAKEN` response with `suggestedSlots`, **When** displayed, **Then** clicking any suggested time chip selects that slot so the customer can re-submit in 1 click.
- [x] **Task 5.4: Confirmation Receipt Card & Self-Service Lookup/Cancel (`BookingReceipt.tsx`, `BookingLookupModal.tsx`)**
  - **User Story:** *As a* Web Customer with a confirmed booking, *I want* an instant receipt card showing my `APX-XXX` reference code, assigned specialist, Manila schedule, and pay-on-site `₱` notice — plus a self-service lookup/cancel modal verified by `APX-XXX` + mobile number, *so that* I can save my reference or cancel without calling the business.
  - **Acceptance Criteria:**
    - **Given** a `201 Created` booking, **When** `BookingReceipt` renders, **Then** it displays the `APX-XXX` code with a Copy button, full booking summary, pay-on-site notice, and **"Book Another Appointment"** action.
    - **Given** a customer opens **"Check / Cancel Booking"**, **When** submitting valid `APX-XXX` + `09XXXXXXXXX`, **Then** it shows live booking status and allows cancelling a `Confirmed` booking, immediately releasing the slot via SSE.

---

### 📊 Milestone 6: Admin Calendar Dashboard (`AdminView`)
*Goal: Deliver the Business Owner operations dashboard with dynamic `₱` KPIs, Tailwind specialist timeline grid, channel attribution, and 1-click status updates.*

- [x] **Task 6.1: Live KPI Metrics & Channel Attribution Ribbon (`KpiRibbon.tsx`)**
  - **User Story:** *As a* Business Owner, *I want* live KPI cards for Total Bookings, Confirmed, Completed, and Projected Revenue (`₱`), plus `Web Portal` vs. `OpenClaw AI` counts, *so that* I can track daily revenue and AI bot capture in real time.
  - **Acceptance Criteria:**
    - **Given** appointments in the selected date filter, **When** KPIs calculate, **Then** Projected Revenue equals $\sum (\text{Confirmed} + \text{Completed}) \times \text{pricePhp}$ (excluding `Cancelled` and `No-Show`) and recalculates instantaneously on any status change or SSE event.
- [x] **Task 6.2: Pure Tailwind Specialist Schedule Timeline Grid (`ScheduleGrid.tsx`)**
  - **User Story:** *As a* Business Owner, *I want* a responsive `09:00`–`18:00` schedule grid across all 3 specialists built with pure Tailwind CSS (no heavy calendar libraries), *so that* I can visually scan daily bookings, multi-slot durations (`30`/`60`/`90` mins), and open gaps.
  - **Acceptance Criteria:**
    - **Given** a date (`Today`, `Tomorrow`, or custom date) is selected, **When** rendering the grid, **Then** active appointments (`Confirmed`/`Completed`) span their exact 30-min row height under their assigned specialist column with `Web Portal` (blue) or `OpenClaw AI` (purple) badges; `Cancelled`/`No-Show` slots appear open.
- [x] **Task 6.3: Filterable Appointment List & 1-Click Status Actions (`AppointmentList.tsx`, `AdminView.tsx`)**
  - **User Story:** *As a* Business Owner / Staff member, *I want* to filter bookings by date, channel (`All`, `Web Portal`, `OpenClaw AI`), or status and update any appointment (`Completed`, `No-Show`, `Cancelled`, `Confirmed`) in 1 click, *so that* check-ins stay current and cancellations immediately free up slots across Web and OpenClaw.
  - **Acceptance Criteria:**
    - **Given** any appointment row, **When** clicking **Complete**, **No-Show**, or **Cancel**, **Then** `PATCH /api/appointments/:ref/status` updates SQLite, refreshes KPIs & grid, and broadcasts `BOOKING_UPDATED` via SSE.

---

### 💬 Milestone 7: OpenClaw Conversational AI Bot Simulator & Final QA (`ChatSimulator`, `App.tsx`)
*Goal: Deliver the grounded interactive OpenClaw chat simulator with live tool traces, integrate all 3 views in `App.tsx`, and pass full build + test verification.*

- [x] **Task 7.1: Grounded OpenClaw Conversational Engine (`openclawEngine.ts`)**
  - **User Story:** *As a* Chat Customer messaging OpenClaw, *I want* to ask about services/rates, check specialist availability for relative dates (*"today"*, *"tomorrow"*), book appointments in 3–4 turns, recover from slot conflicts, and look up or cancel bookings — with strict anti-hallucination, PH phone validation, and scope-refusal guardrails, *so that* chat bookings are 100% accurate and synchronized with the web portal.
  - **Acceptance Criteria:**
    - **Given** any chat prompt, **When** the engine responds, **Then** it ONLY cites catalog items from `apexbook_get_catalog`, NEVER outputs an `APX-XXX` code without HTTP `201` from `apexbook_create_booking`, prompts for `09XXXXXXXXX` on invalid phones, offers `suggestedSlots` on `409 Conflict`, and politely refuses medical/technical advice, discounts, or online payment links.
- [x] **Task 7.2: Interactive Chat Simulator UI & App Integration (`ChatSimulator.tsx`, `App.tsx`)**
  - **User Story:** *As a* System Presenter demonstrating ApexBook live, *I want* an interactive OpenClaw chat view with quick-prompt demo chips, clickable quick replies, and expandable Tool Call Trace badges (`toolName`, HTTP status, payload) wired into `App.tsx`, *so that* I can prove deterministic zero-hallucination tool execution and live cross-tab sync during client demos.
  - **Acceptance Criteria:**
    - **Given** a booking or cancellation completes in `ChatSimulator`, **When** switching to `Customer View` or `Admin View`, **Then** the slot is already disabled/released and appears in Admin View with an `OpenClaw AI` badge within `< 1.5s`.
- [x] **Task 7.3: Full Monorepo Build, Automated Tests & PRD Acceptance Sign-Off**
  - **User Story:** *As a* release engineer preparing the Tier 1 demo milestone, *I want* `npm run build` and `npm run test` to pass with zero warnings/errors and all `PRD.md` & `KANBAN.md` checklists updated, *so that* the feature branch `feat/tier1-web-portal-and-tests` is ready for review and merge.
  - **Acceptance Criteria:**
    - **Given** `npm run build` and `npm run test` run at the monorepo root, **When** both finish, **Then** all workspaces (`shared`, `server`, `client`) compile cleanly and all `TC-01`–`TC-05` tests pass.
