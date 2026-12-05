/**
 * @file adapter.ts
 * @description Deterministic OpenClaw Tool Execution Adapter & Manifest Validator for ApexBook.
 * Maps the 4 registered tools defined in `openclaw/skill.json` directly onto the
 * ApexBook Core REST API so both external OpenClaw agent runtimes and local test/demo
 * runners execute strictly grounded, schema-validated, non-hallucinated API calls.
 *
 * Architecture Role: OpenClaw Agent Tier — Tool Call Adapter (`apexbook_*`).
 * Target Timezone: Asia/Manila (UTC+8)
 * Currency Standard: Philippine Peso (₱)
 * Phone Standard: 11-digit PH mobile (09XXXXXXXXX)
 * Reference Code Standard: APX-XXX
 */

import type {
  ApiErrorResponse,
  Appointment,
  AvailabilityResponse,
  CatalogResponse
} from "@apexbook/shared";

/** Canonical tuple of all registered OpenClaw tool identifiers in `openclaw/skill.json`. */
export const OPENCLAW_TOOL_NAMES = [
  "apexbook_get_catalog",
  "apexbook_check_availability",
  "apexbook_create_booking",
  "apexbook_lookup_or_cancel"
] as const;

/** Supported OpenClaw tool names registered in `openclaw/skill.json`. */
export type OpenClawToolName = (typeof OPENCLAW_TOOL_NAMES)[number];

/** Regular expression validating ISO calendar dates (`YYYY-MM-DD`). */
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/** Regular expression validating 24-hour time strings (`HH:mm`). */
const TIME_24H_REGEX = /^\d{2}:\d{2}$/;

/** Regular expression validating sanitized 11-digit Philippine mobile numbers (`09XXXXXXXXX`). */
const PH_MOBILE_REGEX = /^09\d{9}$/;

/** Regular expression validating case-insensitive 6-character ApexBook reference codes (`APX-XXX`). */
const REFERENCE_CODE_REGEX = /^APX-[A-Z0-9]{3}$/i;

/**
 * JSON Schema property descriptor used inside `openclaw/skill.json`.
 */
export interface OpenClawParameterProperty {
  /** JSON Schema primitive type (e.g., "string"). */
  type: string;
  /** Optional semantic format hint (e.g., "date"). */
  format?: string;
  /** Optional regular expression constraint. */
  pattern?: string;
  /** Optional enumeration of allowed values. */
  enum?: string[];
  /** Optional minimum character length. */
  minLength?: number;
  /** Optional maximum character length. */
  maxLength?: number;
  /** Optional default value. */
  default?: string;
  /** Human-readable parameter documentation for the agent runtime. */
  description?: string;
}

/**
 * Single tool entry inside `openclaw/skill.json`.
 */
export interface OpenClawToolDefinition {
  /** Registered canonical tool name (`apexbook_*`). */
  name: OpenClawToolName;
  /** Agent-facing description detailing when and how to invoke the tool. */
  description: string;
  /** HTTP route binding metadata linking the tool to ApexBook Core REST endpoints. */
  http: Record<string, unknown>;
  /** Strict JSON Schema describing accepted tool arguments. */
  parameters: {
    /** Always "object" for OpenClaw tool argument payloads. */
    type: "object";
    /** Declared argument schemas keyed by property name. */
    properties: Record<string, OpenClawParameterProperty>;
    /** Ordered list of mandatory argument keys. */
    required: string[];
    /** Must be false to reject hallucinated extra arguments. */
    additionalProperties: boolean;
  };
  /** HTTP status code outcome descriptions for runtime error recovery. */
  responses: Record<string, string>;
}

/**
 * Top-level schema representing `openclaw/skill.json`.
 */
