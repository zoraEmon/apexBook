/**
 * @file openclawEngine.ts
 * @description Grounded conversational intent engine & deterministic tool orchestrator
 * for the ApexBook OpenClaw AI Bot Simulator.
 *
 * Executes all 4 registered tools from `openclaw/skill.json` directly against the live
 * ApexBook Core REST API (`source: "OPENCLAW_BOT"`), enforcing every guardrail from
 * `openclaw/prompts/system.md`:
 *   1. Catalog Truth (only quote live GET /api/catalog data)
 *   2. Zero Hallucinated Confirmations (APX-XXX only emitted on HTTP 201 Created)
 *   3. Philippine Mobile Validation (09XXXXXXXXX before booking)
 *   4. Asia/Manila Relative Date Resolution ("today", "tomorrow", YYYY-MM-DD)
 *   5. 409 Conflict Recovery (offers `suggestedSlots` as clickable quick replies)
 *   6. Explicit Scope Refusal (medical/technical diagnosis, discounts, online payment links)
 *
 * Architecture Role: Client Tier — OpenClaw Simulator Engine (US-5.2).
 */

import type { Appointment, ServiceItem, Specialist } from "@apexbook/shared";
import {
  ApiError,
  createAppointment,
  fetchAvailability,
  fetchCatalog,
  lookupAppointment,
  updateAppointmentStatus
} from "../../api/client";
import {
  formatDateLabel,
  formatPhp,
  formatTime12h,
  getManilaDateString,
  isPastManilaSlot,
  PH_PHONE_REGEX,
  sanitizePhone
} from "../../utils/format";

/** Registered OpenClaw tool identifiers matching `openclaw/skill.json`. */
export type SimulatorToolName =
  | "apexbook_get_catalog"
  | "apexbook_check_availability"
  | "apexbook_create_booking"
  | "apexbook_lookup_or_cancel";

/**
 * Execution trace metadata rendered on OpenClaw bot messages to prove grounded tool execution.
 */
export interface ToolCallTrace {
  /** Executed tool name from skill.json. */
  toolName: SimulatorToolName;
  /** HTTP status code returned by the API. */
  statusCode: number;
  /** True when the tool call succeeded (2xx). */
  ok: boolean;
  /** Elapsed round-trip time in milliseconds. */
  durationMs: number;
  /** Short human-readable summary of arguments/outcome. */
  summary: string;
}

/**
 * Persistent multi-turn booking draft state maintained across conversational turns.
 */
export interface OpenClawConversationState {
  /** Active guided workflow intent, if mid-flow. */
  activeIntent: "booking" | "lookup" | "cancel" | null;
  /** Selected ServiceItem.id. */
  serviceId?: string;
  /** Selected Specialist.id or "ANY". */
  specialistId?: string;
  /** Target Manila calendar date (YYYY-MM-DD). */
  date?: string;
  /** Target 24-hour start time (HH:mm). */
  startTime?: string;
  /** Customer full name. */
  customerName?: string;
  /** Validated 11-digit Philippine mobile number. */
  customerPhone?: string;
  /** Target booking reference code for lookup/cancel flows. */
  referenceCode?: string;
}

/**
 * Structured output returned by `processOpenClawMessage` for rendering in ChatSimulator.
 */
export interface OpenClawReply {
  /** Conversational text response from OpenClaw. */
  text: string;
  /** Deterministic tool executions performed during this turn. */
  traces: ToolCallTrace[];
  /** Suggested 1-click quick-reply buttons to accelerate 3–4 turn bookings. */
  quickReplies: string[];
  /** Updated multi-turn conversation state. */
  nextState: OpenClawConversationState;
}

/** Regular expression detecting out-of-scope requests (discounts, online payment, diagnosis). */
const SCOPE_REFUSAL_REGEX =
  /\b(gcash|maya|paymaya|credit card|debit card|stripe|paypal|online payment|payment link|discount|promo|voucher|coupon|diagnos|prescri|medic|symptom|refund)\b/i;

/**
 * Extracts a YYYY-MM-DD date in Asia/Manila from natural language ("today", "tomorrow", ISO date).
 *
 * @param {string} text - Raw user message.
 * @returns {string | undefined} Resolved YYYY-MM-DD date if mentioned.
 */
