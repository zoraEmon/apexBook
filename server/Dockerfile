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