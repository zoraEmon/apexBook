# AI Agent Directives & Coding Guidelines for ApexBook

> **CRITICAL MANDATORY INSTRUCTION:**
> **EVERY AI AGENT WORKING ON THIS REPOSITORY MUST THOROUGHLY COMMENT EVERY PIECE OF CODE GENERATED OR MODIFIED.**
> Under NO circumstances should code be generated without clear, informative, and structured comments.

---

## 1. Mandatory Code Commenting Rules

Whenever writing, modifying, generating, or refactoring code across any file in this repository (`.ts`, `.tsx`, `.js`, `.jsx`, `.sql`, `.sh`, `.json`, etc.), you **MUST** adhere to the following commenting requirements:

### A. File / Module Header Comments
Every file must start with a descriptive header explaining:
- The purpose and responsibility of the file.
- How it fits into the ApexBook architecture (e.g., Server API, Client UI component, Shared type, or OpenClaw tool bridge).
- Key dependencies, assumptions, or standards (e.g., Timezone `Asia/Manila`, Currency `₱`).

```typescript
/**
 * @file AppointmentService.ts
 * @description Core service handling atomic slot reservation and booking state mutations.
 * Coordinates with SQLite transaction locks to prevent double-booking between Web and OpenClaw.
 * 
 * Target Timezone: Asia/Manila (UTC+8)
 * Currency: PHP (₱)
 */
```

### B. Functions, Methods & Classes (JSDoc / TSDoc)
Every function, method, class, and constructor must have standard JSDoc/TSDoc annotations:
- High-level explanation of what the function accomplishes and why.
- `@param` describing each parameter, its expected format, and constraints (e.g., 11-digit PH mobile number `09XXXXXXXXX`).
- `@returns` describing the return structure or resolved Promise.
- `@throws` describing any errors or HTTP exception types thrown.

```typescript
/**
 * Atomically locks and books an appointment slot for a customer.
 *
 * Validates that the specialist is free, the requested slot is within working hours,
 * and executes within a SQLite transaction to ensure zero double-booking races.
 *
 * @param {BookingRequest} request - Booking payload containing serviceId, specialistId, slot, and customer details.
 * @returns {Promise<BookingConfirmation>} Newly confirmed booking with 6-character code (APX-XXX).
 * @throws {ConflictError} If the slot was locked by another transaction (web or bot).
 * @throws {ValidationError} If mobile number or required fields fail validation.
 */
export async function createBooking(request: BookingRequest): Promise<BookingConfirmation> {
  // ...
}
```

### C. Types, Interfaces & Schemas
Every interface, type alias, enum, and schema must have:
- Interface-level summary of what data entity it represents.
- Field-level comments explaining each property, units (e.g., duration in minutes, price in `₱`), validation constraints, and nullability.

```typescript
/**
 * Represents an offered service catalog item.
 */
export interface ServiceItem {
  /** Unique primary key identifier (e.g., 'srv_haircut_01') */
  id: string;

  /** Human-readable service name */
  name: string;

  /** Service duration in minutes (e.g., 30, 60, 90) */
  durationMinutes: number;

  /** On-site rate in Philippine Pesos (₱) */
  pricePhp: number;

  /** Brief customer-facing description of the service */
  description: string;
}
```

### D. Inline Line-by-Line & Block Comments
Every function body or logical block must include inline comments explaining:
- **Decision branches & conditionals:** Why this check exists, what condition is being handled, and edge cases.
- **Data transformations:** What format data is converted from and into.
- **Database queries & transactions:** The intent of SQL queries, locking behavior, and rollbacks.
- **State mutations & side effects:** In React components, why an effect triggers or what state transition is happening.

```typescript
// Validate customer Philippine mobile phone format (09XXXXXXXXX - 11 digits)
if (!PH_PHONE_REGEX.test(request.customerPhone)) {
  // Reject early to prevent malformed customer records in the database
  throw new ValidationError('Invalid Philippine phone number. Must start with 09 and contain 11 digits.');
}

// Begin atomic SQLite transaction to prevent race conditions with OpenClaw bot
const executeTransaction = db.transaction(() => {
  // 1. Verify slot is still open at this exact millisecond
  const existing = findSlotQuery.get(request.specialistId, request.startTime);
  if (existing) {
    // Slot was taken while customer was filling out form; rollback and notify
    throw new ConflictError('Selected time slot is no longer available.');
  }

  // 2. Insert new appointment record
  insertBookingQuery.run(/* ... */);

  // 3. Emit real-time Server-Sent Event (SSE) to update web calendar and dashboard
  sseBroadcaster.emit('SLOT_LOCKED', { specialistId: request.specialistId, slot: request.startTime });
});
```

