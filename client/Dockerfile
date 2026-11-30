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