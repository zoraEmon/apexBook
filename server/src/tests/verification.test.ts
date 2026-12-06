/**
 * @file verification.test.ts
 * @description Automated verification suite validating ApexBook SRS Section 6 (NFR-01–NFR-04)
 * and ARCHITECTURE.md Section 9 Test Cases (TC-01 through TC-05):
 *   - TC-01: Concurrency Lock (10 parallel POSTs -> 1 x 201, 9 x 409 with suggestedSlots)
 *   - TC-02: SSE Real-Time Sync Latency (< 1.5s) & Dynamic Slot Release on Cancellation
 *   - TC-03: Operating Boundary, Specialist Eligibility (FR-03), Past Date & ANY Load-Balancing
 *   - TC-04: Philippine Mobile Phone Validation & OpenClaw Cancellation Authorization
 *   - TC-05: Demo Reset Idempotency (3 consecutive resets -> 4 services, 3 specialists, 7 appts)
 *
 * Architecture Role: QA / Automated Verification Harness (isolated temp SQLite DB).
 * Target Timezone: Asia/Manila (UTC+8)
 */

import { randomBytes } from "node:crypto";
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import {
  APEXBOOK_ADMIN_KEY_HEADER,
  APEXBOOK_SOURCE_HEADER,
  getManilaNow,
  isPastManilaDate,
  timeToMinutes,
  type AdminSessionStatusResponse,
  type ApiErrorResponse,
  type Appointment,
  type AvailabilityResponse,
  type DemoResetResponse
} from "@apexbook/shared";

// Point SQLite to an isolated temporary database and provision an ephemeral per-run admin secret
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "apexbook-test-"));
process.env.DATABASE_PATH = path.join(tempDir, "test.db");
const TEST_ADMIN_API_KEY = randomBytes(24).toString("hex");
process.env.ADMIN_API_KEY = TEST_ADMIN_API_KEY;

import { createApp } from "../index.js";
import { closeDatabase } from "../db/database.js";
import { getManilaDateString } from "../db/seeder.js";
import {
  clearAllAdminAuthRateLimits,
  MAX_FAILED_ADMIN_AUTH_ATTEMPTS
} from "../services/adminAuth.js";

/** Reusable server-verified admin headers for authenticated Admin Dashboard test requests. */
const ADMIN_AUTH_HEADERS: Record<string, string> = {
  [APEXBOOK_ADMIN_KEY_HEADER]: TEST_ADMIN_API_KEY,
  [APEXBOOK_SOURCE_HEADER]: "ADMIN_DASHBOARD"
};

/** Active ephemeral HTTP test server instance. */
let server: http.Server;

/** Base URL pointing to the ephemeral test server (e.g., "http://127.0.0.1:41234"). */
let baseUrl: string;

/**
 * Helper to execute JSON HTTP requests against the ephemeral test server.
 *
 * @template T Expected JSON response shape.
 * @param {string} urlPath - Relative API path (e.g., "/api/catalog").
 * @param {RequestInit} [options] - Optional fetch request options.
 * @returns {Promise<{ status: number; body: T }>} HTTP status code and parsed JSON body.
 */
async function apiRequest<T>(
  urlPath: string,
  options: RequestInit = {}
): Promise<{ status: number; body: T; headers: Headers }> {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  const body = (await res.json()) as T;
  return { status: res.status, body, headers: res.headers };
}