### E. Frontend Components & Hooks
React components (`client/src/`) must detail:
- Component responsibility and props contract.
- User interactions handled (clicks, inputs, form submissions).
- Visual feedback states (loading, disabled slots, success confirmation card).

---

## 2. Project Architecture & Context

ApexBook is a unified **Tier 1 Service & Appointment Portal** integrated with an **OpenClaw** conversational AI bot, specifically tailored for Philippine service-based SMEs (clinics, salons, tutoring centers, gyms, repair shops).

### Single Source of Truth
- Web bookings and OpenClaw chat bookings write to the **exact same SQLite database**.
- Double bookings across web and chat are strictly prevented using transactions and mutex locks.
- Real-time calendar synchronization is achieved via Server-Sent Events (SSE).

### Core Specification References
Always consult the specification files in `docs/` before making architectural decisions:
- [`docs/BRS.md`](file:///home/zoraemon/programming/personal/apexBook/docs/BRS.md) — Business Requirements Specification (personas, workflows, value proposition).
- [`docs/PRD.md`](file:///home/zoraemon/programming/personal/apexBook/docs/PRD.md) — Product Requirements Document (features, UI specifications, Philippine locale).
- [`docs/SRS.md`](file:///home/zoraemon/programming/personal/apexBook/docs/SRS.md) — Software Requirements Specification (API schemas, SSE events, database schema).
- [`docs/ARCHITECTURE.md`](file:///home/zoraemon/programming/personal/apexBook/docs/ARCHITECTURE.md) — High-level architecture, module breakdown, and data flows.
- [`docs/DOCKER_GUIDE.md`](file:///home/zoraemon/programming/personal/apexBook/docs/DOCKER_GUIDE.md) — Containerization & local setup instructions.
- [`docs/GIT_WORKFLOW.md`](file:///home/zoraemon/programming/personal/apexBook/docs/GIT_WORKFLOW.md) — Git branching, commit conventions, and release flow.

---

## 3. Technology Stack & Directory Structure

```text
apexBook/
├── docs/                 # System documentation & specifications (BRS, PRD, SRS, etc.)
├── shared/               # Shared TypeScript types, validation schemas, and constants
│   └── src/              # Exported models shared between server and client
├── server/               # Express + TypeScript backend API
│   ├── src/
│   │   ├── controllers/  # HTTP route handlers (API endpoints)
│   │   ├── services/     # Business logic, schedule calculation, atomic locking
│   │   ├── db/           # SQLite database schema, migrations, queries (better-sqlite3)
│   │   └── sse/          # Server-Sent Events real-time event bus
├── client/               # React + Vite + Tailwind CSS frontend
│   └── src/
│       ├── components/   # UI components (Customer View, Admin Dashboard)
│       ├── hooks/        # Custom hooks (SSE listeners, schedule queries)
│       └── services/     # API client functions communicating with server
└── openclaw/             # OpenClaw Bot integration definitions
    ├── skill.json        # OpenClaw tool and action schemas
    └── prompts/          # System prompts for natural language booking conversation
```

---

## 4. Engineering & Safety Guidelines

1. **Locale & Formatting:**
   - Always display prices in Philippine Pesos with symbol `₱` (e.g., `₱500.00`).
   - Timezone is strictly `Asia/Manila` (`UTC+8`). Always calculate slot boundaries in this timezone.
   - Mobile numbers must be validated as 11-digit Philippine mobile format (`09XXXXXXXXX`).
   - Reference codes must follow the `APX-XXX` alphanumeric uppercase format.

2. **TypeScript Strictness:**
   - Do NOT use `any`. Always define strict TypeScript interfaces or import shared models from `@apexbook/shared`.
   - Ensure all builds pass without type errors (`npm run build`).

3. **Concurrency & Atomicity:**
   - Always wrap slot reservations in database transactions.
   - Never allow a race condition where a web customer and an OpenClaw user grab the same specialist slot simultaneously.

4. **Self-Consistency:**
   - Keep comments in sync when modifying existing functions.
   - Never remove comments during refactorings.
