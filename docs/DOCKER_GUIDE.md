# ApexBook Docker Architecture & Hands-on Setup Guide

This guide teaches you how Docker works for our **ApexBook** stack, why certain configurations are necessary (especially for `better-sqlite3` native binaries), and provides step-by-step templates so you can input and run the configuration yourself.

---

## 1. Why Docker & How Our Architecture Works

Our system has three components to containerize:
1. **Server (`@apexbook/server`):** Node.js Express backend using `better-sqlite3`.
2. **Client (`@apexbook/client`):** React + Vite frontend.
3. **Persistent Volume:** A storage directory mounted into the server container so SQLite database records (`apexbook.db`) persist across container restarts.

```mermaid
flowchart TD
    subgraph Host["Host Machine (Your Computer)"]
        Browser["Web Browser (http://localhost:5173)"]
        HostData["./server/data (Host Folder)"]
    end

    subgraph DockerNetwork["Docker Bridge Network (apexbook-net)"]
        subgraph ClientContainer["Client Container (Port 5173)"]
            ViteApp["Vite / Nginx Web Server"]
        end

        subgraph ServerContainer["Server Container (Port 3001)"]
            NodeAPI["Node.js Express API"]
            SQLiteEngine["better-sqlite3 (Native C++)"]
        end
    end

    Browser -->|UI Assets :5173| ClientContainer
    Browser -->|API & SSE :3001 via VITE_API_URL| ServerContainer
    NodeAPI --> SQLiteEngine
    SQLiteEngine -->|Volume Mount: /app/server/data| HostData
```

---

## 2. The Core Technical Challenge: `better-sqlite3` Native Addon

Unlike pure JavaScript packages, **`better-sqlite3` is a native C++ Node.js addon**. When `npm install` runs, Node compiles C++ code using `node-gyp`.
* **Standard lightweight Linux images (like `node:22-alpine` or `node:22-slim`) do NOT include C++ compilers by default.**
* Therefore, your Dockerfile for the server must install:
  - `python3`
  - `make`
  - `g++`
* To keep the final production image small and secure, we use a **Multi-Stage Build**:
  - **Stage 1 (`builder`):** Installs build tools, compiles `better-sqlite3`, and compiles TypeScript.
  - **Stage 2 (`runner`):** Copies only the compiled output and runtime libraries into a clean, minimal image.

---

## 3. The Files You Need to Create

Here are the 4 configuration files. Review each one, understand its directives, and create them in the repository:

### File 1: `.dockerignore` (Root Directory)
> **Purpose:** Prevents copying bloated `node_modules`, build artifacts, and local SQLite database files from your computer into the Docker build context.

```dockerignore
node_modules
dist
data
*.db
*.db-wal
*.db-shm
.git
.DS_Store
```

---

### File 2: `server/Dockerfile` (Backend Container)
> **Purpose:** Builds the Node.js API with C++ compilation tools and exposes port 3001.

```dockerfile
# -------------------------------------------------------------------
# STAGE 1: Builder (Installs C++ compilers and compiles better-sqlite3)
# -------------------------------------------------------------------
FROM node:22-slim AS builder

WORKDIR /app

# Install build tools needed for better-sqlite3 native compilation
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
 && rm -rf /var/lib/apt/lists/*

# Copy root monorepo files and shared/server package definitions
COPY package.json tsconfig.base.json ./
COPY shared/package.json shared/tsconfig.json ./shared/
COPY server/package.json server/tsconfig.json ./server/

# Install all dependencies across workspaces
RUN npm install

# Copy source code for shared package and server
COPY shared/src ./shared/src
COPY server/src ./server/src

# Build shared package TypeScript declarations, then server
RUN npm run build --workspace=shared
RUN npm run build --workspace=server

# -------------------------------------------------------------------
# STAGE 2: Production Runner (Lean final image)
# -------------------------------------------------------------------
FROM node:22-slim AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001
ENV TIMEZONE=Asia/Manila

# Install runtime sqlite3 libraries if needed
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
 && rm -rf /var/lib/apt/lists/*

# Copy built node_modules, compiled dist, and schema from builder stage
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/shared ./shared
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/server/package.json ./server/package.json
COPY server/src/db/schema.sql ./server/dist/db/schema.sql

# Create persistent data directory for SQLite
RUN mkdir -p /app/server/data

EXPOSE 3001

# Start the Express server
CMD ["node", "server/dist/index.js"]
```

