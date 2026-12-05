/**
 * @file AdminView.tsx
 * @description Business Owner Operations & Calendar Dashboard container.
 * Combines live KPIs (Total, Confirmed, Completed, Projected Revenue in ₱),
 * date/channel/status filter controls, the pure-Tailwind Specialist Schedule Timeline Grid,
 * and the 1-click Appointment Management Table.
 *
 * Architecture Role: Client Tier — Admin Dashboard Container (Epic 4).
 */

import { useState } from "react";
import { CalendarDays, Filter } from "lucide-react";
import type {
  Appointment,
  BookingSource,
  BookingStatus,
  ServiceItem,
  Specialist
} from "@apexbook/shared";
import { ApiError, updateAppointmentStatus } from "../../api/client";
import { formatDateLabel, getManilaDateString } from "../../utils/format";
import { KpiRibbon } from "./KpiRibbon";
import { ScheduleGrid } from "./ScheduleGrid";
import { AppointmentList } from "./AppointmentList";

/**
 * Props contract for AdminView.
 */
export interface AdminViewProps {
  /** All persisted appointments kept live via SSE in App.tsx. */
  appointments: Appointment[];
  /** Unified service catalog. */
  services: ServiceItem[];
  /** Staff specialist directory. */
  specialists: Specialist[];
  /** Callback to refresh appointments immediately after a status mutation. */
  onRefreshAppointments: () => Promise<void>;
  /** Callback displaying an inline toast notification. */
  onNotify: (message: string) => void;
}

/**
 * Admin Calendar & Operations Dashboard view.
 *
 * @param {AdminViewProps} props - Live appointments, catalog, and refresh callbacks.
 * @returns {JSX.Element} Complete Admin View layout.
 */
export function AdminView({
  appointments,
  services,
  specialists,
  onRefreshAppointments,
  onNotify
}: AdminViewProps): JSX.Element {
  const todayManila = getManilaDateString(0);
  const tomorrowManila = getManilaDateString(1);

  const [dateScope, setDateScope] = useState<string>(todayManila);
  const [sourceFilter, setSourceFilter] = useState<"ALL" | BookingSource>("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | BookingStatus>("ALL");
  const [updatingRef, setUpdatingRef] = useState<string | null>(null);

  // Filter appointments for the active date scope (KPIs & timeline use this scope)
  const dateScopedAppointments =
    dateScope === "ALL" ? appointments : appointments.filter((a) => a.date === dateScope);

  // Apply channel & status filters for the management list
  const filteredListAppointments = dateScopedAppointments.filter((a) => {
    if (sourceFilter !== "ALL" && a.source !== sourceFilter) {
      return false;
    }
    if (statusFilter !== "ALL" && a.status !== statusFilter) {
      return false;
    }
    return true;
  });

  // When "All Dates" is active, plot Today's timeline in the ScheduleGrid
  const gridDate = dateScope === "ALL" ? todayManila : dateScope;
  const scopeLabel = dateScope === "ALL" ? "All Dates" : formatDateLabel(dateScope);

  /** Executes PATCH /api/appointments/:ref/status and refreshes dashboard state. */
  const handleUpdateStatus = async (
    referenceCode: string,
    status: BookingStatus
  ): Promise<void> => {
    setUpdatingRef(referenceCode);
    try {
      await updateAppointmentStatus(referenceCode, status, { source: "ADMIN_DASHBOARD" });
      await onRefreshAppointments();
      onNotify(
        status === "Cancelled"
          ? `${referenceCode} cancelled — time slot released immediately.`
          : `${referenceCode} marked as ${status}.`
      );
    } catch (err: unknown) {
      // Surface specific server conflict messages (e.g., 409 ERR_SLOT_TAKEN when restoring an occupied slot)
      const errorMessage =
        err instanceof ApiError
          ? err.message
          : `Failed to update ${referenceCode}. Please try again.`;
      onNotify(errorMessage);
    } finally {
      setUpdatingRef(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Date Scope Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Owner Operations & Schedule</h2>
          <p className="text-xs text-slate-500">
            Unified view of Web Portal & OpenClaw AI bookings • Live Philippine Peso (₱) revenue
          </p>
        </div>

        {/* Date Filter Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setDateScope(todayManila)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
              dateScope === todayManila
                ? "bg-blue-600 text-white border-blue-600"
                : "bg-white text-slate-700 border-slate-200 hover:border-slate-300"
            }`}
          >
            Today
          </button>

          <button
            type="button"
            onClick={() => setDateScope(tomorrowManila)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
              dateScope === tomorrowManila
                ? "bg-blue-600 text-white border-blue-600"
                : "bg-white text-slate-700 border-slate-200 hover:border-slate-300"
            }`}
          >
            Tomorrow
          </button>

          <button
            type="button"
            onClick={() => setDateScope("ALL")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
              dateScope === "ALL"
                ? "bg-slate-900 text-white border-slate-900"
                : "bg-white text-slate-700 border-slate-200 hover:border-slate-300"
            }`}
          >
            All Dates
          </button>

          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 bg-white">
            <CalendarDays className="w-3.5 h-3.5 text-slate-500" />
            <input
              type="date"
              value={dateScope === "ALL" ? todayManila : dateScope}
              onChange={(e) => {
                if (e.target.value) {
                  setDateScope(e.target.value);
                }
              }}
              aria-label="Filter Admin view by date"
              className="text-xs font-medium text-slate-700 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Live KPI & Projected Revenue Ribbon */}
      <KpiRibbon
        appointments={dateScopedAppointments}
        services={services}
        scopeLabel={scopeLabel}
      />

      {/* Pure Tailwind Specialist Schedule Timeline Grid */}
      <ScheduleGrid
        date={gridDate}
        specialists={specialists}
        services={services}
        appointments={appointments}
      />

      {/* Channel & Status Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white rounded-xl border border-slate-200 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1 font-semibold text-slate-600 mr-1">
            <Filter className="w-3.5 h-3.5" /> Channel:
          </span>
          {(["ALL", "WEB_PORTAL", "OPENCLAW_BOT"] as const).map((channel) => (
            <button
              key={channel}
              type="button"
              onClick={() => setSourceFilter(channel)}
              className={`px-2.5 py-1 rounded-md font-semibold transition ${
                sourceFilter === channel
                  ? channel === "OPENCLAW_BOT"
                    ? "bg-purple-600 text-white"
                    : "bg-blue-600 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {channel === "ALL"
                ? "All Channels"
                : channel === "OPENCLAW_BOT"
                  ? "OpenClaw AI"
                  : "Web Portal"}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="font-semibold text-slate-600 mr-1">Status:</span>
          {(["ALL", "Confirmed", "Completed", "No-Show", "Cancelled"] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1 rounded-md font-semibold transition ${
                statusFilter === st
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {st === "ALL" ? "All" : st}
            </button>
          ))}
        </div>
      </div>

      {/* Appointment Operations List with 1-Click Inline Status Actions */}
      <AppointmentList
        appointments={filteredListAppointments}
        services={services}
        specialists={specialists}
        updatingRef={updatingRef}
        onUpdateStatus={handleUpdateStatus}
      />
    </div>
  );
}