/**
 * Opens an SSE stream to GET /api/events and resolves with a helper that waits for
 * a specific named SSE event type along with elapsed delivery latency.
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
        reject(new Error(`SSE connection failed with status ${res.statusCode}`));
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

          // Resolve any waiting listener matching this event name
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
              rejEvent(new Error(`Timed out waiting for SSE event "${eventName}" after ${timeoutMs}ms`));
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

describe("ApexBook Verification Matrix (TC-01 through TC-07)", () => {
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

  it("TC-01 (NFR-01): 10 concurrent POST /api/appointments produce 1 x 201 and 9 x 409 with suggestedSlots", async () => {
    // Reset to clean seed state before concurrency burst
    await apiRequest<DemoResetResponse>("/api/demo/reset", { method: "POST" });

    // Choose a free slot on TOMORROW for Dr. Camille Reyes (stf-01 is busy 09:30-11:00 on tomorrow)
    const tomorrow = getManilaDateString(1);
    const payload = {
      serviceId: "srv-01",
      specialistId: "stf-01",
      date: tomorrow,
      startTime: "11:30",
      customerName: "Concurrency Tester",
      customerPhone: "09171234567",
      notes: "Parallel race test",
      source: "OPENCLAW_BOT"
    };

    // Launch 10 simultaneous booking requests
    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        apiRequest<Appointment | ApiErrorResponse>("/api/appointments", {
          method: "POST",
          body: JSON.stringify(payload)
        })
      )
    );

    const created = responses.filter((r) => r.status === 201);
    const conflicts = responses.filter((r) => r.status === 409);

    assert.equal(created.length, 1, "Exactly one request must succeed with 201 Created");
    assert.equal(conflicts.length, 9, "Exactly nine requests must fail with 409 Conflict");

    const winner = created[0].body as Appointment;
    assert.match(winner.referenceCode, /^APX-[A-Z0-9]{3}$/);

    for (const conflict of conflicts) {
      const errBody = conflict.body as ApiErrorResponse;
      assert.equal(errBody.error, "ERR_SLOT_TAKEN");
      assert.ok(
        Array.isArray(errBody.suggestedSlots) && errBody.suggestedSlots.length > 0,
        "409 Conflict must include alternative suggestedSlots"
      );
    }
  });

  it("TC-02 (NFR-02): SSE delivers BOOKING_CREATED & BOOKING_UPDATED in < 1.5s and cancellation releases slot", async () => {
    await apiRequest<DemoResetResponse>("/api/demo/reset", { method: "POST" });

    const sse = await connectSSE();
    try {
      const tomorrow = getManilaDateString(1);

      // Register SSE listener before triggering OpenClaw booking
      const createdEventPromise = sse.waitForEvent("BOOKING_CREATED", 1500);

      const bookingRes = await apiRequest<Appointment>("/api/appointments", {
        method: "POST",
        body: JSON.stringify({
          serviceId: "srv-01",
          specialistId: "stf-03",
          date: tomorrow,
          startTime: "10:00",
          customerName: "SSE Sync Customer",
          customerPhone: "09181112233",
          source: "OPENCLAW_BOT"
        })
      });

      assert.equal(bookingRes.status, 201);
      const createdEvent = await createdEventPromise;
      assert.ok(
        createdEvent.elapsedMs < 1500,
        `SSE BOOKING_CREATED latency (${createdEvent.elapsedMs}ms) must be < 1500ms`
      );
      const parsedCreated = JSON.parse(createdEvent.data) as Appointment;
      assert.equal(parsedCreated.referenceCode, bookingRes.body.referenceCode);

      // Verify slot is now blocked in GET /api/availability
      const blockedAvail = await apiRequest<AvailabilityResponse>(
        `/api/availability?date=${tomorrow}&serviceId=srv-01&specialistId=stf-03`
      );
      const bookedSlot = blockedAvail.body.slots.find((s) => s.startTime === "10:00");
      assert.equal(bookedSlot?.available, false, "Booked slot must immediately be unavailable");

      // Cancel booking and verify SSE BOOKING_UPDATED + slot release
      const updatedEventPromise = sse.waitForEvent("BOOKING_UPDATED", 1500);
      const cancelRes = await apiRequest<Appointment>(
        `/api/appointments/${bookingRes.body.referenceCode}/status`,
        {
          method: "PATCH",
          headers: { "X-ApexBook-Source": "OPENCLAW_BOT" },
          body: JSON.stringify({
            status: "Cancelled",
            customerPhone: "09181112233",
            source: "OPENCLAW_BOT"
          })
        }
      );

      assert.equal(cancelRes.status, 200);
      assert.equal(cancelRes.body.status, "Cancelled");

      const updatedEvent = await updatedEventPromise;
      assert.ok(
        updatedEvent.elapsedMs < 1500,
        `SSE BOOKING_UPDATED latency (${updatedEvent.elapsedMs}ms) must be < 1500ms`
      );

      // Verify slot is immediately re-opened
      const reopenedAvail = await apiRequest<AvailabilityResponse>(
        `/api/availability?date=${tomorrow}&serviceId=srv-01&specialistId=stf-03`
      );
      const releasedSlot = reopenedAvail.body.slots.find((s) => s.startTime === "10:00");
      assert.equal(releasedSlot?.available, true, "Cancelled slot must immediately re-open");
    } finally {
      sse.close();
    }
  });

  it("TC-03 (NFR-03): Enforces operating hours boundary, specialist eligibility (FR-03), past dates, and ANY load-balancing", async () => {
    await apiRequest<DemoResetResponse>("/api/demo/reset", { method: "POST" });
    const tomorrow = getManilaDateString(1);
    const yesterday = getManilaDateString(-1);

    // 1. 90-minute service (srv-04) starting at 17:00 exceeds 18:00 closing boundary
    const boundaryRes = await apiRequest<ApiErrorResponse>("/api/appointments", {
      method: "POST",
      body: JSON.stringify({
        serviceId: "srv-04",
        specialistId: "stf-01",
        date: tomorrow,
        startTime: "17:00",
        customerName: "Boundary Check",
        customerPhone: "09171234567",
        source: "WEB_PORTAL"
      })
    });
    assert.equal(boundaryRes.status, 400);
    assert.equal(boundaryRes.body.error, "ERR_EXCEEDS_OPERATING_HOURS");

    // 2. Non-30-minute interval alignment (09:15) rejected with 400
    const intervalRes = await apiRequest<ApiErrorResponse>("/api/appointments", {
      method: "POST",
      body: JSON.stringify({
        serviceId: "srv-01",
        specialistId: "stf-01",
        date: tomorrow,
        startTime: "09:15",
        customerName: "Interval Check",
        customerPhone: "09171234567",
        source: "WEB_PORTAL"
      })
    });
    assert.equal(intervalRes.status, 400);
    assert.equal(intervalRes.body.error, "ERR_INVALID_SLOT_INTERVAL");

    // 3. Ineligible specialist (stf-03 cannot perform srv-04) rejected with 422 on availability & booking
    const ineligibleAvail = await apiRequest<ApiErrorResponse>(
      `/api/availability?date=${tomorrow}&serviceId=srv-04&specialistId=stf-03`
    );
    assert.equal(ineligibleAvail.status, 422);
    assert.equal(ineligibleAvail.body.error, "ERR_SPECIALIST_INELIGIBLE");

    const ineligibleBooking = await apiRequest<ApiErrorResponse>("/api/appointments", {
      method: "POST",
      body: JSON.stringify({
        serviceId: "srv-04",
        specialistId: "stf-03",
        date: tomorrow,
        startTime: "10:00",
        customerName: "Ineligible Check",
        customerPhone: "09171234567",
        source: "WEB_PORTAL"
      })
    });
    assert.equal(ineligibleBooking.status, 422);
    assert.equal(ineligibleBooking.body.error, "ERR_SPECIALIST_INELIGIBLE");

    // 4. Past date rejected with 400 ERR_PAST_DATE (NFR-03) and past availability marked unavailable
    const pastAvailRes = await apiRequest<AvailabilityResponse>(
      `/api/availability?date=${yesterday}&serviceId=srv-01&specialistId=stf-01`
    );
    assert.equal(pastAvailRes.status, 200);
    assert.ok(pastAvailRes.body.slots.length > 0, "Past date still returns slot grid");
    assert.equal(
      pastAvailRes.body.slots.every((s) => !s.available && s.availableSpecialistIds.length === 0),
      true,
      "All slots on a past Manila date must be marked unavailable"
    );

    const pastDateRes = await apiRequest<ApiErrorResponse>("/api/appointments", {
      method: "POST",
      body: JSON.stringify({
        serviceId: "srv-01",
        specialistId: "stf-01",
        date: yesterday,
        startTime: "10:00",
        customerName: "Past Date Check",
        customerPhone: "09171234567",
        source: "WEB_PORTAL"
      })
    });
    assert.equal(pastDateRes.status, 400);
    assert.equal(pastDateRes.body.error, "ERR_PAST_DATE");

    // 5. "ANY" load-balancing on TOMORROW at 11:30 for srv-01:
    // Seed has stf-01 (1 active), stf-02 (1 active, 1 cancelled), stf-03 (0 active) -> must assign stf-03
    const anyRes = await apiRequest<Appointment>("/api/appointments", {
      method: "POST",
      body: JSON.stringify({
        serviceId: "srv-01",
        specialistId: "ANY",
        date: tomorrow,
        startTime: "11:30",
        customerName: "Load Balance Check",
        customerPhone: "09171234567",
        source: "WEB_PORTAL"
      })
    });
    assert.equal(anyRes.status, 201);
    assert.equal(
      anyRes.body.specialistId,
      "stf-03",
      'ANY assignment must pick specialist with lowest active booking count on that date'
    );
  });

  it("TC-04: Enforces Philippine mobile validation (09XXXXXXXXX) and OpenClaw cancellation authorization", async () => {
    await apiRequest<DemoResetResponse>("/api/demo/reset", { method: "POST" });
    const tomorrow = getManilaDateString(1);

    // 1. Invalid phone formats rejected with 422
    for (const badPhone of ["12345", "08123456789", "0917123456", "091712345678"]) {
      const res = await apiRequest<ApiErrorResponse>("/api/appointments", {
        method: "POST",
        body: JSON.stringify({
          serviceId: "srv-01",
          specialistId: "stf-03",
          date: tomorrow,
          startTime: "14:00",
          customerName: "Bad Phone User",
          customerPhone: badPhone,
          source: "WEB_PORTAL"
        })
      });
      assert.equal(res.status, 422, `Phone "${badPhone}" must be rejected with 422`);
      assert.equal(res.body.error, "VALIDATION_FAILED");
    }

    // 2. Formatted PH phones with hyphens and spaces are normalized to 11 digits on POST
    const cleanPhoneRes = await apiRequest<Appointment>("/api/appointments", {
      method: "POST",
      body: JSON.stringify({
        serviceId: "srv-01",
        specialistId: "stf-03",
        date: tomorrow,
        startTime: "14:00",
        customerName: "Formatted Phone User",
        customerPhone: "0917-555-8899",
        source: "OPENCLAW_BOT"
      })
    });
    assert.equal(cleanPhoneRes.status, 201);
    assert.equal(cleanPhoneRes.body.customerPhone, "09175558899");

    const spacedPhoneRes = await apiRequest<Appointment>("/api/appointments", {
      method: "POST",
      body: JSON.stringify({
        serviceId: "srv-01",
        specialistId: "stf-03",
        date: tomorrow,
        startTime: "14:30",
        customerName: "Spaced Phone User",
        customerPhone: " 0918 222 3344 ",
        source: "WEB_PORTAL"
      })
    });
    assert.equal(spacedPhoneRes.status, 201);
    assert.equal(spacedPhoneRes.body.customerPhone, "09182223344");

    const ref = cleanPhoneRes.body.referenceCode;

    // 3. Lookup GET /api/appointments/:ref normalizes hyphenated/spaced phone and rejects malformed phone (422)
    const hyphenLookup = await apiRequest<Appointment>(
      `/api/appointments/${ref}?phone=${encodeURIComponent("0917-555-8899")}`
    );
    assert.equal(hyphenLookup.status, 200);
    assert.equal(hyphenLookup.body.referenceCode, ref);

    const spacedLookup = await apiRequest<Appointment>(
      `/api/appointments/${ref}?phone=${encodeURIComponent("0917 555 8899")}`
    );
    assert.equal(spacedLookup.status, 200);
    assert.equal(spacedLookup.body.referenceCode, ref);

    const badLookup = await apiRequest<ApiErrorResponse>(
      `/api/appointments/${ref}?phone=12345`
    );
    assert.equal(badLookup.status, 422);
    assert.equal(badLookup.body.error, "VALIDATION_FAILED");

    // Duplicate `?phone=` query params (array in Express) must be rejected with 422 rather than bypassing verification
    const duplicatePhoneLookup = await apiRequest<ApiErrorResponse>(
      `/api/appointments/${ref}?phone=09170000000&phone=09170000000`
    );
    assert.equal(duplicatePhoneLookup.status, 422);
    assert.equal(duplicatePhoneLookup.body.error, "VALIDATION_FAILED");

    // 4. PATCH rejects malformed customerPhone with 422 VALIDATION_FAILED (even if status is also invalid)
    const badPatchPhone = await apiRequest<ApiErrorResponse>(
      `/api/appointments/${ref}/status`,
      {
        method: "PATCH",
        headers: { "X-ApexBook-Source": "OPENCLAW_BOT" },
        body: JSON.stringify({
          status: "Cancelled",
          customerPhone: "12345",
          source: "OPENCLAW_BOT"
        })
      }
    );
    assert.equal(badPatchPhone.status, 422);
    assert.equal(badPatchPhone.body.error, "VALIDATION_FAILED");

    const badPatchPhoneAndStatus = await apiRequest<ApiErrorResponse>(
      `/api/appointments/${ref}/status`,
      {
        method: "PATCH",
        headers: { "X-ApexBook-Source": "OPENCLAW_BOT" },
        body: JSON.stringify({
          status: "NotAStatus",
          customerPhone: "12345",
          source: "OPENCLAW_BOT"
        })
      }
    );
    assert.equal(badPatchPhoneAndStatus.status, 422);
    assert.equal(badPatchPhoneAndStatus.body.error, "VALIDATION_FAILED");

    // 5. Invalid X-ApexBook-Source header and deprecated isBotRequest field rejected with 422 VALIDATION_FAILED
    const invalidHeaderRes = await apiRequest<ApiErrorResponse>(
      `/api/appointments/${ref}/status`,
      {
        method: "PATCH",
        headers: { "X-ApexBook-Source": "UNKNOWN_CHANNEL" },
        body: JSON.stringify({
          status: "Cancelled",
          customerPhone: "09175558899"
        })
      }
    );
    assert.equal(invalidHeaderRes.status, 422);
    assert.equal(invalidHeaderRes.body.error, "VALIDATION_FAILED");

    const deprecatedFlagRes = await apiRequest<ApiErrorResponse>(
      `/api/appointments/${ref}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({
          status: "Completed",
          isBotRequest: true
        })
      }
    );
    assert.equal(deprecatedFlagRes.status, 422);
    assert.equal(deprecatedFlagRes.body.error, "VALIDATION_FAILED");

    // 6. Conflicting header (OPENCLAW_BOT) vs spoofed body (ADMIN_DASHBOARD) rejected with 403 FORBIDDEN
    const spoofedSourceRes = await apiRequest<ApiErrorResponse>(
      `/api/appointments/${ref}/status`,
      {
        method: "PATCH",
        headers: { "X-ApexBook-Source": "OPENCLAW_BOT" },
        body: JSON.stringify({
          status: "Completed",
          source: "ADMIN_DASHBOARD"
        })
      }
    );
    assert.equal(spoofedSourceRes.status, 403);
    assert.equal(spoofedSourceRes.body.error, "FORBIDDEN");

    // 6b. Unauthenticated callers cannot escalate by controlling `source: "ADMIN_DASHBOARD"` (401)
    const unauthAdminBody = await apiRequest<ApiErrorResponse>(
      `/api/appointments/${ref}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({
          status: "Completed",
          source: "ADMIN_DASHBOARD"
        })
      }
    );
    assert.equal(unauthAdminBody.status, 401);
    assert.equal(unauthAdminBody.body.error, "UNAUTHORIZED");

    const unauthAdminHeader = await apiRequest<ApiErrorResponse>(
      `/api/appointments/${ref}/status`,
      {
        method: "PATCH",
        headers: { [APEXBOOK_SOURCE_HEADER]: "ADMIN_DASHBOARD" },
        body: JSON.stringify({
          status: "Completed",
          source: "ADMIN_DASHBOARD"
        })
      }
    );
    assert.equal(unauthAdminHeader.status, 401);
    assert.equal(unauthAdminHeader.body.error, "UNAUTHORIZED");

    // Invalid X-ApexBook-Admin-Key is rejected with 401 UNAUTHORIZED even when source is omitted
    const wrongAdminKeyRes = await apiRequest<ApiErrorResponse>(
      `/api/appointments/${ref}/status`,
      {
        method: "PATCH",
        headers: { [APEXBOOK_ADMIN_KEY_HEADER]: "wrong-admin-key" },
        body: JSON.stringify({
          status: "Completed"
        })
      }
    );
    assert.equal(wrongAdminKeyRes.status, 401);
    assert.equal(wrongAdminKeyRes.body.error, "UNAUTHORIZED");

    // 6c. Unauthenticated callers omitting `source` fail closed to restricted non-admin (403)
    const omittedSourceCompleted = await apiRequest<ApiErrorResponse>(
      `/api/appointments/${ref}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({
          status: "Completed"
        })
      }
    );
    assert.equal(omittedSourceCompleted.status, 403);
    assert.equal(omittedSourceCompleted.body.error, "FORBIDDEN");

    const omittedSourceCancelNoPhone = await apiRequest<ApiErrorResponse>(
      `/api/appointments/${ref}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({
          status: "Cancelled"
        })
      }
    );
    assert.equal(omittedSourceCancelNoPhone.status, 403);
    assert.equal(omittedSourceCancelNoPhone.body.error, "FORBIDDEN");

    // 6d. Unconfigured ADMIN_API_KEY fails closed across ALL environments (including development)
    const prevNodeEnv = process.env.NODE_ENV;
    const prevAdminKey = process.env.ADMIN_API_KEY;
    try {
      process.env.NODE_ENV = "development";
      delete process.env.ADMIN_API_KEY;
      const devFailClosedRes = await apiRequest<ApiErrorResponse>(
        `/api/appointments/${ref}/status`,
        {
          method: "PATCH",
          headers: ADMIN_AUTH_HEADERS,
          body: JSON.stringify({
            status: "Completed",
            source: "ADMIN_DASHBOARD"
          })
        }
      );
      assert.equal(devFailClosedRes.status, 401);
      assert.equal(devFailClosedRes.body.error, "UNAUTHORIZED");

      const unconfiguredSessionRes = await apiRequest<AdminSessionStatusResponse>(
        "/api/admin/session"
      );
      assert.equal(unconfiguredSessionRes.status, 200);
      assert.equal(unconfiguredSessionRes.body.configured, false);
      assert.equal(unconfiguredSessionRes.body.authenticated, false);
    } finally {
      if (prevNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prevNodeEnv;
      }
      if (prevAdminKey === undefined) {
        delete process.env.ADMIN_API_KEY;
      } else {
        process.env.ADMIN_API_KEY = prevAdminKey;
      }
    }

    // 6e. HttpOnly admin session cookie flow (/api/admin/session) keeps ADMIN_API_KEY out of client JS
    const initialSessionRes = await apiRequest<AdminSessionStatusResponse>("/api/admin/session");
    assert.equal(initialSessionRes.status, 200);
    assert.equal(initialSessionRes.body.configured, true);
    assert.equal(initialSessionRes.body.authenticated, false);

    const badSessionLogin = await apiRequest<ApiErrorResponse>("/api/admin/session", {
      method: "POST",
      body: JSON.stringify({ adminKey: "wrong-admin-key" })
    });
    assert.equal(badSessionLogin.status, 401);
    assert.equal(badSessionLogin.body.error, "UNAUTHORIZED");

    const validSessionLogin = await apiRequest<AdminSessionStatusResponse>("/api/admin/session", {
      method: "POST",
      body: JSON.stringify({ adminKey: TEST_ADMIN_API_KEY })
    });
    assert.equal(validSessionLogin.status, 200);
    assert.equal(validSessionLogin.body.authenticated, true);

    const setCookieHeader = validSessionLogin.headers.get("set-cookie") ?? "";
    assert.ok(setCookieHeader.includes("apexbook_admin_session="), "Must issue opaque session cookie");
    assert.ok(setCookieHeader.includes("HttpOnly"), "Admin session cookie must be HttpOnly");
    assert.ok(setCookieHeader.includes("SameSite=Strict"), "Admin session cookie must be SameSite=Strict");
    const sessionCookiePair = setCookieHeader.split(";")[0] ?? "";

    // Authenticated cookie permits ADMIN_DASHBOARD transitions without sending X-ApexBook-Admin-Key
    const cookieAdminComplete = await apiRequest<Appointment>(
      `/api/appointments/${ref}/status`,
      {
        method: "PATCH",
        headers: {
          Cookie: sessionCookiePair,
          [APEXBOOK_SOURCE_HEADER]: "ADMIN_DASHBOARD"
        },
        body: JSON.stringify({
          status: "Completed",
          source: "ADMIN_DASHBOARD"
        })
      }
    );
    assert.equal(cookieAdminComplete.status, 200);
    assert.equal(cookieAdminComplete.body.status, "Completed");

    // Least privilege: explicit OPENCLAW_BOT channel remains restricted even when admin cookie is sent
    const cookieWithBotSource = await apiRequest<ApiErrorResponse>(
      `/api/appointments/${ref}/status`,
      {
        method: "PATCH",
        headers: {
          Cookie: sessionCookiePair,
          [APEXBOOK_SOURCE_HEADER]: "OPENCLAW_BOT"
        },
        body: JSON.stringify({
          status: "No-Show",
          customerPhone: "09175558899",
          source: "OPENCLAW_BOT"
        })
      }
    );
    assert.equal(cookieWithBotSource.status, 403);
    assert.equal(cookieWithBotSource.body.error, "FORBIDDEN");

    // Revoking the session immediately invalidates the cookie
    const logoutRes = await apiRequest<AdminSessionStatusResponse>("/api/admin/session", {
      method: "DELETE",
      headers: { Cookie: sessionCookiePair }
    });
    assert.equal(logoutRes.status, 200);
    assert.equal(logoutRes.body.authenticated, false);

    const revokedCookieAttempt = await apiRequest<ApiErrorResponse>(
      `/api/appointments/${ref}/status`,
      {
        method: "PATCH",
        headers: {
          Cookie: sessionCookiePair,
          [APEXBOOK_SOURCE_HEADER]: "ADMIN_DASHBOARD"
        },
        body: JSON.stringify({
          status: "Confirmed",
          source: "ADMIN_DASHBOARD"
        })
      }
    );
    assert.equal(revokedCookieAttempt.status, 401);
    assert.equal(revokedCookieAttempt.body.error, "UNAUTHORIZED");

    // 6f. Server-to-server X-ApexBook-Admin-Key request succeeds on non-cancel transitions without customerPhone
    const verifiedAdminComplete = await apiRequest<Appointment>(
      `/api/appointments/${ref}/status`,
      {
        method: "PATCH",
        headers: ADMIN_AUTH_HEADERS,
        body: JSON.stringify({
          status: "Completed",
          source: "ADMIN_DASHBOARD"
        })
      }
    );
    assert.equal(verifiedAdminComplete.status, 200);
    assert.equal(verifiedAdminComplete.body.status, "Completed");

    // Restore back to Confirmed via verified admin before running subsequent bot cancellation checks
    const verifiedAdminRestore = await apiRequest<Appointment>(
      `/api/appointments/${ref}/status`,
      {
        method: "PATCH",
        headers: ADMIN_AUTH_HEADERS,
        body: JSON.stringify({
          status: "Confirmed",
          source: "ADMIN_DASHBOARD"
        })
      }
    );
    assert.equal(verifiedAdminRestore.status, 200);
    assert.equal(verifiedAdminRestore.body.status, "Confirmed");

    // 7. Bot cannot transition to Completed via body source OR header-only (403)
    const forbiddenStatusBody = await apiRequest<ApiErrorResponse>(
      `/api/appointments/${ref}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({
          status: "Completed",
          customerPhone: "09175558899",
          source: "OPENCLAW_BOT"
        })
      }
    );
    assert.equal(forbiddenStatusBody.status, 403);

    const forbiddenStatusHeader = await apiRequest<ApiErrorResponse>(
      `/api/appointments/${ref}/status`,
      {
        method: "PATCH",
        headers: { "X-ApexBook-Source": "OPENCLAW_BOT" },
        body: JSON.stringify({
          status: "Completed",
          customerPhone: "09175558899"
        })
      }
    );
    assert.equal(forbiddenStatusHeader.status, 403);

    // Web self-service channel is likewise restricted to Cancelled (403)
    const forbiddenWebStatus = await apiRequest<ApiErrorResponse>(
      `/api/appointments/${ref}/status`,
      {
        method: "PATCH",
        headers: { "X-ApexBook-Source": "WEB_PORTAL" },
        body: JSON.stringify({
          status: "Completed",
          customerPhone: "09175558899",
          source: "WEB_PORTAL"
        })
      }
    );
    assert.equal(forbiddenWebStatus.status, 403);

    // 8. Bot cannot cancel with mismatched phone (403)
    const wrongPhoneCancel = await apiRequest<ApiErrorResponse>(
      `/api/appointments/${ref}/status`,
      {
        method: "PATCH",
        headers: { "X-ApexBook-Source": "OPENCLAW_BOT" },
        body: JSON.stringify({
          status: "Cancelled",
          customerPhone: "09170000000",
          source: "OPENCLAW_BOT"
        })
      }
    );
    assert.equal(wrongPhoneCancel.status, 403);

    // 9. Case-insensitive reference code cancellation with formatted phone & OPENCLAW_BOT source succeeds (200)
    const validBotCancel = await apiRequest<Appointment>(
      `/api/appointments/${ref.toLowerCase()}/status`,
      {
        method: "PATCH",
        headers: { "X-ApexBook-Source": "OPENCLAW_BOT" },
        body: JSON.stringify({
          status: "Cancelled",
          customerPhone: " 0917 - 555 8899 ",
          source: "OPENCLAW_BOT"
        })
      }
    );
    assert.equal(validBotCancel.status, 200);
    assert.equal(validBotCancel.body.status, "Cancelled");
  });

  it("TC-05 (NFR-04): 3 consecutive POST /api/demo/reset calls idempotently restore 4 services, 3 specialists, 7 appointments", async () => {
    for (let i = 0; i < 3; i++) {
      const resetRes = await apiRequest<DemoResetResponse>("/api/demo/reset", {
        method: "POST"
      });
      assert.equal(resetRes.status, 200);
      assert.equal(resetRes.body.servicesCount, 4);
      assert.equal(resetRes.body.specialistsCount, 3);
      assert.equal(resetRes.body.appointmentsCount, 7);
    }

    const apptsRes = await apiRequest<Appointment[]>("/api/appointments");
    assert.equal(apptsRes.status, 200);
    assert.equal(apptsRes.body.length, 7);

    // Verify zero duplicate reference codes
    const uniqueCodes = new Set(apptsRes.body.map((a) => a.referenceCode));
    assert.equal(uniqueCodes.size, 7);
  });

  it("TC-06: Prevents double-booking when reactivating a Cancelled or No-Show appointment on an occupied slot", async () => {
    await apiRequest<DemoResetResponse>("/api/demo/reset", { method: "POST" });
    const tomorrow = getManilaDateString(1);

    // 1. Create initial booking on stf-01 at 14:00
    const firstBooking = await apiRequest<Appointment>("/api/appointments", {
      method: "POST",
      body: JSON.stringify({
        serviceId: "srv-01",
        specialistId: "stf-01",
        date: tomorrow,
        startTime: "14:00",
        customerName: "Original Customer",
        customerPhone: "09171112222",
        source: "WEB_PORTAL"
      })
    });
    assert.equal(firstBooking.status, 201);
    const originalRef = firstBooking.body.referenceCode;

    // 2. Cancel the original booking and verify restoring while slot is still free succeeds (200)
    const cancelFirst = await apiRequest<Appointment>(
      `/api/appointments/${originalRef}/status`,
      {
        method: "PATCH",
        headers: ADMIN_AUTH_HEADERS,
        body: JSON.stringify({ status: "Cancelled", source: "ADMIN_DASHBOARD" })
      }
    );
    assert.equal(cancelFirst.status, 200);

    const restoreFree = await apiRequest<Appointment>(
      `/api/appointments/${originalRef}/status`,
      {
        method: "PATCH",
        headers: ADMIN_AUTH_HEADERS,
        body: JSON.stringify({ status: "Confirmed", source: "ADMIN_DASHBOARD" })
      }
    );
    assert.equal(restoreFree.status, 200);
    assert.equal(restoreFree.body.status, "Confirmed");

    // 3. Cancel again and let another customer claim the released 14:00 slot
    await apiRequest<Appointment>(`/api/appointments/${originalRef}/status`, {
      method: "PATCH",
      headers: ADMIN_AUTH_HEADERS,
      body: JSON.stringify({ status: "Cancelled", source: "ADMIN_DASHBOARD" })
    });

    const replacementBooking = await apiRequest<Appointment>("/api/appointments", {
      method: "POST",
      body: JSON.stringify({
        serviceId: "srv-01",
        specialistId: "stf-01",
        date: tomorrow,
        startTime: "14:00",
        customerName: "Replacement Customer",
        customerPhone: "09182223333",
        source: "OPENCLAW_BOT"
      })
    });
    assert.equal(replacementBooking.status, 201);

    // 4. Attempting to restore or complete the cancelled booking must fail with 409 ERR_SLOT_TAKEN
    const restoreCollision = await apiRequest<ApiErrorResponse>(
      `/api/appointments/${originalRef}/status`,
      {
        method: "PATCH",
        headers: ADMIN_AUTH_HEADERS,
        body: JSON.stringify({ status: "Confirmed", source: "ADMIN_DASHBOARD" })
      }
    );
    assert.equal(restoreCollision.status, 409);
    assert.equal(restoreCollision.body.error, "ERR_SLOT_TAKEN");

    const completeCollision = await apiRequest<ApiErrorResponse>(
      `/api/appointments/${originalRef}/status`,
      {
        method: "PATCH",
        headers: ADMIN_AUTH_HEADERS,
        body: JSON.stringify({ status: "Completed", source: "ADMIN_DASHBOARD" })
      }
    );
    assert.equal(completeCollision.status, 409);
    assert.equal(completeCollision.body.error, "ERR_SLOT_TAKEN");
  });

  it("TC-07 (NFR-03 / #21): Rejects past start times on today's Asia/Manila date (400) and marks past slots unavailable", async (t) => {
    // Pin wall-clock to 2026-12-04 14:15 Asia/Manila (06:15 UTC) for deterministic intra-day assertions
    t.mock.timers.enable({
      apis: ["Date"],
      now: new Date("2026-12-04T06:15:00.000Z")
    });

    try {
      await apiRequest<DemoResetResponse>("/api/demo/reset", { method: "POST" });

      const today = "2026-12-04";
      const yesterday = "2026-12-03";

      // 1. GET /api/availability on today must mark 09:00..14:00 unavailable and 14:30 open for stf-03
      const todayAvail = await apiRequest<AvailabilityResponse>(
        `/api/availability?date=${today}&serviceId=srv-01&specialistId=stf-03`
      );
      assert.equal(todayAvail.status, 200);

      for (const slot of todayAvail.body.slots) {
        if (slot.startTime <= "14:00") {
          assert.equal(
            slot.available,
            false,
            `Elapsed slot ${slot.startTime} at 14:15 Manila must be unavailable`
          );
          assert.deepEqual(slot.availableSpecialistIds, []);
        }
      }

      const slot1430 = todayAvail.body.slots.find((s) => s.startTime === "14:30");
      assert.equal(slot1430?.available, true, "Future unbooked slot 14:30 at 14:15 Manila must remain available");
      assert.deepEqual(slot1430?.availableSpecialistIds, ["stf-03"]);

      // Seeded active booking at 15:30 on today for stf-03 must remain unavailable
      const slot1530 = todayAvail.body.slots.find((s) => s.startTime === "15:30");
      assert.equal(slot1530?.available, false, "Booked future slot 15:30 must stay unavailable");

      // 2. GET /api/availability on yesterday must return every slot unavailable
      const yesterdayAvail = await apiRequest<AvailabilityResponse>(
        `/api/availability?date=${yesterday}&serviceId=srv-01&specialistId=stf-03`
      );
      assert.equal(yesterdayAvail.status, 200);
      assert.equal(
        yesterdayAvail.body.slots.every((s) => !s.available && s.availableSpecialistIds.length === 0),
        true,
        "Every slot on a past calendar date must be unavailable"
      );

      // 3. POST /api/appointments for a past start time on today (14:00 at 14:15) -> 400 ERR_PAST_TIME (not 409)
      const pastTimeToday = await apiRequest<ApiErrorResponse>("/api/appointments", {
        method: "POST",
        body: JSON.stringify({
          serviceId: "srv-01",
          specialistId: "stf-03",
          date: today,
          startTime: "14:00",
          customerName: "Past Time Customer",
          customerPhone: "09171234567",
          source: "WEB_PORTAL"
        })
      });
      assert.equal(pastTimeToday.status, 400);
      assert.equal(pastTimeToday.body.error, "ERR_PAST_TIME");

      // 4. POST /api/appointments for a future open slot on today (14:30 at 14:15) -> 201 Created
      const futureSlotToday = await apiRequest<Appointment>("/api/appointments", {
        method: "POST",
        body: JSON.stringify({
          serviceId: "srv-01",
          specialistId: "stf-03",
          date: today,
          startTime: "14:30",
          customerName: "Future Today Customer",
          customerPhone: "09171234567",
          source: "OPENCLAW_BOT"
        })
      });
      assert.equal(futureSlotToday.status, 201);
      assert.match(futureSlotToday.body.referenceCode, /^APX-[A-Z0-9]{3}$/);

      // 4b. Double-booking today's 14:30 slot at 14:15 -> 409 ERR_SLOT_TAKEN with only future suggestedSlots
      const conflictToday = await apiRequest<ApiErrorResponse>("/api/appointments", {
        method: "POST",
        body: JSON.stringify({
          serviceId: "srv-01",
          specialistId: "stf-03",
          date: today,
          startTime: "14:30",
          customerName: "Conflicting Today Customer",
          customerPhone: "09181112222",
          source: "WEB_PORTAL"
        })
      });
      assert.equal(conflictToday.status, 409);
      assert.equal(conflictToday.body.error, "ERR_SLOT_TAKEN");
      assert.ok(
        Array.isArray(conflictToday.body.suggestedSlots) &&
          conflictToday.body.suggestedSlots.length > 0,
        "409 Conflict on today must include alternative suggestedSlots"
      );
      for (const altSlot of conflictToday.body.suggestedSlots) {
        assert.ok(
          timeToMinutes(altSlot) > timeToMinutes("14:15"),
          `Suggested slot ${altSlot} on today at 14:15 Manila must never be in the past`
        );
      }

      // 5. Exact start-minute boundary: advance mocked clock to 15:00 Manila -> 15:00 is now rejected with 400
      t.mock.timers.setTime(new Date("2026-12-04T07:00:00.000Z").getTime());

      const exactBoundaryRes = await apiRequest<ApiErrorResponse>("/api/appointments", {
        method: "POST",
        body: JSON.stringify({
          serviceId: "srv-01",
          specialistId: "stf-03",
          date: today,
          startTime: "15:00",
          customerName: "Exact Minute Customer",
          customerPhone: "09171234567",
          source: "WEB_PORTAL"
        })
      });
      assert.equal(exactBoundaryRes.status, 400);
      assert.equal(exactBoundaryRes.body.error, "ERR_PAST_TIME");

      // 6. UTC-to-Manila midnight rollover: 2026-12-04T16:30:00Z is already 2026-12-05 00:30 in Asia/Manila
      const utcRolloverDate = new Date("2026-12-04T16:30:00.000Z");
      const manilaAfterMidnight = getManilaNow(utcRolloverDate);
      assert.equal(manilaAfterMidnight.date, "2026-12-05");
      assert.equal(manilaAfterMidnight.minutes, 30);
      assert.equal(
        isPastManilaDate("2026-12-04", utcRolloverDate),
        true,
        "2026-12-04 must be treated as a past date once Asia/Manila crosses midnight at 16:00 UTC"
      );
    } finally {
      t.mock.timers.reset();
    }
  });

  it("TC-08 (PR #33 Hardening): Enforces CORS allowlist, admin session edge cases, rate limits, and non-oracle 403 checks", async () => {
    await apiRequest<DemoResetResponse>("/api/demo/reset", { method: "POST" });
    clearAllAdminAuthRateLimits();

    // 1. CORS allowlist: allowlisted origin receives credentials-enabled ACAO; untrusted origin is NOT reflected
    const allowedOriginRes = await fetch(`${baseUrl}/api/admin/session`, {
      headers: { Origin: "http://localhost:5173" }
    });
    assert.equal(allowedOriginRes.status, 200);
    assert.equal(
      allowedOriginRes.headers.get("access-control-allow-origin"),
      "http://localhost:5173"
    );
    assert.equal(allowedOriginRes.headers.get("access-control-allow-credentials"), "true");

    const untrustedOriginRes = await fetch(`${baseUrl}/api/admin/session`, {
      headers: { Origin: "https://evil.example" }
    });
    assert.equal(untrustedOriginRes.status, 200);
    assert.equal(
      untrustedOriginRes.headers.get("access-control-allow-origin"),
      null,
      "Untrusted cross-origin browser requests must never receive reflected Access-Control-Allow-Origin"
    );

    // 2. Non-oracle 403: unconditionally forbidden non-admin transition on non-existent ref returns 403 (not 404)
    const nonExistentForbidden = await apiRequest<ApiErrorResponse>(
      "/api/appointments/APX-ZZZ/status",
      {
        method: "PATCH",
        headers: { [APEXBOOK_SOURCE_HEADER]: "openclaw_bot" },
        body: JSON.stringify({
          status: "Completed",
          source: " openclaw_bot "
        })
      }
    );
    assert.equal(nonExistentForbidden.status, 403);
    assert.equal(nonExistentForbidden.body.error, "FORBIDDEN");

    // Missing customerPhone on restricted cancellation of non-existent ref also fails with 403 (not 404)
    const nonExistentNoPhone = await apiRequest<ApiErrorResponse>(
      "/api/appointments/APX-ZZZ/status",
      {
        method: "PATCH",
        body: JSON.stringify({ status: "Cancelled" })
      }
    );
    assert.equal(nonExistentNoPhone.status, 403);
    assert.equal(nonExistentNoPhone.body.error, "FORBIDDEN");

    // 3. POST /api/admin/session strict validation, conflicting credential rejection, header-only login & proxy hardening
    const unknownFieldSession = await apiRequest<ApiErrorResponse>("/api/admin/session", {
      method: "POST",
      body: JSON.stringify({ adminKey: TEST_ADMIN_API_KEY, unexpected: true })
    });
    assert.equal(unknownFieldSession.status, 422);
    assert.equal(unknownFieldSession.body.error, "VALIDATION_FAILED");

    // Conflicting body.adminKey (valid) vs X-ApexBook-Admin-Key header (invalid) must be rejected with 401
    const conflictingCreds = await apiRequest<ApiErrorResponse>("/api/admin/session", {
      method: "POST",
      headers: { [APEXBOOK_ADMIN_KEY_HEADER]: "wrong-header-key" },
      body: JSON.stringify({ adminKey: TEST_ADMIN_API_KEY })
    });
    assert.equal(conflictingCreds.status, 401);
    assert.equal(conflictingCreds.body.error, "UNAUTHORIZED");

    // Header-only login (no body) succeeds and ignores spoofed X-Forwarded-Proto when TRUST_PROXY is false
    const headerOnlyLoginRes = await fetch(`${baseUrl}/api/admin/session`, {
      method: "POST",
      headers: {
        [APEXBOOK_ADMIN_KEY_HEADER]: TEST_ADMIN_API_KEY,
        "X-Forwarded-Proto": "https"
      }
    });
    assert.equal(headerOnlyLoginRes.status, 200);
    const firstSetCookie = headerOnlyLoginRes.headers.get("set-cookie") ?? "";
    assert.ok(firstSetCookie.includes("apexbook_admin_session="));
    assert.ok(firstSetCookie.includes("HttpOnly"));
    assert.ok(firstSetCookie.includes("SameSite=Strict"));
    assert.ok(
      !firstSetCookie.includes("Secure"),
      "Direct HTTP server with TRUST_PROXY=false must not blindly trust spoofed X-Forwarded-Proto"
    );
    const firstCookiePair = firstSetCookie.split(";")[0] ?? "";

    // 4. Session rotation: re-authenticating with an existing cookie revokes the old cookie token
    const rotatedLoginRes = await apiRequest<AdminSessionStatusResponse>("/api/admin/session", {
      method: "POST",
      headers: { Cookie: firstCookiePair },
      body: JSON.stringify({ adminKey: TEST_ADMIN_API_KEY })
    });
    assert.equal(rotatedLoginRes.status, 200);
    const secondCookiePair = (rotatedLoginRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    assert.notEqual(firstCookiePair, secondCookiePair);

    const oldCookieCheck = await apiRequest<AdminSessionStatusResponse>("/api/admin/session", {
      headers: { Cookie: firstCookiePair }
    });
    assert.equal(oldCookieCheck.body.authenticated, false, "Rotated-out session must be revoked");

    const newCookieCheck = await apiRequest<AdminSessionStatusResponse>("/api/admin/session", {
      headers: { Cookie: secondCookiePair }
    });
    assert.equal(newCookieCheck.body.authenticated, true, "Fresh rotated session must remain valid");

    // 5. Unconfigured ADMIN_API_KEY and key rotation immediately invalidate sessions
    const prevAdminKey = process.env.ADMIN_API_KEY;
    try {
      delete process.env.ADMIN_API_KEY;
      const unconfiguredPost = await apiRequest<ApiErrorResponse>("/api/admin/session", {
        method: "POST",
        body: JSON.stringify({ adminKey: TEST_ADMIN_API_KEY })
      });
      assert.equal(unconfiguredPost.status, 401);
      assert.equal(unconfiguredPost.body.error, "UNAUTHORIZED");

      // Rotate to a new key: session minted under the old key must fail closed
      process.env.ADMIN_API_KEY = randomBytes(24).toString("hex");
      const rotatedKeyCheck = await apiRequest<AdminSessionStatusResponse>("/api/admin/session", {
        headers: { Cookie: secondCookiePair }
      });
      assert.equal(
        rotatedKeyCheck.body.authenticated,
        false,
        "Sessions minted under a previous ADMIN_API_KEY must be invalidated upon key rotation"
      );
    } finally {
      if (prevAdminKey === undefined) {
        delete process.env.ADMIN_API_KEY;
      } else {
        process.env.ADMIN_API_KEY = prevAdminKey;
      }
    }

    // 6. Brute-force throttling on POST /api/admin/session returns 429 RATE_LIMITED after threshold
    clearAllAdminAuthRateLimits();
    try {
      for (let attempt = 0; attempt < MAX_FAILED_ADMIN_AUTH_ATTEMPTS; attempt++) {
        const failedAttempt = await apiRequest<ApiErrorResponse>("/api/admin/session", {
          method: "POST",
          body: JSON.stringify({ adminKey: `invalid-guess-${attempt}` })
        });
        assert.equal(failedAttempt.status, 401);
      }

      const rateLimitedRes = await apiRequest<ApiErrorResponse>("/api/admin/session", {
        method: "POST",
        body: JSON.stringify({ adminKey: TEST_ADMIN_API_KEY })
      });
      assert.equal(rateLimitedRes.status, 429);
      assert.equal(rateLimitedRes.body.error, "RATE_LIMITED");
      assert.ok(rateLimitedRes.headers.get("retry-after"), "429 response must include Retry-After");
    } finally {
      clearAllAdminAuthRateLimits();
    }
  });
});