function extractManilaDate(text: string): string | undefined {
  const isoMatch = /\b(\d{4}-\d{2}-\d{2})\b/.exec(text);
  if (isoMatch) {
    return isoMatch[1];
  }
  const lower = text.toLowerCase();
  if (lower.includes("tomorrow") || lower.includes("bukas")) {
    return getManilaDateString(1);
  }
  if (lower.includes("today") || lower.includes("ngayon")) {
    return getManilaDateString(0);
  }
  return undefined;
}

/**
 * Extracts a 24-hour "HH:mm" time slot from natural text (e.g., "10:00", "2:30 PM", "9am").
 *
 * @param {string} text - Raw user message.
 * @returns {string | undefined} Normalized "HH:mm" string if detected.
 */
function extractTime24h(text: string): string | undefined {
  // Match 12-hour format with AM/PM first (e.g., "2:30 PM", "10am")
  const match12 = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(text);
  if (match12) {
    let hours = parseInt(match12[1], 10);
    const mins = match12[2] ? parseInt(match12[2], 10) : 0;
    const period = match12[3].toLowerCase();
    if (period === "pm" && hours < 12) {
      hours += 12;
    }
    if (period === "am" && hours === 12) {
      hours = 0;
    }
    return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
  }

  // Match explicit 24-hour HH:mm format (e.g., "14:00", "09:30")
  const match24 = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(text);
  if (match24) {
    return `${String(parseInt(match24[1], 10)).padStart(2, "0")}:${match24[2]}`;
  }

  return undefined;
}

/**
 * Matches a service from the live catalog based on ID, full name, or distinctive keywords.
 *
 * @param {string} text - User message.
 * @param {ServiceItem[]} services - Live catalog services.
 * @returns {ServiceItem | undefined} Matched ServiceItem if found.
 */
function matchService(text: string, services: ServiceItem[]): ServiceItem | undefined {
  const lower = text.toLowerCase();
  for (const s of services) {
    if (lower.includes(s.id.toLowerCase()) || lower.includes(s.name.toLowerCase())) {
      return s;
    }
  }
  if (lower.includes("full") || lower.includes("package")) {
    return services.find((s) => s.id === "srv-02");
  }
  if (lower.includes("express") || lower.includes("priority")) {
    return services.find((s) => s.id === "srv-03");
  }
  // Match explicit "90 min(s)" duration hints with word boundaries so phone numbers containing "90" (e.g., 0905... or ...9900) never switch services
  if (
    lower.includes("comprehensive") ||
    lower.includes("assessment") ||
    /\b90\s*(min|mins|minute|minutes)\b/.test(lower)
  ) {
    return services.find((s) => s.id === "srv-04");
  }
  if (lower.includes("standard") || lower.includes("consult")) {
    return services.find((s) => s.id === "srv-01");
  }
  return undefined;
}

/**
 * Matches a specialist from the live catalog or detects "ANY" preference.
 *
 * @param {string} text - User message.
 * @param {Specialist[]} specialists - Live catalog specialists.
 * @returns {string | undefined} Specialist ID or "ANY".
 */
function matchSpecialist(text: string, specialists: Specialist[]): string | undefined {
  const lower = text.toLowerCase();
  if (lower.includes("any available") || /\bany\b/.test(lower)) {
    return "ANY";
  }
  for (const sp of specialists) {
    const firstName = sp.name.replace(/^Dr\.\s*/i, "").split(" ")[0].toLowerCase();
    const lastName = sp.name.split(" ").slice(-1)[0].toLowerCase();
    if (
      lower.includes(sp.id.toLowerCase()) ||
      lower.includes(sp.name.toLowerCase()) ||
      lower.includes(firstName) ||
      lower.includes(lastName)
    ) {
      return sp.id;
    }
  }
  return undefined;
}

/**
 * Processes a single user chat message through the grounded OpenClaw simulator,
 * executing real ApexBook API calls and returning the bot's reply + tool call traces.
 *
 * @param {string} rawInput - Customer chat message.
 * @param {OpenClawConversationState} prevState - Current multi-turn draft state.
 * @returns {Promise<OpenClawReply>} Grounded reply, tool traces, quick replies, and next state.
 */
