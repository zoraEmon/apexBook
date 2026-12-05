/**
 * @file useSSE.ts
 * @description Custom React hook subscribing to the ApexBook Server-Sent Events stream
 * (`GET /api/events`). Maintains live connection state (`connected` | `reconnecting`)
 * and invokes typed callbacks on `BOOKING_CREATED`, `BOOKING_UPDATED`, and `DEMO_RESET`
 * so all open views stay synchronized within < 1.5s without manual refreshes.
 *
 * Architecture Role: Client Tier — Real-Time Synchronization Hook (FR-04, NFR-02).
 */

import { useEffect, useRef, useState } from "react";
import type { SSEEventPayloadMap } from "@apexbook/shared";
import { buildApiUrl } from "../api/client";

/** Connection lifecycle status of the browser's EventSource stream. */
export type SSEConnectionStatus = "connecting" | "connected" | "reconnecting";

/**
 * Callback handlers passed to `useSSE` for reacting to real-time server events.
 */
export interface UseSSEHandlers {
  /** Fired when any channel (Web Portal or OpenClaw Bot) commits a new appointment. */
  onBookingCreated?: (payload: SSEEventPayloadMap["BOOKING_CREATED"]) => void;
  /** Fired when an appointment status transitions (e.g., Cancelled releasing a slot). */
  onBookingUpdated?: (payload: SSEEventPayloadMap["BOOKING_UPDATED"]) => void;
  /** Fired when POST /api/demo/reset restores the default seed dataset. */
  onDemoReset?: (payload: SSEEventPayloadMap["DEMO_RESET"]) => void;
}

/**
 * Opens and manages a persistent EventSource connection to `/api/events`.
 * Uses a ref for callback handlers so the SSE stream is never torn down on parent re-renders.
 *
 * @param {UseSSEHandlers} handlers - Event callbacks for BOOKING_CREATED, BOOKING_UPDATED, and DEMO_RESET.
 * @returns {{ status: SSEConnectionStatus }} Live SSE connection state for navbar telemetry.
 */
export function useSSE(handlers: UseSSEHandlers): { status: SSEConnectionStatus } {
  const [status, setStatus] = useState<SSEConnectionStatus>("connecting");
  const handlersRef = useRef<UseSSEHandlers>(handlers);

  // Keep latest callbacks in ref without reopening EventSource
  useEffect(() => {
    handlersRef.current = handlers;
  }, [handlers]);

  useEffect(() => {
    // Resolve against VITE_API_URL in Docker Compose deployments or same-origin `/api/events` locally
    const eventSource = new EventSource(buildApiUrl("/api/events"));

    // Server emits an explicit CONNECTED handshake event immediately upon stream setup
    const handleConnected = (): void => {
      setStatus("connected");
    };

    const handleBookingCreated = (event: MessageEvent): void => {
      try {
        const data = JSON.parse(event.data) as SSEEventPayloadMap["BOOKING_CREATED"];
        handlersRef.current.onBookingCreated?.(data);
      } catch {
        // Ignore malformed payloads defensively
      }
    };

    const handleBookingUpdated = (event: MessageEvent): void => {
      try {
        const data = JSON.parse(event.data) as SSEEventPayloadMap["BOOKING_UPDATED"];
        handlersRef.current.onBookingUpdated?.(data);
      } catch {
        // Ignore malformed payloads defensively
      }
    };

    const handleDemoReset = (event: MessageEvent): void => {
      try {
        const data = JSON.parse(event.data) as SSEEventPayloadMap["DEMO_RESET"];
        handlersRef.current.onDemoReset?.(data);
      } catch {
        // Ignore malformed payloads defensively
      }
    };

    eventSource.onopen = () => {
      setStatus("connected");
    };

    // Browser EventSource automatically retries; show amber reconnecting indicator meanwhile
    eventSource.onerror = () => {
      setStatus("reconnecting");
    };

    eventSource.addEventListener("CONNECTED", handleConnected);
    eventSource.addEventListener("BOOKING_CREATED", handleBookingCreated);
    eventSource.addEventListener("BOOKING_UPDATED", handleBookingUpdated);
    eventSource.addEventListener("DEMO_RESET", handleDemoReset);

    // Cleanly close stream on unmount
    return () => {
      eventSource.removeEventListener("CONNECTED", handleConnected);
      eventSource.removeEventListener("BOOKING_CREATED", handleBookingCreated);
      eventSource.removeEventListener("BOOKING_UPDATED", handleBookingUpdated);
      eventSource.removeEventListener("DEMO_RESET", handleDemoReset);
      eventSource.close();
    };
  }, []);

  return { status };
}
