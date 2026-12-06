/**
 * @file e2e.test.ts
 * @description Comprehensive End-to-End (E2E) verification suite for the ApexBook OpenClaw
 * skill manifest (`openclaw/skill.json`), system prompt (`openclaw/prompts/system.md`),
 * deterministic tool execution adapter (`openclaw/adapter.ts`), and interactive
 * conversational engine (`client/src/components/ChatSimulator/openclawEngine.ts`).
 *
 * Spins up an isolated live Express + SQLite server (`createApp`) and live SSE stream
 * (`GET /api/events`) to verify zero-hallucination bookings, < 1.5s cross-channel sync,
 * Web vs. OpenClaw race recovery, PH phone validation, ownership-verified cancellations,
 * and out-of-scope guardrails.
 *
 * Architecture Role: OpenClaw Agent Tier — Automated End-to-End QA Harness.
 * Target Timezone: Asia/Manila (UTC+8)
 * Currency Standard: Philippine Peso (₱)
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import type {
  Appointment,
  AvailabilityResponse,
  CatalogResponse,
  DemoResetResponse
} from "@apexbook/shared";

// Point SQLite to an isolated temporary database before importing server modules
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "apexbook-openclaw-e2e-"));
process.env.DATABASE_PATH = path.join(tempDir, "openclaw-e2e.db");

import { createApp } from "../server/src/index.js";
import { closeDatabase } from "../server/src/db/database.js";
import { getManilaDateString } from "../server/src/db/seeder.js";
import {
  executeOpenClawTool,
  OPENCLAW_TOOL_NAMES,
  validateSkillManifest,
  type OpenClawSkillManifest
} from "./adapter.js";
import {
  processOpenClawMessage,
  type OpenClawConversationState
} from "../client/src/components/ChatSimulator/openclawEngine.ts";
import { buildApiUrl } from "../client/src/api/client.ts";

/** Absolute path to the `openclaw/` directory for manifest & prompt loading. */
const OPENCLAW_DIR = path.dirname(fileURLToPath(import.meta.url));

/** Active ephemeral HTTP server instance running ApexBook Core API. */
let server: http.Server;

/** Base URL pointing to the ephemeral test server (e.g., "http://127.0.0.1:45123"). */
let baseUrl: string;

/**
 * Opens a live SSE connection to `GET /api/events` and exposes a listener helper
 * measuring exact event delivery latency in milliseconds.
 *
 * @returns {Promise<{ waitForEvent: (eventName: string, timeoutMs?: number) => Promise<{ data: string; elapsedMs: number }>; close: () => void }>}
 */
function connectSSE(): Promise<{
  waitForEvent: (
    eventName: string,
    timeoutMs?: number
  ) => Promise<{ data: string; elapsedMs: number }>;
  close: () => void;
}> {
  return new Promise((resolve, reject) => {
    const req = http.get(`${baseUrl}/api/events`, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`SSE connection failed with HTTP ${res.statusCode}`));
        return;
      }

      res.setEncoding("utf-8");
      let buffer = "";
      const listeners: Array<{
        eventName: string;
        startedAt: number;
        resolve: (value: { data: string; elapsedMs: number }) => void;
      }> = [];

      res.on("data", (chunk: string) => {
        buffer += chunk;
        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          const eventMatch = /^event:\s*(.+)$/m.exec(frame);
          const dataMatch = /^data:\s*(.+)$/m.exec(frame);
          if (!eventMatch || !dataMatch) {
            continue;
          }

          const incomingEvent = eventMatch[1].trim();
          const incomingData = dataMatch[1].trim();

          // Resolve waiting listeners registered for this event name
          for (let i = listeners.length - 1; i >= 0; i--) {
            if (listeners[i].eventName === incomingEvent) {
              const target = listeners.splice(i, 1)[0];
              target.resolve({
                data: incomingData,
                elapsedMs: Date.now() - target.startedAt
              });
            }
          }
        }
      });

      resolve({
        waitForEvent: (eventName: string, timeoutMs = 1500) =>
          new Promise((resEvent, rejEvent) => {
            const startedAt = Date.now();
            const timer = setTimeout(() => {
              rejEvent(
                new Error(`Timed out waiting for SSE event "${eventName}" after ${timeoutMs}ms`)
              );
            }, timeoutMs);

            listeners.push({
              eventName,
              startedAt,
              resolve: (val) => {
                clearTimeout(timer);
                resEvent(val);
              }
            });
          }),
        close: () => {
          req.destroy();
        }
      });
    });

    req.on("error", reject);
  });
}

