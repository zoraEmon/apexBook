/**
 * @file KpiRibbon.tsx
 * @description Live KPI metrics ribbon for the Admin Calendar Dashboard.
 * Dynamically computes Total Bookings, Confirmed count, Completed count, Projected Revenue (₱),
 * and channel attribution split (Web Portal vs. OpenClaw AI) excluding Cancelled and No-Show
 * records from revenue.
 *
 * Architecture Role: Client Tier — Admin Live Revenue & Channel KPIs (US-4.1, BR-04).
 */

import { Bot, CalendarCheck2, CheckCircle2, Globe, PhilippinePeso } from "lucide-react";
import type { Appointment, ServiceItem } from "@apexbook/shared";
import { formatPhp } from "../../utils/format";

/**
 * Props contract for KpiRibbon.
 */
export interface KpiRibbonProps {
  /** Appointments within the active Admin date scope. */
  appointments: Appointment[];
  /** Unified service catalog used to look up `pricePhp` per appointment. */
  services: ServiceItem[];
  /** Human-readable label for the active date scope (e.g., "Today", "All Dates"). */
  scopeLabel: string;
}

/**
 * Renders 4 live KPI cards with channel attribution telemetry.
 *
 * @param {KpiRibbonProps} props - Scoped appointments and service pricing lookup.
 * @returns {JSX.Element} Responsive 4-column KPI grid.
 */
export function KpiRibbon({ appointments, services, scopeLabel }: KpiRibbonProps): JSX.Element {
  const priceMap = new Map<string, number>();
  for (const service of services) {
    priceMap.set(service.id, service.pricePhp);
  }

  let confirmedCount = 0;
  let completedCount = 0;
  let webPortalCount = 0;
  let openClawCount = 0;
  let projectedRevenuePhp = 0;

  for (const appt of appointments) {
    if (appt.source === "OPENCLAW_BOT") {
      openClawCount += 1;
    } else {
      webPortalCount += 1;
    }

    if (appt.status === "Confirmed") {
      confirmedCount += 1;
      projectedRevenuePhp += priceMap.get(appt.serviceId) ?? 0;
    } else if (appt.status === "Completed") {
      completedCount += 1;
      projectedRevenuePhp += priceMap.get(appt.serviceId) ?? 0;
    }
    // Cancelled and No-Show appointments are strictly excluded from projected revenue (PRD 6)
  }

  return (
    <section
      aria-label="Key Performance Indicators"
      className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5"
    >
      {/* Total Bookings + Channel Split */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-500">
            Total Bookings ({scopeLabel})
          </span>
          <CalendarCheck2 className="w-4 h-4 text-slate-400" />
        </div>
        <div className="text-2xl font-extrabold text-slate-900 mt-1">{appointments.length}</div>
        <div className="flex items-center gap-3 mt-2 text-[11px] font-medium">
          <span className="inline-flex items-center gap-1 text-blue-700">
            <Globe className="w-3 h-3" />
            Web: {webPortalCount}
          </span>
          <span className="inline-flex items-center gap-1 text-purple-700">
            <Bot className="w-3 h-3" />
            OpenClaw AI: {openClawCount}
          </span>
        </div>
      </div>

      {/* Confirmed Count */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-500">Confirmed (Active)</span>
          <span className="w-2.5 h-2.5 rounded-full bg-blue-500" />
        </div>
        <div className="text-2xl font-extrabold text-blue-700 mt-1">{confirmedCount}</div>
        <p className="text-[11px] text-slate-500 mt-2">
          Currently blocking live schedule slots
        </p>
      </div>

      {/* Completed Count */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-500">Completed</span>
          <CheckCircle2 className="w-4 h-4 text-emerald-500" />
        </div>
        <div className="text-2xl font-extrabold text-emerald-700 mt-1">{completedCount}</div>
        <p className="text-[11px] text-slate-500 mt-2">
          Fulfilled & settled on-site
        </p>
      </div>

      {/* Projected Revenue (₱) */}
      <div className="bg-white rounded-xl border border-blue-200 bg-gradient-to-br from-white to-blue-50/40 p-4 shadow-2xs">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-blue-800">Projected Revenue (₱)</span>
          <PhilippinePeso className="w-4 h-4 text-blue-600" />
        </div>
        <div className="text-2xl font-extrabold text-slate-900 mt-1">
          {formatPhp(projectedRevenuePhp)}
        </div>
        <p className="text-[11px] text-slate-500 mt-2">
          Confirmed + Completed (excl. Cancelled/No-Show)
        </p>
      </div>
    </section>
  );
}
