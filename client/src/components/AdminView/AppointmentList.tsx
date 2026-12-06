/**
 * @file AppointmentList.tsx
 * @description Filterable Appointment Management Table with channel attribution badges
 * (`Web Portal` vs. `OpenClaw AI`) and 1-click inline status transition buttons
 * (`Completed`, `No-Show`, `Cancelled`, `Confirmed`).
 *
 * Architecture Role: Client Tier — Admin Operations Table & Status Controls (US-4.3).
 */

import { Bot, Check, Globe, Loader2, RotateCcw, UserX, X } from "lucide-react";
import type { Appointment, BookingStatus, ServiceItem, Specialist } from "@apexbook/shared";
import { formatDateLabel, formatPhp, formatTime12h } from "../../utils/format";

/**
 * Props contract for AppointmentList.
 */
export interface AppointmentListProps {
  /** Filtered list of appointments to display. */
  appointments: Appointment[];
  /** Unified service catalog for name & price display. */
  services: ServiceItem[];
  /** Staff directory for specialist name display. */
  specialists: Specialist[];
  /** Reference code currently being updated, or null. */
  updatingRef: string | null;
  /** True when admin session is locked, loading, or unconfigured so mutation buttons are disabled. */
  actionsDisabled?: boolean;
  /** Tooltip text explaining why status actions are disabled when `actionsDisabled` is true. */
  actionsDisabledReason?: string;
  /** Callback executing PATCH /api/appointments/:ref/status. */
  onUpdateStatus: (referenceCode: string, status: BookingStatus) => Promise<void>;
}

/**
 * Returns consistent Tailwind badge classes for an appointment's lifecycle status.
 *
 * @param {BookingStatus} status - Appointment status.
 * @returns {string} Tailwind badge classes.
 */
function getStatusBadgeClasses(status: BookingStatus): string {
  switch (status) {
    case "Confirmed":
      return "bg-blue-100 text-blue-800 border-blue-200";
    case "Completed":
      return "bg-emerald-100 text-emerald-800 border-emerald-200";
    case "No-Show":
      return "bg-amber-100 text-amber-800 border-amber-200";
    case "Cancelled":
      return "bg-slate-200 text-slate-600 border-slate-300 line-through";
  }
}

/**
 * Renders the filterable appointment management table with 1-click status transitions.
 *
 * @param {AppointmentListProps} props - Appointments, catalog lookups, and mutation callback.
 * @returns {JSX.Element} Operations table section.
 */
export function AppointmentList({
  appointments,
  services,
  specialists,
  updatingRef,
  actionsDisabled = false,
  actionsDisabledReason,
  onUpdateStatus
}: AppointmentListProps): JSX.Element {
  const serviceMap = new Map<string, ServiceItem>(services.map((s) => [s.id, s]));
  const specialistMap = new Map<string, Specialist>(specialists.map((sp) => [sp.id, sp]));

  return (
    <section className="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            Appointments ({appointments.length})
          </h3>
          <p className="text-xs text-slate-500">
            1-click status transitions update KPIs and immediately release cancelled slots across channels.
          </p>
        </div>
      </div>

      {appointments.length === 0 ? (
        <div className="p-10 text-center text-sm text-slate-500">
          No appointments match the selected filters.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-2.5 px-4">Ref / Channel</th>
                <th className="py-2.5 px-4">Schedule</th>
                <th className="py-2.5 px-4">Customer</th>
                <th className="py-2.5 px-4">Service & Specialist</th>
                <th className="py-2.5 px-4">Rate</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">1-Click Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {appointments.map((appt) => {
                const service = serviceMap.get(appt.serviceId);
                const specialist = specialistMap.get(appt.specialistId);
                const isBot = appt.source === "OPENCLAW_BOT";
                const isBusy = updatingRef === appt.referenceCode;

                return (
                  <tr key={appt.id} className="hover:bg-slate-50/70 transition">
                    {/* Ref Code & Channel Attribution */}
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-mono font-bold text-slate-900">
                        {appt.referenceCode}
                      </div>
                      <span
                        className={`mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                          isBot
                            ? "bg-purple-50 text-purple-700 border-purple-200"
                            : "bg-blue-50 text-blue-700 border-blue-200"
                        }`}
                      >
                        {isBot ? <Bot className="w-3 h-3" /> : <Globe className="w-3 h-3" />}
                        {isBot ? "OpenClaw AI" : "Web Portal"}
                      </span>
                    </td>

                    {/* Date & Time */}
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-semibold text-slate-900">
                        {formatDateLabel(appt.date)}
                      </div>
                      <div className="text-slate-500">
                        {formatTime12h(appt.startTime)} – {formatTime12h(appt.endTime)}
                      </div>
                    </td>

                    {/* Customer Name & Phone */}
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{appt.customerName}</div>
                      <div className="text-slate-500 font-mono text-[11px]">
                        {appt.customerPhone}
                      </div>
                      {appt.notes && (
                        <div className="text-[11px] text-slate-400 italic truncate max-w-[200px]">
                          “{appt.notes}”
                        </div>
                      )}
                    </td>

                    {/* Service & Specialist */}
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-800">
                        {service?.name ?? appt.serviceId}
                      </div>
                      <div className="text-slate-500">
                        {specialist?.name ?? appt.specialistId}
                      </div>
                    </td>

                    {/* Rate */}
                    <td className="py-3 px-4 whitespace-nowrap font-bold text-slate-900">
                      {service ? formatPhp(service.pricePhp) : "—"}
                    </td>

                    {/* Status Pill */}
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${getStatusBadgeClasses(
                          appt.status
                        )}`}
                      >
                        {appt.status}
                      </span>
                    </td>

                    {/* Inline Status Action Buttons */}
                    <td className="py-3 px-4 whitespace-nowrap text-right">
                      {isBusy ? (
                        <span className="inline-flex items-center gap-1 text-slate-400">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Updating...
                        </span>
                      ) : (
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {appt.status !== "Completed" && (
                            <button
                              type="button"
                              disabled={actionsDisabled}
                              onClick={() => void onUpdateStatus(appt.referenceCode, "Completed")}
                              title={
                                actionsDisabled
                                  ? actionsDisabledReason || "Unlock Admin Session to mark Completed"
                                  : "Mark Completed"
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-emerald-50 transition"
                            >
                              <Check className="w-3 h-3" />
                              Complete
                            </button>
                          )}

                          {appt.status !== "No-Show" && (
                            <button
                              type="button"
                              disabled={actionsDisabled}
                              onClick={() => void onUpdateStatus(appt.referenceCode, "No-Show")}
                              title={
                                actionsDisabled
                                  ? actionsDisabledReason || "Unlock Admin Session to mark No-Show"
                                  : "Mark No-Show"
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-amber-50 transition"
                            >
                              <UserX className="w-3 h-3" />
                              No-Show
                            </button>
                          )}

                          {appt.status !== "Cancelled" ? (
                            <button
                              type="button"
                              disabled={actionsDisabled}
                              onClick={() => void onUpdateStatus(appt.referenceCode, "Cancelled")}
                              title={
                                actionsDisabled
                                  ? actionsDisabledReason || "Unlock Admin Session to cancel booking"
                                  : "Cancel appointment and release time slot"
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-rose-50 transition"
                            >
                              <X className="w-3 h-3" />
                              Cancel
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={actionsDisabled}
                              onClick={() => void onUpdateStatus(appt.referenceCode, "Confirmed")}
                              title={
                                actionsDisabled
                                  ? actionsDisabledReason || "Unlock Admin Session to restore booking"
                                  : "Restore booking to Confirmed"
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-300 hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-slate-100 transition"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Restore
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
