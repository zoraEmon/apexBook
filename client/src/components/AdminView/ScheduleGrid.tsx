/**
 * @file ScheduleGrid.tsx
 * @description Pure Tailwind CSS responsive Specialist Schedule Timeline Grid (09:00 – 18:00)
 * for the Admin Calendar Dashboard. Strictly avoids heavy calendar libraries per PRD Non-Goal #5.
 * Plots active (Confirmed & Completed) appointments proportionally across 30-minute rows with
 * Web Portal (blue) and OpenClaw AI (purple) attribution badges.
 *
 * Architecture Role: Client Tier — Admin Timeline Schedule Grid (US-4.2).
 */

import { Bot, Globe } from "lucide-react";
import type { Appointment, ServiceItem, Specialist } from "@apexbook/shared";
import { formatDateLabel, formatTime12h, timeToMinutes } from "../../utils/format";

/** Operating hours constants matching server CONFIG.BUSINESS_HOURS (09:00 – 18:00). */
const START_MINUTES = 540;
const END_MINUTES = 1080;
const SLOT_INTERVAL = 30;
const ROW_HEIGHT_PX = 48;

/** Ordered list of 18 half-hour time labels from 09:00 to 17:30. */
const TIME_ROWS: string[] = Array.from(
  { length: (END_MINUTES - START_MINUTES) / SLOT_INTERVAL },
  (_, index) => {
    const mins = START_MINUTES + index * SLOT_INTERVAL;
    const h = String(Math.floor(mins / 60)).padStart(2, "0");
    const m = String(mins % 60).padStart(2, "0");
    return `${h}:${m}`;
  }
);

/**
 * Props contract for ScheduleGrid.
 */
export interface ScheduleGridProps {
  /** Calendar date currently displayed on the timeline (YYYY-MM-DD). */
  date: string;
  /** All staff specialists rendered as timeline columns. */
  specialists: Specialist[];
  /** Unified service catalog for displaying service names. */
  services: ServiceItem[];
  /** Appointments filtered to `date`. Cancelled and No-Show are excluded from blocking cells. */
  appointments: Appointment[];
}

/**
 * Renders the 09:00–18:00 specialist schedule timeline grid using pure Tailwind CSS.
 *
 * @param {ScheduleGridProps} props - Timeline date, specialists, services, and appointments.
 * @returns {JSX.Element} Responsive horizontal-scroll-safe schedule timeline.
 */
export function ScheduleGrid({
  date,
  specialists,
  services,
  appointments
}: ScheduleGridProps): JSX.Element {
  const serviceMap = new Map<string, ServiceItem>(services.map((s) => [s.id, s]));

  // Only Confirmed and Completed appointments occupy active schedule blocks
  const activeAppts = appointments.filter(
    (a) => a.date === date && (a.status === "Confirmed" || a.status === "Completed")
  );

  const totalHeightPx = TIME_ROWS.length * ROW_HEIGHT_PX;

  return (
    <section className="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            Specialist Schedule Timeline — {formatDateLabel(date)}
          </h3>
          <p className="text-xs text-slate-500">
            Active Confirmed & Completed blocks (09:00 AM – 06:00 PM Asia/Manila). Cancelled slots appear open.
          </p>
        </div>

        <div className="flex items-center gap-3 text-[11px] font-semibold">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
            <Globe className="w-3 h-3" /> Web Portal
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200">
            <Bot className="w-3 h-3" /> OpenClaw AI
          </span>
        </div>
      </div>

      <div className="overflow-x-auto">
        <div className="min-w-[680px]">
          {/* Column Header Row */}
          <div
            className="grid border-b border-slate-200 bg-slate-50"
            style={{ gridTemplateColumns: `88px repeat(${specialists.length}, minmax(180px, 1fr))` }}
          >
            <div className="px-3 py-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 border-r border-slate-200">
              Time
            </div>
            {specialists.map((sp) => (
              <div
                key={sp.id}
                className="px-3 py-2.5 border-r last:border-r-0 border-slate-200 flex items-center gap-2"
              >
                <div className="w-7 h-7 rounded-full bg-slate-800 text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                  {sp.avatarInitials}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 truncate">{sp.name}</div>
                  <div className="text-[11px] text-slate-500 truncate">{sp.role}</div>
                </div>
              </div>
            ))}
          </div>

          {/* Timeline Body Grid */}
          <div
            className="grid relative"
            style={{ gridTemplateColumns: `88px repeat(${specialists.length}, minmax(180px, 1fr))` }}
          >
            {/* Left Time Axis */}
            <div className="border-r border-slate-200 bg-slate-50/50">
              {TIME_ROWS.map((timeStr) => (
                <div
                  key={timeStr}
                  style={{ height: `${ROW_HEIGHT_PX}px` }}
                  className="px-2.5 border-b border-slate-100 flex items-start pt-1.5 text-[11px] font-mono text-slate-500"
                >
                  {formatTime12h(timeStr)}
                </div>
              ))}
            </div>

            {/* Specialist Schedule Columns */}
            {specialists.map((sp) => {
              const spAppts = activeAppts.filter((a) => a.specialistId === sp.id);

              return (
                <div
                  key={sp.id}
                  style={{ height: `${totalHeightPx}px` }}
                  className="relative border-r last:border-r-0 border-slate-200"
                >
                  {/* Background 30-Minute Gridlines */}
                  {TIME_ROWS.map((timeStr) => (
                    <div
                      key={timeStr}
                      style={{ height: `${ROW_HEIGHT_PX}px` }}
                      className="border-b border-slate-100"
                    />
                  ))}

                  {/* Positioned Active Appointment Blocks */}
                  {spAppts.map((appt) => {
                    const startMin = timeToMinutes(appt.startTime);
                    const endMin = timeToMinutes(appt.endTime);
                    const topPx = ((startMin - START_MINUTES) / SLOT_INTERVAL) * ROW_HEIGHT_PX;
                    const heightPx = ((endMin - startMin) / SLOT_INTERVAL) * ROW_HEIGHT_PX;
                    const service = serviceMap.get(appt.serviceId);
                    const isBot = appt.source === "OPENCLAW_BOT";
                    const isCompleted = appt.status === "Completed";

                    return (
                      <div
                        key={appt.id}
                        style={{
                          top: `${topPx + 2}px`,
                          height: `${Math.max(heightPx - 4, 36)}px`
                        }}
                        className={`absolute left-1.5 right-1.5 rounded-lg border p-2 overflow-hidden shadow-2xs transition ${
                          isCompleted
                            ? "bg-emerald-50 border-emerald-300 text-emerald-950"
                            : isBot
                              ? "bg-purple-50 border-purple-300 text-purple-950"
                              : "bg-blue-50 border-blue-300 text-blue-950"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[11px] font-bold truncate">
                            {appt.customerName}
                          </span>
                          <span
                            className={`shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                              isBot
                                ? "bg-purple-200/80 text-purple-900"
                                : "bg-blue-200/80 text-blue-900"
                            }`}
                          >
                            {isBot ? <Bot className="w-2.5 h-2.5" /> : <Globe className="w-2.5 h-2.5" />}
                            {isBot ? "OpenClaw" : "Web"}
                          </span>
                        </div>

                        <div className="text-[10px] opacity-80 truncate mt-0.5">
                          <span className="font-mono font-semibold">{appt.referenceCode}</span> •{" "}
                          {service?.name ?? appt.serviceId}
                        </div>

                        {heightPx >= 72 && (
                          <div className="text-[10px] opacity-70 mt-1">
                            {formatTime12h(appt.startTime)} – {formatTime12h(appt.endTime)} •{" "}
                            {appt.status}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