export interface OpenClawSkillManifest {
  /** Semantic schema version for manifest compatibility checks. */
  schemaVersion: string;
  /** Unique machine-readable skill identifier. */
  name: string;
  /** Human-readable display title. */
  displayName: string;
  /** Semantic version of the ApexBook skill package. */
  version: string;
  /** High-level skill summary. */
  description: string;
  /** Relative path to the grounding system prompt markdown file. */
  systemPromptPath: string;
  /** Relative path to the deterministic TypeScript tool execution adapter. */
  adapterPath: string;
  /** Runtime API configuration defaults. */
  runtime: {
    /** Environment variable name overriding the default API URL. */
    apiBaseUrlEnv: string;
    /** Default local ApexBook Core API URL. */
    defaultApiBaseUrl: string;
    /** Fixed BookingSource channel attribution stamped on bot bookings. */
    sourceChannel: "OPENCLAW_BOT";
    /** Real-time SSE broadcast endpoint path. */
    realtimeEventsEndpoint: string;
  };
  /** Philippine localization and format standards enforced by the skill. */
  locale: {
    /** IANA timezone identifier (`Asia/Manila`). */
    timezone: string;
    /** Fixed UTC offset (`+08:00`). */
    utcOffset: string;
    /** ISO 4217 currency code (`PHP`). */
    currencyCode: string;
    /** Display currency symbol (`₱`). */
    currencySymbol: string;
    /** On-site payment policy statement. */
    paymentPolicy: string;
    /** Human-readable mobile format (`09XXXXXXXXX`). */
    phoneFormat: string;
    /** Regex pattern string for PH mobile validation. */
    phoneRegex: string;
    /** Human-readable reference code format (`APX-XXX`). */
    referenceCodeFormat: string;
    /** Regex pattern string for reference code validation. */
    referenceCodeRegex: string;
  };
  /** Business operating window and slot interval metadata. */
  operatingHours: {
    /** Opening time in 24-hour HH:mm format (`09:00`). */
    open: string;
    /** Closing time in 24-hour HH:mm format (`18:00`). */
    close: string;
    /** Slot interval granularity in minutes (`30`). */
    slotIntervalMinutes: number;
    /** Formula summarizing the closing boundary rule. */
    closingBoundaryRule: string;
  };
  /** Declarative anti-hallucination and authorization guardrail flags. */
  guardrails: {
    /** Requires grounding all quoted rates/services in `apexbook_get_catalog`. */
    requireCatalogGrounding: boolean;
    /** Prohibits unverified verbal confirmations. */
    allowUnverifiedConfirmations: boolean;
    /** Requires HTTP 201 Created before outputting any `APX-XXX` code. */
    requireHttp201ForReferenceCode: boolean;
    /** Requires 11-digit PH mobile ownership check for lookup/cancel. */
    requirePhoneVerificationForLookupOrCancel: boolean;
    /** Restricts bot status mutations strictly to `["Cancelled"]`. */
    allowedBotStatusTransitions: string[];
    /** Categories the assistant must politely decline and escalate. */
    outOfScopeTopics: string[];
  };
  /** Registered OpenClaw tools exposed by this skill. */
  tools: OpenClawToolDefinition[];
}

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
  /** Customer full name (minimum 2 characters). */
  customerName: string;
  /** 11-digit Philippine mobile number (09XXXXXXXXX). */
  customerPhone: string;
  /** Optional customer remarks (maximum 200 characters). */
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
 * Result of validating a skill manifest or tool invocation arguments.
 */
export interface ValidationResult {
  /** True when zero structural or schema violations were detected. */
  valid: boolean;
  /** Ordered list of human-readable validation error descriptions. */
  errors: string[];
}

/**
 * Structured execution trace envelope returned after invoking any OpenClaw tool.
 *
 * @template T Expected success payload type.
 */
export interface OpenClawToolResult<T = unknown> {
  /** Name of the executed tool from `skill.json`. */
  toolName: OpenClawToolName;
  /** HTTP status code returned by ApexBook Core API (or 422 on pre-flight rejection, 503 on network failure). */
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
 * Strips whitespace and hyphens from a raw phone string so formatted Philippine mobile
 * inputs (e.g., `0917-123-4567` or `0917 123 4567`) normalize to `09XXXXXXXXX`.
 *
 * @param {string} rawPhone - Raw user-supplied phone string.
 * @returns {string} Sanitized digit string without spaces or hyphens.
 */
export function sanitizePhilippinePhone(rawPhone: string): string {
  return rawPhone.replace(/[\s-]/g, "").trim();
}

/**
 * Type guard checking whether an arbitrary string is a registered OpenClaw tool name.
 *
 * @param {string} value - Candidate tool name.
 * @returns {boolean} True if `value` is one of the 4 canonical ApexBook tools.
 */
export function isRegisteredToolName(value: string): value is OpenClawToolName {
  return (OPENCLAW_TOOL_NAMES as readonly string[]).includes(value);
}

/**
 * Validates the parsed JSON structure of `openclaw/skill.json` against ApexBook's
 * SRS Section 5 and Philippine localization requirements.
 *
 * @param {unknown} candidate - Parsed JSON object loaded from `openclaw/skill.json`.
 * @returns {ValidationResult} Validation outcome with detailed error messages if invalid.
 */
export function validateSkillManifest(candidate: unknown): ValidationResult {
  const errors: string[] = [];

  // Ensure top-level value is a non-null plain object
  if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
    return { valid: false, errors: ["Manifest must be a JSON object."] };
  }

