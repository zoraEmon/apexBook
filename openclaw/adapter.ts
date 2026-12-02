/**
 * @file adapter.ts
 * @description Deterministic OpenClaw Tool Execution Adapter for ApexBook.
 * Maps the 4 registered tools defined in `openclaw/skill.json` directly onto the
 * ApexBook Core REST API so both external OpenClaw agent runtimes and local demo
 * runners execute strictly grounded, non-hallucinated API calls.
 *
 * Architecture Role: OpenClaw Agent Tier — Tool Call Adapter (`apexbook_*`).
 * Target Timezone: Asia/Manila (UTC+8)
 * Currency Standard: Philippine Peso (₱)
 */

import type {
  ApiErrorResponse,
  Appointment,
  AvailabilityResponse,
  CatalogResponse
} from "@apexbook/shared";

/** Supported OpenClaw tool names registered in `openclaw/skill.json`. */
export type OpenClawToolName =
  | "apexbook_get_catalog"
  | "apexbook_check_availability"
  | "apexbook_create_booking"
  | "apexbook_lookup_or_cancel";

/**
 * Input arguments for `apexbook_check_availability`.
 */
export interface CheckAvailabilityArgs {
  /** Calendar date in YYYY-MM-DD format (Asia/Manila). */
  date: string;
  /** Target ServiceItem.id (e.g., "srv-01"). */
  serviceId: string;
  /** Optional Specialist.id or "ANY" for load-balanced assignment. */
  specialistId?: string;
}

/**
 * Input arguments for `apexbook_create_booking`.
 */
export interface CreateBookingArgs {
  /** Target ServiceItem.id. */
  serviceId: string;
  /** Target Specialist.id or "ANY". */
  specialistId: string;
  /** Calendar date in YYYY-MM-DD format (Asia/Manila). */
  date: string;
  /** Start time in 24-hour HH:mm format. */
  startTime: string;
  /** Customer full name. */
  customerName: string;
  /** 11-digit Philippine mobile number (09XXXXXXXXX). */
  customerPhone: string;
  /** Optional customer remarks. */
  notes?: string;
}

/**
 * Input arguments for `apexbook_lookup_or_cancel`.
 */
export interface LookupOrCancelArgs {
  /** Whether to query booking status or cancel the appointment. */
  action: "lookup" | "cancel";
  /** Unique 6-character booking code (e.g., "APX-204"). */
  referenceCode: string;
  /** 11-digit Philippine mobile number for ownership verification. */
  customerPhone: string;
}

/**
 * Structured execution trace envelope returned after invoking any OpenClaw tool.
 *
 * @template T Expected success payload type.
 */
export interface OpenClawToolResult<T = unknown> {
  /** Name of the executed tool from `skill.json`. */
  toolName: OpenClawToolName;
  /** HTTP status code returned by ApexBook Core API. */
  statusCode: number;
  /** True when the HTTP response succeeded (2xx). */
  ok: boolean;
  /** Parsed response data on success. */
  data?: T;
  /** Structured API error payload on failure (e.g., 409 ERR_SLOT_TAKEN with suggestedSlots). */
  error?: ApiErrorResponse;
  /** Execution duration in milliseconds for telemetry display. */
  durationMs: number;
}

/**
 * Executes a single OpenClaw tool call against the live ApexBook Core REST API.
 *
 * @param {OpenClawToolName} toolName - Registered tool identifier from `skill.json`.
 * @param {Record<string, unknown>} args - Tool arguments matching the JSON schema.
 * @param {string} [baseUrl="http://localhost:3001"] - Base URL of the ApexBook Core API.
 * @returns {Promise<OpenClawToolResult>} Structured execution result including HTTP status and payload.
 */
export async function executeOpenClawTool(
  toolName: OpenClawToolName,
  args: Record<string, unknown> = {},
  baseUrl: string = "http://localhost:3001"
): Promise<OpenClawToolResult> {
  const startedAt = Date.now();
  const normalizedBase = baseUrl.replace(/\/+$/, "");

  try {
    let response: Response;

    switch (toolName) {
      case "apexbook_get_catalog": {
        response = await fetch(`${normalizedBase}/api/catalog`);
        const json = (await response.json()) as CatalogResponse | ApiErrorResponse;
        return {
          toolName,
          statusCode: response.status,
          ok: response.ok,
          ...(response.ok ? { data: json } : { error: json as ApiErrorResponse }),
          durationMs: Date.now() - startedAt
        };
      }

      case "apexbook_check_availability": {
        const typedArgs = args as unknown as CheckAvailabilityArgs;
        const params = new URLSearchParams({
          date: typedArgs.date,
          serviceId: typedArgs.serviceId,
          specialistId: typedArgs.specialistId || "ANY"
        });
        response = await fetch(`${normalizedBase}/api/availability?${params.toString()}`);
        const json = (await response.json()) as AvailabilityResponse | ApiErrorResponse;
        return {
          toolName,
          statusCode: response.status,
          ok: response.ok,
          ...(response.ok ? { data: json } : { error: json as ApiErrorResponse }),
          durationMs: Date.now() - startedAt
        };
      }

      case "apexbook_create_booking": {
        const typedArgs = args as unknown as CreateBookingArgs;
        // Always stamp OPENCLAW_BOT as the booking source for Admin attribution
        response = await fetch(`${normalizedBase}/api/appointments`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...typedArgs,
            source: "OPENCLAW_BOT"
          })
        });
        const json = (await response.json()) as Appointment | ApiErrorResponse;
        return {
          toolName,
          statusCode: response.status,
          ok: response.ok,
          ...(response.ok ? { data: json } : { error: json as ApiErrorResponse }),
          durationMs: Date.now() - startedAt
        };
      }

      case "apexbook_lookup_or_cancel": {
        const typedArgs = args as unknown as LookupOrCancelArgs;
        const ref = encodeURIComponent(typedArgs.referenceCode.trim().toUpperCase());
        const phone = typedArgs.customerPhone.replace(/[\s-]/g, "").trim();

        if (typedArgs.action === "lookup") {
          response = await fetch(
            `${normalizedBase}/api/appointments/${ref}?phone=${encodeURIComponent(phone)}`
          );
        } else {
          // Enforce bot cancellation guardrails on the server via isBotRequest: true
          response = await fetch(`${normalizedBase}/api/appointments/${ref}/status`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              status: "Cancelled",
              customerPhone: phone,
              isBotRequest: true
            })
          });
        }

        const json = (await response.json()) as Appointment | ApiErrorResponse;
        return {
          toolName,
          statusCode: response.status,
          ok: response.ok,
          ...(response.ok ? { data: json } : { error: json as ApiErrorResponse }),
          durationMs: Date.now() - startedAt
        };
      }
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Network error invoking ApexBook API";
    return {
      toolName,
      statusCode: 503,
      ok: false,
      error: {
        error: "INTERNAL_ERROR",
        message
      },
      durationMs: Date.now() - startedAt
    };
  }
}
