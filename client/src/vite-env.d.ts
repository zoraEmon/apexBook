/**
 * @file vite-env.d.ts
 * @description TypeScript ambient declarations for Vite client environment variables
 * exposed via `import.meta.env` in the ApexBook Web Portal.
 * Security Note: Server secrets (such as `ADMIN_API_KEY`) must NEVER be exposed via `VITE_*`.
 *
 * Architecture Role: Client Tier — Build & Environment Type Definitions.
 */

/// <reference types="vite/client" />

/**
 * Strongly typed public Vite environment variables available to the client bundle.
 */
interface ImportMetaEnv {
  /** Optional base URL override for the ApexBook Core API (Docker/remote setups). */
  readonly VITE_API_URL?: string;
}

/**
 * Augments Vite's `ImportMeta` interface with ApexBook's typed public environment variables.
 */
interface ImportMeta {
  /** Strongly typed environment dictionary injected by Vite at build/dev time. */
  readonly env: ImportMetaEnv;
}