  const manifest = candidate as Partial<OpenClawSkillManifest>;

  // 1. Verify top-level identity and prompt/adapter pointers
  if (manifest.name !== "apexbook_booking_assistant") {
    errors.push('Manifest "name" must equal "apexbook_booking_assistant".');
  }
  if (!manifest.version || typeof manifest.version !== "string") {
    errors.push('Manifest "version" must be a non-empty string.');
  }
  if (manifest.systemPromptPath !== "./prompts/system.md") {
    errors.push('Manifest "systemPromptPath" must point to "./prompts/system.md".');
  }

  // 2. Verify Philippine locale and operating hours standards
  if (manifest.locale?.timezone !== "Asia/Manila") {
    errors.push('Manifest "locale.timezone" must be "Asia/Manila".');
  }
  if (manifest.locale?.currencySymbol !== "₱" || manifest.locale?.currencyCode !== "PHP") {
    errors.push('Manifest "locale" must specify PHP currency with symbol "₱".');
  }
  if (manifest.locale?.phoneFormat !== "09XXXXXXXXX") {
    errors.push('Manifest "locale.phoneFormat" must be "09XXXXXXXXX".');
  }
  if (manifest.locale?.referenceCodeFormat !== "APX-XXX") {
    errors.push('Manifest "locale.referenceCodeFormat" must be "APX-XXX".');
  }
  if (
    manifest.operatingHours?.open !== "09:00" ||
    manifest.operatingHours?.close !== "18:00" ||
    manifest.operatingHours?.slotIntervalMinutes !== 30
  ) {
    errors.push('Manifest "operatingHours" must specify 09:00–18:00 in 30-minute intervals.');
  }

  // 3. Verify anti-hallucination guardrail flags
  if (manifest.guardrails?.allowUnverifiedConfirmations !== false) {
    errors.push('Manifest "guardrails.allowUnverifiedConfirmations" must be false.');
  }
  if (manifest.guardrails?.requireHttp201ForReferenceCode !== true) {
    errors.push('Manifest "guardrails.requireHttp201ForReferenceCode" must be true.');
  }
  if (manifest.guardrails?.requirePhoneVerificationForLookupOrCancel !== true) {
    errors.push('Manifest "guardrails.requirePhoneVerificationForLookupOrCancel" must be true.');
  }