/**
 * Resets the ephemeral ApexBook SQLite store back to its deterministic seed state.
 *
 * @returns {Promise<DemoResetResponse>} Seed reset summary counts.
 */
async function resetDemoState(): Promise<DemoResetResponse> {
  const res = await fetch(`${baseUrl}/api/demo/reset`, { method: "POST" });
  assert.equal(res.status, 200, "Demo reset must return HTTP 200");
  return (await res.json()) as DemoResetResponse;
}

describe("OpenClaw Skill Manifest, System Prompt & End-to-End Integration", () => {
  before(async () => {
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const address = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeDatabase();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("Manifest & Prompt Integrity: validates openclaw/skill.json schema and openclaw/prompts/system.md guardrails", () => {
    const manifestPath = path.join(OPENCLAW_DIR, "skill.json");
    const rawManifest = fs.readFileSync(manifestPath, "utf-8");
    const parsedManifest = JSON.parse(rawManifest) as OpenClawSkillManifest;

    // 1. Validate complete manifest structure via shared validator
    const validation = validateSkillManifest(parsedManifest);
    assert.equal(
      validation.valid,
      true,
      `skill.json must pass validation; errors: ${validation.errors.join("; ")}`
    );

    // 2. Verify referenced prompt and adapter files exist relative to openclaw/
    const promptPath = path.resolve(OPENCLAW_DIR, parsedManifest.systemPromptPath);
    const adapterPath = path.resolve(OPENCLAW_DIR, parsedManifest.adapterPath);
    assert.equal(fs.existsSync(promptPath), true, "systemPromptPath must resolve to an existing file");
    assert.equal(fs.existsSync(adapterPath), true, "adapterPath must resolve to an existing file");

    // 3. Verify all critical SRS 5.2 & BRS 5 guardrails are explicitly documented in system.md
    const promptText = fs.readFileSync(promptPath, "utf-8");
    for (const toolName of OPENCLAW_TOOL_NAMES) {
      assert.ok(promptText.includes(toolName), `system.md must document tool "${toolName}"`);
    }
    assert.ok(promptText.includes("Asia/Manila"), "system.md must mandate Asia/Manila timezone");
    assert.ok(promptText.includes("₱"), "system.md must mandate Philippine Peso (₱) formatting");
    assert.ok(promptText.includes("09XXXXXXXXX"), "system.md must mandate 11-digit PH mobile format");
    assert.ok(promptText.includes("APX-XXX"), "system.md must specify APX-XXX reference format");
    assert.ok(promptText.includes("201"), "system.md must require HTTP 201 before confirming bookings");
    assert.ok(promptText.includes("suggestedSlots"), "system.md must cover 409 suggestedSlots recovery");
    assert.ok(/gcash/i.test(promptText), "system.md must explicitly refuse online payment links");
    assert.ok(/discount/i.test(promptText), "system.md must explicitly refuse custom discounts");
    assert.ok(/diagnos/i.test(promptText), "system.md must explicitly refuse medical/technical diagnosis");
  });

  it("E2E Tool Flow: catalog -> availability -> atomic booking -> SSE sync (<1.5s) -> lookup -> cancel -> slot release", async () => {
    await resetDemoState();
    const tomorrow = getManilaDateString(1);
    const sse = await connectSSE();

    try {
      // 1. Catalog lookup via apexbook_get_catalog
      const catalogRes = await executeOpenClawTool("apexbook_get_catalog", {}, baseUrl);
      assert.equal(catalogRes.ok, true);
      assert.equal(catalogRes.statusCode, 200);
      const catalog = catalogRes.data as CatalogResponse;
      assert.equal(catalog.services.length, 4);
      assert.equal(catalog.specialists.length, 3);
      assert.deepEqual(
        catalog.services.map((s) => s.pricePhp),
        [500, 800, 1200, 2000]
      );

      // 2. Availability lookup via apexbook_check_availability (verifies closing boundary & FR-03)
      const availRes = await executeOpenClawTool(
        "apexbook_check_availability",
        { date: tomorrow, serviceId: "srv-02", specialistId: "ANY" },
        baseUrl
      );
      assert.equal(availRes.ok, true);
      assert.equal(availRes.statusCode, 200);
      const avail = availRes.data as AvailabilityResponse;
      assert.equal(avail.durationMinutes, 60);
      assert.equal(
        avail.slots.some((s) => s.startTime === "17:30"),
        false,
        "60-min service must not expose 17:30 start time"
      );
      assert.equal(
        avail.slots.some((s) => s.startTime === "17:00"),
        true,
        "60-min service must allow 17:00–18:00 closing boundary slot"
      );

      // Ineligible specialist (stf-03 cannot perform srv-04) returns 422 ERR_SPECIALIST_INELIGIBLE
      const ineligibleRes = await executeOpenClawTool(
        "apexbook_check_availability",
        { date: tomorrow, serviceId: "srv-04", specialistId: "stf-03" },
        baseUrl
      );
      assert.equal(ineligibleRes.ok, false);
      assert.equal(ineligibleRes.statusCode, 422);
      assert.equal(ineligibleRes.error?.error, "ERR_SPECIALIST_INELIGIBLE");

      // 3. Create appointment via apexbook_create_booking & verify SSE BOOKING_CREATED < 1.5s
      const createdSsePromise = sse.waitForEvent("BOOKING_CREATED", 1500);
      const createRes = await executeOpenClawTool(
        "apexbook_create_booking",
        {
          serviceId: "srv-01",
          specialistId: "ANY",
          date: tomorrow,
          startTime: "11:30",
          customerName: "Clarisse Mendoza",
          customerPhone: "0917-555-0199",
          notes: "Booked through OpenClaw E2E test"
        },
        baseUrl
      );

      assert.equal(createRes.ok, true);
      assert.equal(createRes.statusCode, 201);
      const created = createRes.data as Appointment;
      assert.match(created.referenceCode, /^APX-[A-Z0-9]{3}$/);
      assert.equal(created.source, "OPENCLAW_BOT");
      assert.equal(created.status, "Confirmed");
      assert.equal(created.customerPhone, "09175550199");
      assert.equal(created.specialistId, "stf-03", "ANY balancer must assign least-busy eligible specialist");

      const createdSse = await createdSsePromise;
      assert.ok(createdSse.elapsedMs < 1500, "SSE BOOKING_CREATED must arrive in < 1500ms");
      const ssePayload = JSON.parse(createdSse.data) as Appointment;
      assert.equal(ssePayload.referenceCode, created.referenceCode);
      assert.equal(ssePayload.source, "OPENCLAW_BOT");

      // Confirm slot is immediately blocked on Web Portal availability query
      const blockedCheck = await executeOpenClawTool(
        "apexbook_check_availability",
        { date: tomorrow, serviceId: "srv-01", specialistId: "stf-03" },
        baseUrl
      );
      const blockedSlot = (blockedCheck.data as AvailabilityResponse).slots.find(
        (s) => s.startTime === "11:30"
      );
      assert.equal(blockedSlot?.available, false, "OpenClaw booking must block slot immediately");

      // 4. Phone-verified lookup & security checks via apexbook_lookup_or_cancel
      const wrongPhoneLookup = await executeOpenClawTool(
        "apexbook_lookup_or_cancel",
        {
          action: "lookup",
          referenceCode: created.referenceCode,
          customerPhone: "09170000000"
        },
        baseUrl
      );
      assert.equal(wrongPhoneLookup.ok, false);
      assert.equal(wrongPhoneLookup.statusCode, 403);

      const validLookup = await executeOpenClawTool(
        "apexbook_lookup_or_cancel",
        {
          action: "lookup",
          referenceCode: created.referenceCode.toLowerCase(),
          customerPhone: "0917-555-0199"
        },
        baseUrl
      );
      assert.equal(validLookup.ok, true);
      assert.equal(validLookup.statusCode, 200);
      assert.equal((validLookup.data as Appointment).status, "Confirmed");

      // 5. Phone-verified cancellation -> SSE BOOKING_UPDATED < 1.5s -> immediate slot re-opening
      const wrongPhoneCancel = await executeOpenClawTool(
        "apexbook_lookup_or_cancel",
        {
          action: "cancel",
          referenceCode: created.referenceCode,
          customerPhone: "09170000000"
        },
        baseUrl
      );
      assert.equal(wrongPhoneCancel.ok, false);
      assert.equal(wrongPhoneCancel.statusCode, 403);

      const updatedSsePromise = sse.waitForEvent("BOOKING_UPDATED", 1500);
      const cancelRes = await executeOpenClawTool(
        "apexbook_lookup_or_cancel",
        {
          action: "cancel",
          referenceCode: created.referenceCode,
          customerPhone: "09175550199"
        },
        baseUrl
      );
      assert.equal(cancelRes.ok, true);
      assert.equal(cancelRes.statusCode, 200);
      assert.equal((cancelRes.data as Appointment).status, "Cancelled");

      const updatedSse = await updatedSsePromise;
      assert.ok(updatedSse.elapsedMs < 1500, "SSE BOOKING_UPDATED must arrive in < 1500ms");

      const reopenedCheck = await executeOpenClawTool(
        "apexbook_check_availability",
        { date: tomorrow, serviceId: "srv-01", specialistId: "stf-03" },
        baseUrl
      );
      const reopenedSlot = (reopenedCheck.data as AvailabilityResponse).slots.find(
        (s) => s.startTime === "11:30"
      );
      assert.equal(reopenedSlot?.available, true, "Cancelled OpenClaw booking must immediately free slot");
    } finally {
      sse.close();
    }
  });

  it("E2E Cross-Channel Race & Guardrails: Web vs OpenClaw 409 recovery, boundary, past date, and pre-flight validation", async () => {
    await resetDemoState();
    const tomorrow = getManilaDateString(1);
    const yesterday = getManilaDateString(-1);

    // 1. Concurrent Web Portal vs OpenClaw race on stf-01 at 13:00
    const webPromise = fetch(`${baseUrl}/api/appointments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        serviceId: "srv-02",
        specialistId: "stf-01",
        date: tomorrow,
        startTime: "13:00",
        customerName: "Web Race Customer",
        customerPhone: "09171112233",
        source: "WEB_PORTAL"
      })
    }).then(async (res) => ({ status: res.status, body: (await res.json()) as Record<string, unknown> }));

    const botPromise = executeOpenClawTool(
      "apexbook_create_booking",
      {
        serviceId: "srv-02",
        specialistId: "stf-01",
        date: tomorrow,
        startTime: "13:00",
        customerName: "OpenClaw Race Customer",
        customerPhone: "09184445566"
      },
      baseUrl
    );

    const [webResult, botResult] = await Promise.all([webPromise, botPromise]);
    const statuses = [webResult.status, botResult.statusCode].sort();
    assert.deepEqual(statuses, [201, 409], "Concurrent Web + OpenClaw race must yield 1 x 201 and 1 x 409");

    // Trigger deterministic 409 recovery via OpenClaw and immediately book suggestedSlots[0]
    const conflictCheck = await executeOpenClawTool(
      "apexbook_create_booking",
      {
        serviceId: "srv-02",
        specialistId: "stf-01",
        date: tomorrow,
        startTime: "13:00",
        customerName: "Recovery Customer",
        customerPhone: "09197778899"
      },
      baseUrl
    );
    assert.equal(conflictCheck.statusCode, 409);
    assert.equal(conflictCheck.error?.error, "ERR_SLOT_TAKEN");
    assert.ok(
      Array.isArray(conflictCheck.error?.suggestedSlots) &&
        conflictCheck.error.suggestedSlots.length > 0,
      "409 conflict must supply alternative suggestedSlots"
    );

    const recoveredSlot = conflictCheck.error.suggestedSlots[0];
    const recoveryBooking = await executeOpenClawTool(
      "apexbook_create_booking",
      {
        serviceId: "srv-02",
        specialistId: "stf-01",
        date: tomorrow,
        startTime: recoveredSlot,
        customerName: "Recovery Customer",
        customerPhone: "09197778899"
      },
      baseUrl
    );
    assert.equal(recoveryBooking.statusCode, 201);
    assert.match((recoveryBooking.data as Appointment).referenceCode, /^APX-[A-Z0-9]{3}$/);

    // 2. Pre-flight validation rejections (invalid PH phone & missing args never crash adapter)
    for (const badPhone of ["12345", "08123456789", "0917123456"]) {
      const badPhoneRes = await executeOpenClawTool(
        "apexbook_create_booking",
        {
          serviceId: "srv-01",
          specialistId: "stf-01",
          date: tomorrow,
          startTime: "16:00",
          customerName: "Invalid Phone User",
          customerPhone: badPhone
        },
        baseUrl
      );
      assert.equal(badPhoneRes.ok, false);
      assert.equal(badPhoneRes.statusCode, 422);
      assert.equal(badPhoneRes.error?.error, "VALIDATION_FAILED");
    }

    const missingArgsRes = await executeOpenClawTool("apexbook_lookup_or_cancel", {}, baseUrl);
    assert.equal(missingArgsRes.ok, false);
    assert.equal(missingArgsRes.statusCode, 422);
    assert.equal(missingArgsRes.error?.error, "VALIDATION_FAILED");

    // 3. Server domain boundary rejections via adapter
    const boundaryRes = await executeOpenClawTool(
      "apexbook_create_booking",
      {
        serviceId: "srv-04",
        specialistId: "stf-01",
        date: tomorrow,
        startTime: "17:00",
        customerName: "Boundary Tester",
        customerPhone: "09171234567"
      },
      baseUrl
    );
    assert.equal(boundaryRes.statusCode, 400);
    assert.equal(boundaryRes.error?.error, "ERR_EXCEEDS_OPERATING_HOURS");

    const intervalRes = await executeOpenClawTool(
      "apexbook_create_booking",
      {
        serviceId: "srv-01",
        specialistId: "stf-01",
        date: tomorrow,
        startTime: "09:15",
        customerName: "Interval Tester",
        customerPhone: "09171234567"
      },
      baseUrl
    );
    assert.equal(intervalRes.statusCode, 400);
    assert.equal(intervalRes.error?.error, "ERR_INVALID_SLOT_INTERVAL");

    const pastAvailRes = await executeOpenClawTool(
      "apexbook_check_availability",
      {
        date: yesterday,
        serviceId: "srv-01",
        specialistId: "stf-01"
      },
      baseUrl
    );
    assert.equal(pastAvailRes.statusCode, 200);
    const pastAvail = pastAvailRes.data as AvailabilityResponse;
    assert.equal(
      pastAvail.slots.every((s) => !s.available && s.availableSpecialistIds.length === 0),
      true,
      "OpenClaw availability check on a past date must mark all slots unavailable"
    );

    const pastDateRes = await executeOpenClawTool(
      "apexbook_create_booking",
      {
        serviceId: "srv-01",
        specialistId: "stf-01",
        date: yesterday,
        startTime: "10:00",
        customerName: "Past Date Tester",
        customerPhone: "09171234567"
      },
      baseUrl
    );
    assert.equal(pastDateRes.statusCode, 400);
    assert.equal(pastDateRes.error?.error, "ERR_PAST_DATE");

    // Pre-flight validation must enforce additionalProperties: false on all tools
    const extraKeyRes = await executeOpenClawTool(
      "apexbook_check_availability",
      {
        date: tomorrow,
        serviceId: "srv-01",
        hallucinatedFlag: true
      },
      baseUrl
    );
    assert.equal(extraKeyRes.ok, false);
    assert.equal(extraKeyRes.statusCode, 422);
    assert.equal(extraKeyRes.error?.error, "VALIDATION_FAILED");
  });

  it("E2E Conversational Engine: 3-turn grounded booking, invalid phone prompt, cancel, and scope refusal", async () => {
    await resetDemoState();

    // Route relative `/api/*` browser calls inside openclawEngine to our live ephemeral test server
    const originalFetch = globalThis.fetch;
    globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
      if (typeof input === "string" && input.startsWith("/")) {
        return originalFetch(`${baseUrl}${input}`, init);
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    try {
      let state: OpenClawConversationState = { activeIntent: null };

      // 1. Out-of-scope guardrail: GCash / discount refused with zero booking tool calls
      const refusal = await processOpenClawMessage(
        "Can I pay via GCash now and get a 20% discount?",
        state
      );
      assert.equal(refusal.traces.length, 0, "Scope refusal must not invoke booking tools");
      assert.ok(refusal.text.includes("₱"), "Scope refusal must mention on-site ₱ payment policy");
      assert.ok(!/APX-[A-Z0-9]{3}/.test(refusal.text), "Refusal must never output an APX-XXX code");

      // 2. Turn 1: Check availability tomorrow for Full Service Package
      const turn1 = await processOpenClawMessage(
        "Who is available tomorrow for Full Service Package?",
        state
      );
      state = turn1.nextState;
      assert.ok(
        turn1.traces.some((t) => t.toolName === "apexbook_check_availability" && t.ok),
        "Turn 1 must execute apexbook_check_availability"
      );
      assert.ok(turn1.text.includes("₱1,200"), "Turn 1 must quote grounded ₱1,200 catalog price");

      // 3. Turn 2: Click the bot's own ISO-date quick-reply chip ("Book Full Service Package on YYYY-MM-DD at HH:mm")
      // Regression check: ISO date must NOT be misparsed as an invalid Philippine mobile number
      assert.ok(turn1.quickReplies.length > 0, "Turn 1 must return clickable slot quick replies");
      const isoQuickReply = turn1.quickReplies[0];
      assert.match(isoQuickReply, /\d{4}-\d{2}-\d{2}/, "Quick reply should include an ISO date");
      const turn2 = await processOpenClawMessage(isoQuickReply, state);
      state = turn2.nextState;
      assert.ok(
        !turn2.text.includes("doesn't match the 11-digit Philippine format"),
        "ISO date in booking quick reply must not trigger invalid-phone error"
      );
      assert.ok(
        turn2.text.includes("Almost done!") && turn2.text.includes("11-digit"),
        "Turn 2 must advance to requesting customer name and 11-digit mobile"
      );

      // 4. Invalid phone guardrail: must prompt for 09XXXXXXXXX without calling create_booking
      const badPhoneTurn = await processOpenClawMessage("Maria Clara 08123456789", state);
      state = badPhoneTurn.nextState;
      assert.equal(
        badPhoneTurn.traces.some((t) => t.toolName === "apexbook_create_booking"),
        false,
        "Invalid phone must not trigger apexbook_create_booking"
      );
      assert.ok(!/APX-[A-Z0-9]{3}/.test(badPhoneTurn.text), "Must never hallucinate APX-XXX on invalid phone");

      // 5. Turn 3: Provide valid name + 11-digit PH mobile -> HTTP 201 + APX-XXX confirmation
      const turn3 = await processOpenClawMessage("Maria Clara 0917-888-9900", state);
      state = turn3.nextState;
      const createTrace = turn3.traces.find((t) => t.toolName === "apexbook_create_booking");
      assert.equal(createTrace?.statusCode, 201, "Valid 3-turn booking must return HTTP 201");
      const refMatch = /\b(APX-[A-Z0-9]{3})\b/.exec(turn3.text);
      assert.ok(refMatch, "Confirmed reply must include persisted APX-XXX reference code");

      // 6. Verify persisted booking exists in Admin API with OPENCLAW_BOT attribution
      const persistedRef = refMatch[1];
      const lookupTurn = await processOpenClawMessage(
        `Check ${persistedRef} 09178889900`,
        state
      );
      assert.ok(
        lookupTurn.traces.some((t) => t.toolName === "apexbook_lookup_or_cancel" && t.ok),
        "Lookup turn must execute apexbook_lookup_or_cancel"
      );
      assert.ok(lookupTurn.text.includes("Confirmed"));

      // 7. Cancel via natural chat and verify slot release
      const cancelTurn = await processOpenClawMessage(
        `Cancel ${persistedRef} 09178889900`,
        lookupTurn.nextState
      );
      assert.ok(
        cancelTurn.traces.some((t) => t.toolName === "apexbook_lookup_or_cancel" && t.ok),
        "Cancel turn must execute apexbook_lookup_or_cancel"
      );
      assert.ok(cancelTurn.text.includes("Cancelled"));

      // 8. Regression check: requesting an ineligible specialist during guided booking recovers gracefully (no uncaught throw)
      const ineligibleTurn = await processOpenClawMessage(
        "Book Comprehensive Assessment with Bianca Lim tomorrow",
        { activeIntent: null }
      );
      const failedAvailTrace = ineligibleTurn.traces.find(
        (t) => t.toolName === "apexbook_check_availability" && !t.ok
      );
      assert.equal(failedAvailTrace?.statusCode, 422, "Ineligible specialist must record a 422 trace");
      assert.ok(
        ineligibleTurn.text.includes("Qualified specialists"),
        "Ineligible specialist reply must suggest qualified specialists"
      );

      // 9. Regression check: client buildApiUrl resolves same-origin fallback, trailing slashes, and trailing /api cleanly
      assert.equal(buildApiUrl("/api/catalog", ""), "/api/catalog");
      assert.equal(
        buildApiUrl("/api/catalog", "http://localhost:3001"),
        "http://localhost:3001/api/catalog"
      );
      assert.equal(
        buildApiUrl("/api/events", "http://localhost:3001///"),
        "http://localhost:3001/api/events"
      );
      assert.equal(
        buildApiUrl("/api/admin/session", "http://localhost:3001/api/"),
        "http://localhost:3001/api/admin/session"
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
