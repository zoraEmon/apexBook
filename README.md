# ApexBook

> **Tier 1 Service & Appointment Portal with OpenClaw AI Conversational Agent**
> Standard Locale: `Asia/Manila` (`UTC+8`) | Currency: Philippine Peso (`₱`)

ApexBook is a unified appointment scheduling platform designed for Philippine service-based SMEs (clinics, salons, tutoring centers, gyms, repair shops, and consultancies). It bridges a responsive web booking portal with an OpenClaw conversational AI assistant on top of a synchronized SQLite shared state to eliminate double-bookings and DM scheduling friction.

---

## Documentation Index

Comprehensive documentation is organized under the [`docs/`](./docs/) directory:

- [**BRS.md** (`docs/BRS.md`)](./docs/BRS.md): **Business Requirements Specification** — Business objectives, target personas, operational workflows, and success metrics.
- [**PRD.md** (`docs/PRD.md`)](./docs/PRD.md): **Product Requirements Document** — Feature scope, user stories, customer booking view, admin dashboard, and Philippine localization standards.
- [**SRS.md** (`docs/SRS.md`)](./docs/SRS.md): **Software Requirements Specification** — System architecture, RESTful API endpoints, SSE real-time events, database schema, and tool schemas.
- [**ARCHITECTURE.md** (`docs/ARCHITECTURE.md`)](./docs/ARCHITECTURE.md): **System Architecture & Design** — Multi-tier topology, shared-state concurrency model, and sequence diagrams.
- [**DOCKER_GUIDE.md** (`docs/DOCKER_GUIDE.md`)](./docs/DOCKER_GUIDE.md): **Containerization & Deployment Guide** — Docker Compose configuration and production setups.
- [**GIT_WORKFLOW.md** (`docs/GIT_WORKFLOW.md`)](./docs/GIT_WORKFLOW.md): **Git Workflow & Standards** — Branching model, commit message conventions, and PR workflow.

---

## AI Agent Directives & Coding Guidelines

All AI coding assistants (including Gemini, Antigravity, Claude, and Cursor) working in this repository must strictly adhere to:
- [**GEMINI.md**](./GEMINI.md) / [**AGENTS.md**](./AGENTS.md):
  - **MANDATORY**: Every line/block of generated or modified code **must be thoroughly commented** (file headers, JSDoc/TSDoc on functions/types, inline logic explanations).
  - TypeScript strictness (no `any`).
  - Atomic database transactions to ensure zero double-booking races.
  - Strict adherence to `Asia/Manila` timezone and `₱` currency.

---

## Repository Structure

```text
apexBook/
├── docs/                 # Documentation (BRS, PRD, SRS, ARCHITECTURE, DOCKER, GIT)
├── shared/               # Shared TypeScript models, contracts, and constants
├── server/               # Express + TypeScript backend API with SQLite (better-sqlite3)
├── client/               # React + Vite + Tailwind CSS frontend application
├── openclaw/             # OpenClaw Bot skill definitions, tools, and system prompts
├── GEMINI.md             # AI Agent rules & mandatory code commenting instructions
├── AGENTS.md             # AI Agent conventions
├── docker-compose.yml    # Multi-container orchestration
└── package.json          # Root npm workspace configuration
```

---

## Quick Start

### Prerequisites
- Node.js >= 18
- npm >= 9

### Installation
```bash
# Install dependencies across all workspaces
npm install
```

### Environment Setup (Admin Dashboard)
Admin status transitions fail closed until a server-only `ADMIN_API_KEY` is provisioned:
- **Local development (`npm run dev`):** copy [`server/.env.example`](./server/.env.example) to `server/.env` and set `ADMIN_API_KEY` (e.g., `openssl rand -hex 32`).
- **Docker Compose (`docker compose up`):** copy [`.env.example`](./.env.example) to `.env` in the repository root and set `ADMIN_API_KEY` (see [`docs/DOCKER_GUIDE.md`](./docs/DOCKER_GUIDE.md)).

### Development
```bash
# Run both server and client concurrently
npm run dev

# Or run separately
npm run dev:server
npm run dev:client
```

### Build & Test
```bash
npm run build
npm run test
```