  // 4. Verify all 4 canonical tools are registered with strict JSON schemas and HTTP bindings
  if (!Array.isArray(manifest.tools)) {
    errors.push('Manifest "tools" must be an array.');
  } else {
    const toolNames = manifest.tools.map((tool) => tool.name);

    for (const requiredTool of OPENCLAW_TOOL_NAMES) {
      if (!toolNames.includes(requiredTool)) {
        errors.push(`Missing required tool definition: "${requiredTool}".`);
      }
    }

    if (manifest.tools.length !== OPENCLAW_TOOL_NAMES.length) {
      errors.push(
        `Manifest must register exactly ${OPENCLAW_TOOL_NAMES.length} tools; found ${manifest.tools.length}.`
      );
    }

    for (const tool of manifest.tools) {
      if (!tool.description || typeof tool.description !== "string") {
        errors.push(`Tool "${tool.name}" is missing a description.`);
      }
      if (!tool.http || typeof tool.http !== "object") {
        errors.push(`Tool "${tool.name}" is missing HTTP endpoint binding metadata.`);
      }
      if (!tool.parameters || tool.parameters.type !== "object") {
        errors.push(`Tool "${tool.name}" must define an object JSON Schema in "parameters".`);
      }
      if (tool.parameters?.additionalProperties !== false) {
        errors.push(`Tool "${tool.name}" must set "parameters.additionalProperties" to false.`);
      }
      if (!tool.responses || Object.keys(tool.responses).length === 0) {
        errors.push(`Tool "${tool.name}" must document HTTP response contracts.`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors
  };
}

/**
 * Returns any property names present on `args` that are not in the tool's `allowedKeys` whitelist,
 * enforcing `additionalProperties: false` consistently with `openclaw/skill.json`.
 *
 * @param {Record<string, unknown>} args - Raw tool argument object.
 * @param {readonly string[]} allowedKeys - Whitelisted property names for the tool.
 * @returns {string[]} List of unexpected property keys.
 */
function findUnexpectedKeys(
  args: Record<string, unknown>,
  allowedKeys: readonly string[]
): string[] {
  return Object.keys(args).filter((key) => !allowedKeys.includes(key));
}

/**
 * Validates raw arguments passed to an OpenClaw tool before dispatching an HTTP call.
 * Prevents malformed LLM arguments from causing unhandled runtime exceptions and enforces
 * SRS 5.2 Philippine mobile format verification before booking or cancellation calls.
 *
 * @param {OpenClawToolName} toolName - Target tool name from `skill.json`.
 * @param {Record<string, unknown>} args - Raw argument dictionary supplied by the agent runtime.
 * @returns {ValidationResult} Validation outcome containing any schema violations.
 */
export function validateToolArgs(
  toolName: OpenClawToolName,
  args: Record<string, unknown>
): ValidationResult {
  const errors: string[] = [];

  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return { valid: false, errors: ["Tool arguments must be a JSON object."] };
  }

  switch (toolName) {
    case "apexbook_get_catalog": {
      // Reject unexpected properties to match `additionalProperties: false` in skill.json
      const extraKeys = Object.keys(args);
      if (extraKeys.length > 0) {
        errors.push(`apexbook_get_catalog accepts no arguments; unexpected: ${extraKeys.join(", ")}.`);
      }
      break;
    }

    case "apexbook_check_availability": {
      const extraKeys = findUnexpectedKeys(args, ["date", "serviceId", "specialistId"]);
      if (extraKeys.length > 0) {
        errors.push(`Unexpected argument(s) for apexbook_check_availability: ${extraKeys.join(", ")}.`);
      }
      if (typeof args.date !== "string" || !ISO_DATE_REGEX.test(args.date.trim())) {
        errors.push("date must be a valid YYYY-MM-DD string (Asia/Manila).");
      }
      if (typeof args.serviceId !== "string" || args.serviceId.trim().length === 0) {
        errors.push("serviceId must be a non-empty string.");
      }
      if (
        args.specialistId !== undefined &&
        (typeof args.specialistId !== "string" || args.specialistId.trim().length === 0)
      ) {
        errors.push("specialistId must be a non-empty string or omitted.");
      }
      break;
    }

    case "apexbook_create_booking": {
      const extraKeys = findUnexpectedKeys(args, [
        "serviceId",
        "specialistId",
        "date",
        "startTime",
        "customerName",
        "customerPhone",
        "notes"
      ]);
      if (extraKeys.length > 0) {
        errors.push(`Unexpected argument(s) for apexbook_create_booking: ${extraKeys.join(", ")}.`);
      }
      if (typeof args.serviceId !== "string" || args.serviceId.trim().length === 0) {
        errors.push("serviceId is required.");
      }
      if (typeof args.specialistId !== "string" || args.specialistId.trim().length === 0) {
        errors.push('specialistId is required (use a specialist ID or "ANY").');
      }
      if (typeof args.date !== "string" || !ISO_DATE_REGEX.test(args.date.trim())) {
        errors.push("date must be a valid YYYY-MM-DD string (Asia/Manila).");
      }
      if (typeof args.startTime !== "string" || !TIME_24H_REGEX.test(args.startTime.trim())) {
        errors.push("startTime must be a 24-hour HH:mm string (e.g., '09:30').");
      }
      if (typeof args.customerName !== "string" || args.customerName.trim().length < 2) {
        errors.push("customerName must be at least 2 characters.");
      }
      if (typeof args.customerPhone !== "string") {
        errors.push("customerPhone must be a valid 11-digit Philippine mobile (09XXXXXXXXX).");
      } else {
        // Enforce SRS 5.2 Philippine mobile format before invoking POST /api/appointments
        const cleanPhone = sanitizePhilippinePhone(args.customerPhone);
        if (!PH_MOBILE_REGEX.test(cleanPhone)) {
          errors.push(
            "customerPhone must be a valid 11-digit Philippine mobile number starting with 09 (09XXXXXXXXX)."
          );
        }
      }
      if (args.notes !== undefined) {
        if (typeof args.notes !== "string") {
          errors.push("notes must be a string when provided.");
        } else if (args.notes.length > 200) {
          errors.push("notes cannot exceed 200 characters.");
        }
      }
      break;
    }

    case "apexbook_lookup_or_cancel": {
      const extraKeys = findUnexpectedKeys(args, ["action", "referenceCode", "customerPhone"]);
      if (extraKeys.length > 0) {
        errors.push(`Unexpected argument(s) for apexbook_lookup_or_cancel: ${extraKeys.join(", ")}.`);
      }
      if (args.action !== "lookup" && args.action !== "cancel") {
        errors.push('action must be either "lookup" or "cancel".');
      }
      if (
        typeof args.referenceCode !== "string" ||
        !REFERENCE_CODE_REGEX.test(args.referenceCode.trim())
      ) {
        errors.push("referenceCode must match the 6-character APX-XXX format (e.g., 'APX-204').");
      }
      if (typeof args.customerPhone !== "string") {
        errors.push("customerPhone must be a valid 11-digit Philippine mobile (09XXXXXXXXX).");
      } else {
        const cleanPhone = sanitizePhilippinePhone(args.customerPhone);
        if (!PH_MOBILE_REGEX.test(cleanPhone)) {
          errors.push(
            "customerPhone must be a valid 11-digit Philippine mobile number starting with 09 (09XXXXXXXXX)."
          );
        }
      }
      break;
    }
  }

  return {
    valid: errors.length === 0,
    errors
  };
}

/**
 * Safely parses an HTTP Response body as JSON, falling back to a structured ApiErrorResponse
 * if an upstream proxy or server returned non-JSON text.
 *
 * @template T Expected JSON response type.
 * @param {Response} response - Fetch API Response instance.
 * @returns {Promise<T | ApiErrorResponse>} Parsed JSON payload or structured fallback error.
 */
async function parseJsonSafely<T>(response: Response): Promise<T | ApiErrorResponse> {
  const rawText = await response.text();
  if (!rawText) {
    return {
      error: "INTERNAL_ERROR",
      message: `Empty response body (HTTP ${response.status}).`
    };
  }

  try {
    return JSON.parse(rawText) as T | ApiErrorResponse;
  } catch {
    return {
      error: "INTERNAL_ERROR",
      message: `Non-JSON response received (HTTP ${response.status}): ${rawText.slice(0, 120)}`
    };
  }
}

/**
 * Executes a single OpenClaw tool call against the live ApexBook Core REST API.
 *
 * Performs strict pre-flight argument validation matching `openclaw/skill.json`,
 * stamps `source: "OPENCLAW_BOT"` (and `X-ApexBook-Source: OPENCLAW_BOT` on cancellations),
 * and returns a typed trace envelope without ever inventing booking confirmations.
 *
 * @param {OpenClawToolName} toolName - Registered tool identifier from `skill.json`.
 * @param {Record<string, unknown>} [args={}] - Tool arguments matching the JSON schema.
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

  // Run pre-flight schema & PH-phone validation before making any HTTP call
  const validation = validateToolArgs(toolName, args);
  if (!validation.valid) {
    return {
      toolName,
      statusCode: 422,
      ok: false,
      error: {
        error: "VALIDATION_FAILED",
        message: validation.errors.join(" "),
        details: validation.errors
      },
      durationMs: Date.now() - startedAt
    };
  }

  try {
    let response: Response;

    switch (toolName) {
      case "apexbook_get_catalog": {
        response = await fetch(`${normalizedBase}/api/catalog`);
        const json = await parseJsonSafely<CatalogResponse>(response);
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
          date: typedArgs.date.trim(),
          serviceId: typedArgs.serviceId.trim(),
          specialistId: typedArgs.specialistId?.trim() || "ANY"
        });
        response = await fetch(`${normalizedBase}/api/availability?${params.toString()}`);
        const json = await parseJsonSafely<AvailabilityResponse>(response);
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
        // Always stamp OPENCLAW_BOT as the booking source and normalize PH phone digits
        response = await fetch(`${normalizedBase}/api/appointments`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            serviceId: typedArgs.serviceId.trim(),
            specialistId: typedArgs.specialistId.trim(),
            date: typedArgs.date.trim(),
            startTime: typedArgs.startTime.trim(),
            customerName: typedArgs.customerName.trim(),
            customerPhone: sanitizePhilippinePhone(typedArgs.customerPhone),
            ...(typedArgs.notes !== undefined ? { notes: typedArgs.notes.trim() } : {}),
            source: "OPENCLAW_BOT"
          })
        });
        const json = await parseJsonSafely<Appointment>(response);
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
        const normalizedRef = typedArgs.referenceCode.trim().toUpperCase();
        const encodedRef = encodeURIComponent(normalizedRef);
        const cleanPhone = sanitizePhilippinePhone(typedArgs.customerPhone);

        if (typedArgs.action === "lookup") {
          response = await fetch(
            `${normalizedBase}/api/appointments/${encodedRef}?phone=${encodeURIComponent(cleanPhone)}`
          );
        } else {
          // Identify OpenClaw channel via X-ApexBook-Source header and source body field (SRS §4.5)
          response = await fetch(`${normalizedBase}/api/appointments/${encodedRef}/status`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              "X-ApexBook-Source": "OPENCLAW_BOT"
            },
            body: JSON.stringify({
              status: "Cancelled",
              customerPhone: cleanPhone,
              source: "OPENCLAW_BOT"
            })
          });
        }

        const json = await parseJsonSafely<Appointment>(response);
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
