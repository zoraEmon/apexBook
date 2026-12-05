/**
 * @file vite-env.d.ts
 * @description TypeScript ambient declarations for Vite client environment variables
 * exposed via `import.meta.env` in the ApexBook Web Portal.
 *
 * Architecture Role: Client Tier — Build & Environment Type Definitions.
 */

/// <reference types="vite/client" />

/**
 * Strongly typed Vite environment variables available to the client bundle.
 */
interface ImportMetaEnv {
  /** Optional base URL override for the ApexBook Core API (Docker/remote setups). */
  readonly VITE_API_URL?: string;
  /** Admin API key attached by AdminView status transition requests (`X-ApexBook-Admin-Key`). */
  readonly VITE_ADMIN_API_KEY?: string;
}

/**
 * Augments Vite's `ImportMeta` interface with ApexBook's typed environment variables.
 */
interface ImportMeta {
  /** Strongly typed environment dictionary injected by Vite at build/dev time. */
  readonly env: ImportMetaEnv;
}