export async function processOpenClawMessage(
  rawInput: string,
  prevState: OpenClawConversationState
): Promise<OpenClawReply> {
  const input = rawInput.trim();
  const lower = input.toLowerCase();
  const traces: ToolCallTrace[] = [];

  // 1. Explicit Scope Refusal Guardrail (system.md Rule #6)
  if (SCOPE_REFUSAL_REGEX.test(input)) {
    return {
      text:
        "I can only assist with standard ApexBook services, availability checks, bookings, and cancellations. " +
        "We do not provide medical/technical diagnoses, custom discounts, or online payment links — all standard rates in Philippine Pesos (₱) are settled on-site upon arrival. " +
        "For special inquiries, please speak directly with our front-desk staff.",
      traces,
      quickReplies: [
        "What services & rates do you offer?",
        "Book an appointment",
        "Check availability tomorrow"
      ],
      nextState: prevState
    };
  }

  // Allow users to reset mid-conversation cleanly
  if (/^(reset|start over|nevermind)$/i.test(input)) {
    return {
      text: "No problem! I cleared our draft. How can I help you today?",
      traces,
      quickReplies: [
        "What services & rates do you offer?",
        "Who is available tomorrow for Full Service Package?",
        "Book an appointment"
      ],
      nextState: { activeIntent: null }
    };
  }

  // Always ground catalog truth via apexbook_get_catalog before reasoning about services/staff
  const catStart = Date.now();
  const catalog = await fetchCatalog();
  const catalogTrace: ToolCallTrace = {
    toolName: "apexbook_get_catalog",
    statusCode: 200,
    ok: true,
    durationMs: Date.now() - catStart,
    summary: `Loaded ${catalog.services.length} services & ${catalog.specialists.length} specialists`
  };

  // Detect reference code (APX-XXX) and phone number candidates in the user's message.
  // Strip ISO YYYY-MM-DD dates first so dates like "2026-12-05" are never misread as phone numbers.
  const refMatch = /\b(APX-[A-Z0-9]{3})\b/i.exec(input);
  const inputWithoutIsoDates = input.replace(/\b\d{4}-\d{2}-\d{2}\b/g, "");
  const phoneTokenMatch = /\b(\d[\d\s-]{4,14}\d)\b/.exec(inputWithoutIsoDates);
  const sanitizedPhoneCandidate = phoneTokenMatch ? sanitizePhone(phoneTokenMatch[1]) : undefined;

  // 2. Lookup or Cancellation Intent (`apexbook_lookup_or_cancel`)
  const wantsCancel = /\bcancel\b/i.test(input) || prevState.activeIntent === "cancel";
  const wantsLookup =
    /\b(check|status|lookup|find)\b/i.test(input) && Boolean(refMatch || prevState.referenceCode);

  if (wantsCancel || wantsLookup || (refMatch && prevState.activeIntent !== "booking")) {
    const action: "lookup" | "cancel" = wantsCancel ? "cancel" : "lookup";
    const refCode = refMatch ? refMatch[1].toUpperCase() : prevState.referenceCode;
    const phone =
      sanitizedPhoneCandidate && PH_PHONE_REGEX.test(sanitizedPhoneCandidate)
        ? sanitizedPhoneCandidate
        : prevState.customerPhone;

    // Validate invalid phone if user typed digits that failed PH format
    if (sanitizedPhoneCandidate && !PH_PHONE_REGEX.test(sanitizedPhoneCandidate)) {
      return {
        text:
          `That doesn't look like a valid 11-digit Philippine mobile number. ` +
          `Please reply with your 11-digit mobile starting with 09 (e.g., 09189876543) to ${action} ${refCode ?? "your booking"}.`,
        traces,
        quickReplies: ["09189876543"],
        nextState: { activeIntent: action, referenceCode: refCode }
      };
    }

    if (!refCode) {
      return {
        text: `Sure! Please share your 6-character booking reference code (e.g., APX-204) and your 11-digit mobile number to ${action} your appointment.`,
        traces,
        quickReplies: ["Check booking APX-204 09189876543", "Cancel booking APX-204 09189876543"],
        nextState: { activeIntent: action }
      };
    }

    if (!phone) {
      return {
        text: `Got it (${refCode}). For security, please provide the 11-digit Philippine mobile number (09XXXXXXXXX) used for this booking.`,
        traces,
        quickReplies: ["09189876543", "09171234567"],
        nextState: { activeIntent: action, referenceCode: refCode }
      };
    }

    // Execute real apexbook_lookup_or_cancel tool call
    const toolStart = Date.now();
    try {
      const appt: Appointment =
        action === "lookup"
          ? await lookupAppointment(refCode, phone)
          : await updateAppointmentStatus(refCode, "Cancelled", {
              customerPhone: phone,
              source: "OPENCLAW_BOT"
            });

      traces.push({
        toolName: "apexbook_lookup_or_cancel",
        statusCode: 200,
        ok: true,
        durationMs: Date.now() - toolStart,
        summary: `${action.toUpperCase()} ${refCode} -> ${appt.status}`
      });

      const srv = catalog.services.find((s) => s.id === appt.serviceId);
      const sp = catalog.specialists.find((item) => item.id === appt.specialistId);

      const text =
        action === "cancel"
          ? `Your appointment **${appt.referenceCode}** (${srv?.name ?? appt.serviceId} with ${sp?.name ?? appt.specialistId} on ${formatDateLabel(appt.date)} at ${formatTime12h(appt.startTime)}) has been **Cancelled**. That time slot is now open again across both Web and OpenClaw.`
          : `Booking **${appt.referenceCode}** is currently **${appt.status}**.\n• Service: ${srv?.name ?? appt.serviceId} (${srv ? formatPhp(srv.pricePhp) : ""} pay on-site)\n• Specialist: ${sp?.name ?? appt.specialistId}\n• Schedule: ${formatDateLabel(appt.date)}, ${formatTime12h(appt.startTime)} – ${formatTime12h(appt.endTime)}\n• Customer: ${appt.customerName}`;

      return {
        text,
        traces,
        quickReplies:
          action === "lookup" && appt.status === "Confirmed"
            ? [`Cancel ${appt.referenceCode} ${phone}`, "Book another appointment"]
            : ["Book an appointment", "What services & rates do you offer?"],
        nextState: { activeIntent: null }
      };
    } catch (err: unknown) {
      const apiErr = err instanceof ApiError ? err : null;
      traces.push({
        toolName: "apexbook_lookup_or_cancel",
        statusCode: apiErr?.statusCode ?? 500,
        ok: false,
        durationMs: Date.now() - toolStart,
        summary: `${action.toUpperCase()} ${refCode} failed (${apiErr?.error ?? "ERROR"})`
      });
      return {
        text: `I couldn't complete that request: ${apiErr?.message ?? "Please verify your reference code and mobile number."}`,
        traces,
        quickReplies: ["What services & rates do you offer?", "Book an appointment"],
        nextState: { activeIntent: null }
      };
    }
  }

  // Extract entities from current message and merge with any active booking draft
  const detectedService = matchService(input, catalog.services);
  const detectedSpecialist = matchSpecialist(input, catalog.specialists);
  const detectedDate = extractManilaDate(input);
  const detectedTime = extractTime24h(input);

  // 3. Catalog Inquiry Intent (`apexbook_get_catalog`)
  const asksCatalog =
    /\b(service|services|catalog|price|prices|rate|rates|how much|menu|offer|specialist|staff)\b/i.test(
      input
    );
  const asksAvailability = /\b(available|availability|free|open|slot|slots|schedule|morning|afternoon)\b/i.test(
    input
  );
  const wantsBooking =
    /\b(book|reserve|appointment|schedule me)\b/i.test(input) ||
    prevState.activeIntent === "booking";

  if (asksCatalog && !asksAvailability && !wantsBooking) {
    traces.push(catalogTrace);
    const serviceLines = catalog.services
      .map(
        (s) =>
          `• **${s.name}** (${s.durationMinutes} mins) — **${formatPhp(s.pricePhp)}** pay on-site\n  _${s.description}_`
      )
      .join("\n");
    const staffLines = catalog.specialists
      .map((sp) => `• ${sp.name} (${sp.role})`)
      .join("\n");

    return {
      text: `Here is our live ApexBook service catalog (all rates settled on-site in ₱):\n\n${serviceLines}\n\n**Qualified Specialists:**\n${staffLines}`,
      traces,
      quickReplies: [
        "Who is available tomorrow for Full Service Package?",
        "Book Standard Consultation tomorrow",
        "Check availability today"
      ],
      nextState: { activeIntent: null }
    };
  }

  // 4. Availability Check Intent (`apexbook_check_availability`)
  if (asksAvailability && !wantsBooking) {
    traces.push(catalogTrace);
    const service = detectedService ?? catalog.services[0];
    const date = detectedDate ?? getManilaDateString(1);
    const specialistId = detectedSpecialist ?? "ANY";

    const availStart = Date.now();
    try {
      const avail = await fetchAvailability(date, service.id, specialistId);
      traces.push({
        toolName: "apexbook_check_availability",
        statusCode: 200,
        ok: true,
        durationMs: Date.now() - availStart,
        summary: `${service.name} on ${date} (${specialistId})`
      });

      const openSlots = avail.slots.filter((s) => s.available);
      const morningFiltered = lower.includes("morning")
        ? openSlots.filter((s) => parseInt(s.startTime.split(":")[0], 10) < 12)
        : openSlots;
      const displaySlots = (morningFiltered.length > 0 ? morningFiltered : openSlots).slice(0, 6);

      if (displaySlots.length === 0) {
        return {
          text: `Sorry, there are no open slots for **${service.name}** on **${formatDateLabel(date)}**. Would you like to check another date?`,
          traces,
          quickReplies: ["Check availability tomorrow", "What services & rates do you offer?"],
          nextState: { activeIntent: null }
        };
      }

      const slotList = displaySlots
        .map((s) => `• **${formatTime12h(s.startTime)}** (${s.startTime}–${s.endTime})`)
        .join("\n");

      return {
        text: `Live open slots for **${service.name}** (${formatPhp(service.pricePhp)}, ${service.durationMinutes} mins) on **${formatDateLabel(date)}**:\n\n${slotList}\n\nTap any time below to book it directly!`,
        traces,
        quickReplies: displaySlots
          .slice(0, 4)
          .map((s) => `Book ${service.name} on ${date} at ${s.startTime}`),
        nextState: {
          activeIntent: "booking",
          serviceId: service.id,
          specialistId,
          date
        }
      };
    } catch (err: unknown) {
      const apiErr = err instanceof ApiError ? err : null;
      traces.push({
        toolName: "apexbook_check_availability",
        statusCode: apiErr?.statusCode ?? 500,
        ok: false,
        durationMs: Date.now() - availStart,
        summary: apiErr?.message ?? "Availability lookup failed"
      });
      return {
        text: `I couldn't check availability: ${apiErr?.message ?? "Please try another specialist or service."}`,
        traces,
        quickReplies: ["What services & rates do you offer?"],
        nextState: { activeIntent: null }
      };
    }
  }

  // 5. Guided & Direct Booking Intent (`apexbook_create_booking`)
  if (wantsBooking || detectedService || detectedTime) {
    const next: OpenClawConversationState = {
      ...prevState,
      activeIntent: "booking",
      serviceId: detectedService?.id ?? prevState.serviceId,
      specialistId: detectedSpecialist ?? prevState.specialistId ?? "ANY",
      date: detectedDate ?? prevState.date,
      startTime: detectedTime ?? prevState.startTime
    };

    // Extract customer name & phone if user supplied them (e.g., "Juan Dela Cruz 09171234567")
    if (sanitizedPhoneCandidate) {
      if (!PH_PHONE_REGEX.test(sanitizedPhoneCandidate)) {
        return {
          text:
            "That mobile number doesn't match the 11-digit Philippine format (`09XXXXXXXXX`). " +
            "Please reply with your full name and a valid 11-digit number starting with `09` (e.g., `Maria Santos 09171234567`).",
          traces,
          quickReplies: ["Maria Santos 09171234567", "Juan Dela Cruz 09185551234"],
          nextState: next
        };
      }
      next.customerPhone = sanitizedPhoneCandidate;

      // Infer customer name from text before/around the phone number when not yet collected
      if (!next.customerName && phoneTokenMatch) {
        const stripped = input
          .replace(phoneTokenMatch[0], "")
          .replace(
            /\b(book|appointment|tomorrow|today|at|on|with|for|standard consultation|full service package|priority express session|comprehensive assessment|any available|dr\.?\s*camille(\s*reyes)?|marco(\s*bautista)?|bianca(\s*lim)?|\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}(\s*(am|pm))?)\b/gi,
            " "
          )
          .replace(/[,|-]/g, " ")
          .replace(/\s+/g, " ")
          .trim();

        if (stripped.length >= 2) {
          next.customerName = stripped;
        }
      }
    } else if (
      prevState.activeIntent === "booking" &&
      next.serviceId &&
      next.date &&
      next.startTime &&
      !next.customerName &&
      !detectedService &&
      !detectedTime &&
      input.length >= 2
    ) {
      next.customerName = input;
    }

    // Step A: Ask for service if missing
    if (!next.serviceId) {
      traces.push(catalogTrace);
      return {
        text: "I'd be happy to book an appointment for you! Which service would you like?",
        traces,
        quickReplies: catalog.services.map(
          (s) => `${s.name} (${formatPhp(s.pricePhp)})`
        ),
        nextState: next
      };
    }

    const service = catalog.services.find((s) => s.id === next.serviceId) ?? catalog.services[0];

    // Step B: Ask for date & open slot if missing (grounded via apexbook_check_availability)
    if (!next.date || !next.startTime) {
      const targetDate = next.date ?? getManilaDateString(1);
      next.date = targetDate;

      const availStart = Date.now();
      let avail;
      try {
        avail = await fetchAvailability(targetDate, service.id, next.specialistId ?? "ANY");
        traces.push({
          toolName: "apexbook_check_availability",
          statusCode: 200,
          ok: true,
          durationMs: Date.now() - availStart,
          summary: `Checked open slots for ${service.name} on ${targetDate}`
        });
      } catch (err: unknown) {
        // Handle specialist ineligibility (422) or invalid date cleanly without crashing the chat turn
        const apiErr = err instanceof ApiError ? err : null;
        traces.push({
          toolName: "apexbook_check_availability",
          statusCode: apiErr?.statusCode ?? 500,
          ok: false,
          durationMs: Date.now() - availStart,
          summary: apiErr?.message ?? "Availability lookup failed"
        });

        const qualifiedNames = catalog.specialists
          .filter((sp) => sp.serviceIds.includes(service.id))
          .map((sp) => sp.name);

        return {
          text:
            `I couldn't check availability: ${apiErr?.message ?? "Please pick another specialist or date."}` +
            (qualifiedNames.length > 0
              ? `\n\nQualified specialists for **${service.name}**: ${qualifiedNames.join(", ")}. Would you like to check with **Any Available** instead?`
              : ""),
          traces,
          quickReplies: [
            `Book ${service.name} with Any Available on ${targetDate}`,
            "What services & rates do you offer?"
          ],
          nextState: {
            ...next,
            specialistId: "ANY",
            startTime: undefined
          }
        };
      }

      const openSlots = avail.slots.filter((s) => s.available).slice(0, 5);
      if (openSlots.length === 0) {
        // Distinguish elapsed operating-hour slots (e.g., evening Manila time) from fully booked schedules
        const allSlotsElapsed =
          avail.slots.length > 0 &&
          avail.slots.every((s) => isPastManilaSlot(targetDate, s.startTime));

        return {
          text: allSlotsElapsed
            ? `All operating-hour slots (\`09:00–18:00\` Asia/Manila) for **${service.name}** on **${formatDateLabel(targetDate)}** have already passed. Would you like to book for tomorrow or another date?`
            : `All slots for **${service.name}** on **${formatDateLabel(targetDate)}** are currently taken. Please pick another date (YYYY-MM-DD).`,
          traces,
          quickReplies: [`Tomorrow (${getManilaDateString(1)})`, getManilaDateString(2)],
          nextState: { ...next, date: undefined, startTime: undefined }
        };
      }

      return {
        text: `Great choice — **${service.name}** (${service.durationMinutes} mins, ${formatPhp(service.pricePhp)} pay on-site).\nWhich open slot on **${formatDateLabel(targetDate)}** works best for you?`,
        traces,
        quickReplies: openSlots.map((s) => `${s.startTime} (${formatTime12h(s.startTime)})`),
        nextState: next
      };
    }

    // Step C: Ask for customer name & 11-digit PH mobile number
    if (!next.customerName || !next.customerPhone) {
      return {
        text:
          `Almost done! To lock **${service.name}** on **${formatDateLabel(next.date)}** at **${formatTime12h(next.startTime)}**, ` +
          `please reply with your **full name** and **11-digit Philippine mobile number** (e.g., \`Alex Rivera 09171234567\`).`,
        traces,
        quickReplies: ["Alex Rivera 09171234567", "Elena Cruz 09182223344"],
        nextState: next
      };
    }

    // Step D: Execute deterministic `apexbook_create_booking` tool call!
    const bookStart = Date.now();
    try {
      const created = await createAppointment({
        serviceId: service.id,
        specialistId: next.specialistId ?? "ANY",
        date: next.date,
        startTime: next.startTime,
        customerName: next.customerName,
        customerPhone: next.customerPhone,
        notes: "Booked via OpenClaw AI Assistant",
        source: "OPENCLAW_BOT"
      });

      traces.push({
        toolName: "apexbook_create_booking",
        statusCode: 201,
        ok: true,
        durationMs: Date.now() - bookStart,
        summary: `201 Created -> ${created.referenceCode} (${created.specialistId})`
      });

      const assignedSpecialist = catalog.specialists.find(
        (sp) => sp.id === created.specialistId
      );

      return {
        text:
          `Confirmed! Your appointment is now locked on the live ApexBook schedule.\n\n` +
          `• **Reference Code:** \`${created.referenceCode}\`\n` +
          `• **Service:** ${service.name} (${formatPhp(service.pricePhp)} payable on-site)\n` +
          `• **Specialist:** ${assignedSpecialist?.name ?? created.specialistId}\n` +
          `• **Schedule:** ${formatDateLabel(created.date)}, ${formatTime12h(created.startTime)} – ${formatTime12h(created.endTime)}\n` +
          `• **Customer:** ${created.customerName} (${created.customerPhone})\n\n` +
          `Switch to **Customer View** or **Admin View** to see this slot blocked and attributed to **OpenClaw AI** in real time!`,
        traces,
        quickReplies: [
          `Check ${created.referenceCode} ${created.customerPhone}`,
          `Cancel ${created.referenceCode} ${created.customerPhone}`,
          "Book another appointment"
        ],
        nextState: { activeIntent: null }
      };
    } catch (err: unknown) {
      const apiErr = err instanceof ApiError ? err : null;
      traces.push({
        toolName: "apexbook_create_booking",
        statusCode: apiErr?.statusCode ?? 500,
        ok: false,
        durationMs: Date.now() - bookStart,
        summary: `${apiErr?.statusCode ?? 500} ${apiErr?.error ?? "ERROR"}`
      });

      // Deterministic 409 Conflict Recovery using server-provided suggestedSlots
      if (apiErr?.statusCode === 409 && apiErr.suggestedSlots && apiErr.suggestedSlots.length > 0) {
        return {
          text:
            `That **${formatTime12h(next.startTime)}** slot was just taken! ` +
            `Here are the nearest available times on **${formatDateLabel(next.date)}** — tap one to book immediately:`,
          traces,
          quickReplies: apiErr.suggestedSlots.map(
            (alt) => `${alt} (${formatTime12h(alt)})`
          ),
          nextState: {
            ...next,
            startTime: undefined
          }
        };
      }

      return {
        text: `I couldn't complete that booking: ${apiErr?.message ?? "Please try another time slot."}`,
        traces,
        quickReplies: ["Check availability tomorrow", "What services & rates do you offer?"],
        nextState: { activeIntent: null }
      };
    }
  }

  // Fallback helpful welcome guidance
  return {
    text:
      "Hi! I'm the **OpenClaw AI Booking Assistant** for ApexBook. " +
      "I can quote live service rates in `₱`, check real-time specialist availability, book appointments (returning an `APX-XXX` code), or look up/cancel bookings. What would you like to do?",
    traces,
    quickReplies: [
      "What services & rates do you offer?",
      "Who is available tomorrow for Full Service Package?",
      "Book an appointment",
      "Check booking APX-204 09189876543",
      "Can I pay via GCash or get a discount?"
    ],
    nextState: prevState
  };
}
