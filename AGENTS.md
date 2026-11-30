<!-- Include root rules -->
# AI Agent Directives & Coding Guidelines for ApexBook

Please refer to and strictly follow [GEMINI.md](./GEMINI.md).

> **MANDATORY DIRECTIVE:**
> **EVERY AI AGENT WORKING ON THIS REPOSITORY MUST THOROUGHLY COMMENT EVERY PIECE OF CODE GENERATED OR MODIFIED.**
> Under NO circumstances should code be generated without clear, informative, and structured comments.

### Key Rules Summary:
1. **Comment Every Code Block:**
   - File/module header with role and architecture context.
   - JSDoc/TSDoc on all functions, methods, parameters (`@param`), return types (`@returns`), and exceptions (`@throws`).
   - Detailed property comments on interfaces and types.
   - Inline line-by-line / block comments explaining decision branches, data transformations, and transactions.
2. **Consult Core Documentation:**
   - [`docs/BRS.md`](./docs/BRS.md) (Business Requirements Specification)
   - [`docs/PRD.md`](./docs/PRD.md) (Product Requirements Document)
   - [`docs/SRS.md`](./docs/SRS.md) (Software Requirements Specification)
   - [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) (System Architecture)
   - [`docs/DOCKER_GUIDE.md`](./docs/DOCKER_GUIDE.md) (Docker Guide)
   - [`docs/GIT_WORKFLOW.md`](./docs/GIT_WORKFLOW.md) (Git Workflow)
3. **Locale & Standards:**
   - Timezone: `Asia/Manila` (`UTC+8`)
   - Currency: Philippine Peso (`₱`)
   - Customer phone format: `09XXXXXXXXX` (11 digits)
   - Booking reference code: `APX-XXX`
4. **Code Quality:**
   - Strict TypeScript (no `any`).
   - SQLite transactions for slot bookings (prevent double-booking races between Web & OpenClaw).
   - Real-time updates via SSE.