---

### File 3: `client/Dockerfile` (Frontend Container)
> **Purpose:** Serves the React frontend on port 5173 with Vite's development or preview server.

```dockerfile
FROM node:22-slim

WORKDIR /app

# Copy root monorepo files and package definitions
COPY package.json tsconfig.base.json ./
COPY shared/package.json shared/tsconfig.json ./shared/
COPY client/package.json client/tsconfig.json ./client/

# Install dependencies
RUN npm install

# Copy source files
COPY shared/src ./shared/src
COPY client/ ./client/

# Build shared package declarations
RUN npm run build --workspace=shared

WORKDIR /app/client

EXPOSE 5173

# Start Vite dev server bound to 0.0.0.0 so host browser can access it
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0"]
```

---

### File 4: `docker-compose.yml` (Root Directory)
> **Purpose:** Orchestrates server and client containers, sets up automatic networking, and maps the persistent SQLite volume.

```yaml
services:
  # Backend API Service
  server:
    build:
      context: .
      dockerfile: server/Dockerfile
    container_name: apexbook-server
    restart: unless-stopped
    ports:
      - "3001:3001"
    environment:
      - PORT=3001
      - NODE_ENV=development
      - TIMEZONE=Asia/Manila
      - DATABASE_PATH=/app/server/data/apexbook.db
      - CLIENT_ORIGIN=http://localhost:5173
      # Server-only secret required for ADMIN_DASHBOARD status transitions & /api/admin/session.
      # Never pass this value to the client container or any VITE_* build variable.
      - ADMIN_API_KEY=${ADMIN_API_KEY:?ADMIN_API_KEY must be set in your environment or .env file}
    volumes:
      # PERSISTENCE: Maps host directory to container data directory
      # This ensures appointments survive even if container is destroyed
      - ./server/data:/app/server/data
    healthcheck:
      test: ["CMD-SHELL", "curl -f http://localhost:3001/api/health || exit 1"]
      interval: 10s
      timeout: 5s
      retries: 3

  # Frontend Web Client
  client:
    build:
      context: .
      dockerfile: client/Dockerfile
    container_name: apexbook-client
    restart: unless-stopped
    ports:
      - "5173:5173"
    environment:
      - VITE_API_URL=http://localhost:3001
    depends_on:
      server:
        condition: service_healthy

networks:
  default:
    name: apexbook-network
```

---

## 4. Commands to Build & Run

Once you enter the configuration files:

1. **Provision the server-only `ADMIN_API_KEY` in a root `.env` file:**
   ```bash
   cp .env.example .env
   # Generate a strong random secret and paste it into .env as ADMIN_API_KEY=<value>
   openssl rand -hex 32
   ```
   *`docker-compose.yml` requires `ADMIN_API_KEY` to be explicitly provisioned (fail-closed) and passes it only to the `server` container—never to `client`.*

2. **Build the container images:**
   ```bash
   docker compose build
   ```
   *Watch how Stage 1 compiles `better-sqlite3` and compiles TypeScript, then Stage 2 packages the runtime.*

3. **Start the containers in the background:**
   ```bash
   docker compose up -d
   ```

4. **Check container status & health:**
   ```bash
   docker compose ps
   ```

5. **Stream logs in real-time:**
   ```bash
   docker compose logs -f
   ```

6. **Verify Healthcheck:**
   ```bash
   curl http://localhost:3001/api/health
   ```
   *Expected response:* `{"status":"ok","timezone":"Asia/Manila","timestamp":"..."}`

7. **Stop containers without losing data:**
   ```bash
   docker compose down
   ```
   *(Your database in `./server/data/apexbook.db` remains intact on your machine.)*
