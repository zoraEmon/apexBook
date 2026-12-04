/**
 * @file BookingReceipt.tsx
 * @description Step 4 of the Customer Booking Portal: displays the instant booking confirmation
 * receipt with the unique 6-character `APX-XXX` reference code, 1-click Copy button, assigned
 * specialist, Asia/Manila schedule details, and explicit Pay-on-Site (₱) notice.
 *
 * Architecture Role: Client Tier — Instant Confirmation Receipt (US-3.4).
 */

import { useState } from "react";
import { Calendar, Check, CheckCircle2, Clock, Copy, PlusCircle, User } from "lucide-react";
import type { Appointment, ServiceItem, Specialist } from "@apexbook/shared";
import { formatDateLabel, formatPhp, formatTime12h } from "../../utils/format";

/**
 * Props contract for BookingReceipt.
 */
export interface BookingReceiptProps {
  /** Persisted appointment returned by POST /api/appointments (201 Created). */
  appointment: Appointment;
  /** Matched service details. */
  service: ServiceItem | undefined;
  /** Assigned specialist details (resolved even if customer originally chose "ANY"). */
  specialist: Specialist | undefined;
  /** Callback resetting the Customer View to start a new booking. */
  onBookAnother: () => void;
}

/**
 * Renders the confirmed booking receipt card with APX-XXX code and pay-on-site summary.
 *
 * @param {BookingReceiptProps} props - Confirmed appointment and catalog references.
 * @returns {JSX.Element} Confirmation receipt card.
 */
export function BookingReceipt({
  appointment,
  service,
  specialist,
  onBookAnother
}: BookingReceiptProps): JSX.Element {
  const [copied, setCopied] = useState<boolean>(false);

  /** Copies the APX-XXX reference code to the user's clipboard with temporary feedback. */
  const handleCopyCode = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(appointment.referenceCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored if clipboard permissions are blocked
    }
  };

  return (
    <section className="max-w-xl mx-auto bg-white rounded-2xl border border-emerald-200 shadow-sm overflow-hidden">
      {/* Success Header Banner */}
      <div className="bg-emerald-600 text-white px-6 py-5 text-center">
        <CheckCircle2 className="w-10 h-10 mx-auto mb-2 text-emerald-100" />
        <h2 className="text-lg font-bold">Booking Confirmed!</h2>
        <p className="text-xs text-emerald-100 mt-0.5">
          Your slot is locked on the live ApexBook schedule.
        </p>
      </div>

      <div className="p-6 space-y-5">
        {/* Prominent Reference Code Pill */}
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Booking Reference Code
            </div>
            <div className="text-2xl font-extrabold tracking-widest text-slate-900 font-mono">
              {appointment.referenceCode}
            </div>
          </div>

          <button
            type="button"
            onClick={handleCopyCode}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 transition"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Code</span>
              </>
            )}
          </button>
        </div>

        {/* Appointment Details Table */}
        <dl className="divide-y divide-slate-100 text-sm">
          <div className="py-2.5 flex justify-between gap-4">
            <dt className="text-slate-500">Service</dt>
            <dd className="font-semibold text-slate-900 text-right">
              {service ? `${service.name} (${service.durationMinutes} mins)` : appointment.serviceId}
            </dd>
          </div>
          <div className="py-2.5 flex justify-between gap-4">
            <dt className="text-slate-500 flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-slate-400" />
              Specialist
            </dt>
            <dd className="font-semibold text-slate-900 text-right">
              {specialist ? `${specialist.name} (${specialist.role})` : appointment.specialistId}
            </dd>
          </div>
          <div className="py-2.5 flex justify-between gap-4">
            <dt className="text-slate-500 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              Date
            </dt>
            <dd className="font-semibold text-slate-900 text-right">
              {formatDateLabel(appointment.date)} ({appointment.date})
            </dd>
          </div>
          <div className="py-2.5 flex justify-between gap-4">
            <dt className="text-slate-500 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              Time (Asia/Manila)
            </dt>
            <dd className="font-semibold text-slate-900 text-right">
              {formatTime12h(appointment.startTime)} – {formatTime12h(appointment.endTime)}
            </dd>
          </div>
          <div className="py-2.5 flex justify-between gap-4">
            <dt className="text-slate-500">Customer</dt>
            <dd className="font-semibold text-slate-900 text-right">
              {appointment.customerName} • {appointment.customerPhone}
            </dd>
          </div>
          {appointment.notes && (
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-500">Notes</dt>
              <dd className="text-slate-700 text-right max-w-xs">{appointment.notes}</dd>
            </div>
          )}
          <div className="py-2.5 flex justify-between gap-4">
            <dt className="text-slate-500">Estimated Rate</dt>
            <dd className="font-bold text-blue-700 text-right">
              {service ? formatPhp(service.pricePhp) : "—"} (Pay On-Site)
            </dd>
          </div>
        </dl>

        {/* Pay-On-Site Guardrail Notice */}
        <div className="p-3 rounded-lg bg-blue-50 border border-blue-100 text-xs text-blue-900">
          <strong>Pay-on-Site Notice:</strong> No online payment is required. Please present your{" "}
          <span className="font-mono font-bold">{appointment.referenceCode}</span> code upon arrival
          and settle the {service ? formatPhp(service.pricePhp) : "service"} fee at the front desk.
        </div>

        <button
          type="button"
          onClick={onBookAnother}
          className="w-full py-2.5 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition inline-flex items-center justify-center gap-2"
        >
          <PlusCircle className="w-4 h-4" />
          <span>Book Another Appointment</span>
        </button>
      </div>
    </section>
  );
}
