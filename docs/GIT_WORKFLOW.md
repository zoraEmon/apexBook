# ApexBook Git & Monorepo Workflow Guide

* **Project:** ApexBook (Tier 1 SME Scheduling Portal + OpenClaw Bot)
* **Repository Architecture:** npm Workspaces Monorepo (`shared`, `server`, `client`, `openclaw`)
* **Default Branch:** `main`

---

## 1. Branching Strategy

We follow a lightweight **GitHub Flow / Trunk-Based Feature Branch** workflow:

```mermaid
gitGraph
   commit id: "Initial Scaffold"
   branch feat/concurrency-engine
   checkout feat/concurrency-engine
   commit id: "feat(server): slotEngine overlap calculation"
   commit id: "test(server): concurrency test script"
   checkout main
   merge feat/concurrency-engine
   branch feat/customer-booking-ui
   checkout feat/customer-booking-ui
   commit id: "feat(client): service list and slot picker"
   checkout main
   merge feat/customer-booking-ui
   commit id: "tag: v1.0.0-tier1-demo" tag: "v1.0.0"
```

### Branch Naming Conventions
Always create branches off `main` with descriptive, prefixed names:

| Branch Type | Format | Example | Purpose |
| :--- | :--- | :--- | :--- |
| **Feature** | `feat/<short-description>` | `feat/admin-kpi-cards` | New capabilities or UI views |
| **Bug Fix** | `fix/<short-description>` | `fix/slot-overlap-boundary` | Correcting logic or runtime bugs |
| **Refactor** | `refactor/<short-description>` | `refactor/sse-reconnection` | Code restructuring without behavior changes |
| **Documentation** | `docs/<short-description>` | `docs/openclaw-manifest` | Spec, README, and architectural updates |
| **Chore / Infra** | `chore/<short-description>` | `chore/docker-compose-setup` | Tooling, dependencies, or Docker changes |

---

## 2. Commit Message Standard (Conventional Commits)

Commit messages must follow the [Conventional Commits](https://www.conventionalcommits.org/) specification:

```text
<type>(<scope>): <short imperative summary>

[optional body explaining 'why' and context]

[optional footer(s), e.g. BREAKING CHANGE or issue refs]
```

### Valid Types:
* `feat`: A new feature for the user or API.
* `fix`: A bug fix.
* `docs`: Documentation changes only.
* `refactor`: A code change that neither fixes a bug nor adds a feature.
* `perf`: A code change that improves performance.
* `test`: Adding missing tests or correcting existing tests.
* `chore`: Updating build tasks, package manager configs, dockerfiles, etc.

### Valid Scopes:
* `shared`: Shared TypeScript domain types and DTOs.
* `server`: Express API, slotEngine, bookingService, or SQLite DB.
* `client`: React UI views, Tailwind styles, or custom hooks.
* `openclaw`: Skill manifest, prompts, and agent tooling.
* `docker`: Dockerfiles, compose specs, and container networking.
* `root`: Top-level package scripts and repository config.

### Commit Examples:
```bash
# Good examples:
git commit -m "feat(server): implement atomic mutex lock for booking transactions"
git commit -m "fix(client): disable past time slots in customer picker"
git commit -m "docs(openclaw): add anti-hallucination prompt guardrails"
git commit -m "chore(docker): configure multi-stage build with better-sqlite3 build tools"

# Bad examples (avoid):
git commit -m "update stuff"
git commit -m "fix bug"
git commit -m "wip"
```

---

## 3. Daily Developer Lifecycle (Step-by-Step)

### Step 1: Synchronize with `main`
Before starting any new task, ensure your local `main` is fresh:
```bash
git checkout main
git pull origin main
```

### Step 2: Create a Feature Branch
```bash
git checkout -b feat/slot-generator-validation
```

### Step 3: Develop & Verify Locally
ApexBook is an npm workspaces monorepo. You can test and typecheck across all workspaces:
```bash
# Run type checking across workspaces
npm run build

# Start server and client concurrently
npm run dev

# Or run individual workspaces:
npm run dev:server
npm run dev:client
```

### Step 4: Stage & Commit Clean Units of Work
Stage only related files and write a conventional commit:
```bash
git status
git add shared/src/index.ts server/src/services/slotEngine.ts
git commit -m "feat(server): add closing boundary check for 90-min services"
```

### Step 5: Push and Open a Pull Request
```bash
git push -u origin feat/slot-generator-validation
```

---

## 4. Monorepo Dependency Rules

1. **Shared Package Dependency:**
   Both `client` and `server` consume `@apexbook/shared`. If you update types in `shared/src/index.ts`, run:
   ```bash
   npm run build --workspace=shared
   ```
   This generates fresh TypeScript declarations in `shared/dist/`.

2. **Never Commit SQLite Binaries or Data:**
   The SQLite database file (`apexbook.db`, `apexbook.db-wal`, `apexbook.db-shm`) is automatically excluded via `.gitignore`. The database will auto-seed upon fresh startup via `server/src/db/seeder.ts`.

3. **Release Tagging for Demos:**
   When reaching a demo milestone, tag the commit:
   ```bash
   git tag -a v1.0.0-tier1 -m "Milestone: Tier 1 SME Appointment Portal with OpenClaw Integration"
   git push origin v1.0.0-tier1
   ```
