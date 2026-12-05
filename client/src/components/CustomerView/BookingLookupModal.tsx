/**
 * @file BookingLookupModal.tsx
 * @description Self-service modal allowing customers to check booking status or cancel a
 * Confirmed appointment using their `APX-XXX` reference code + 11-digit PH mobile number.
 * Cancelling immediately frees the slot across Web Portal and OpenClaw via SSE.
 *
 * Architecture Role: Client Tier — Customer Self-Service Lookup & Cancellation (US-3.4).
 */

import { FormEvent, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, Search, X, XCircle } from "lucide-react";
import type { Appointment, ServiceItem, Specialist } from "@apexbook/shared";
import { ApiError, lookupAppointment, updateAppointmentStatus } from "../../api/client";
import {
  APX_REF_REGEX,
  formatDateLabel,
  formatTime12h,
  PH_PHONE_REGEX,
  sanitizePhone
} from "../../utils/format";

/**
 * Props contract for BookingLookupModal.
 */
export interface BookingLookupModalProps {
  /** Controls modal visibility. */
  isOpen: boolean;
  /** Service catalog for enriching displayed booking details. */
  services: ServiceItem[];
  /** Specialist directory for enriching displayed booking details. */
  specialists: Specialist[];
  /** Callback closing the modal. */
  onClose: () => void;
}

/**
 * Modal for phone-verified appointment lookup and instant self-service cancellation.
 *
 * @param {BookingLookupModalProps} props - Modal state and catalog lookups.
 * @returns {JSX.Element | null} Rendered modal overlay or null when closed.
 */
export function BookingLookupModal({
  isOpen,
  services,
  specialists,
  onClose
}: BookingLookupModalProps): JSX.Element | null {
  const [referenceCode, setReferenceCode] = useState<string>("");
  const [phone, setPhone] = useState<string>("");
  const [result, setResult] = useState<Appointment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isCancelling, setIsCancelling] = useState<boolean>(false);
  const [cancelSuccess, setCancelSuccess] = useState<boolean>(false);

  if (!isOpen) {
    return null;
  }

  /** Queries GET /api/appointments/:ref?phone=... after validating format. */
  const handleLookup = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setError(null);
    setCancelSuccess(false);
    setResult(null);

    const normalizedRef = referenceCode.trim().toUpperCase();
    const cleanedPhone = sanitizePhone(phone);

    if (!APX_REF_REGEX.test(normalizedRef)) {
      setError("Reference code must follow the APX-XXX format (e.g., APX-204).");
      return;
    }
    if (!PH_PHONE_REGEX.test(cleanedPhone)) {
      setError("Please enter the 11-digit Philippine mobile number used for this booking.");
      return;
    }

    setIsLoading(true);
    try {
      const appt = await lookupAppointment(normalizedRef, cleanedPhone);
      setResult(appt);
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : "Unable to look up appointment.");
    } finally {
      setIsLoading(false);
    }
  };

  /** Cancels the verified booking via PATCH /api/appointments/:ref/status with source=WEB_PORTAL. */
  const handleCancel = async (): Promise<void> => {
    if (!result) {
      return;
    }
    setIsCancelling(true);
    setError(null);
    try {
      const updated = await updateAppointmentStatus(result.referenceCode, "Cancelled", {
        customerPhone: sanitizePhone(phone),
        source: "WEB_PORTAL"
      });
      setResult(updated);
      setCancelSuccess(true);
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : "Unable to cancel appointment.");
    } finally {
      setIsCancelling(false);
    }
  };

  const matchedService = result ? services.find((s) => s.id === result.serviceId) : undefined;
  const matchedSpecialist = result
    ? specialists.find((sp) => sp.id === result.specialistId)
    : undefined;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Check or Cancel Booking"
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-md w-full overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Check or Cancel Booking</h3>
            <p className="text-xs text-slate-500">
              Verify with your APX-XXX code and 11-digit mobile number
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <form onSubmit={handleLookup} className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Reference Code
              </label>
              <input
                type="text"
                placeholder="e.g., APX-204"
                value={referenceCode}
                onChange={(e) => setReferenceCode(e.target.value.toUpperCase())}
                className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Mobile Number
              </label>
              <input
                type="tel"
                placeholder="09189876543"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full py-2 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-semibold transition inline-flex items-center justify-center gap-1.5"
            >
              {isLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Search className="w-3.5 h-3.5" />
              )}
              <span>Find Booking</span>
            </button>
          </form>

          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {cancelSuccess && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>Booking cancelled! Your time slot has been released immediately.</span>
            </div>
          )}

          {result && (
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-slate-900">{result.referenceCode}</span>
                <span
                  className={`px-2 py-0.5 rounded-full font-semibold ${
                    result.status === "Confirmed"
                      ? "bg-blue-100 text-blue-700"
                      : result.status === "Completed"
                        ? "bg-emerald-100 text-emerald-700"
                        : "bg-slate-200 text-slate-600"
                  }`}
                >
                  {result.status}
                </span>
              </div>
              <div className="font-semibold text-slate-800">
                {matchedService?.name ?? result.serviceId}
              </div>
              <div className="text-slate-600">
                {matchedSpecialist?.name ?? result.specialistId} • {formatDateLabel(result.date)} •{" "}
                {formatTime12h(result.startTime)}–{formatTime12h(result.endTime)}
              </div>
              <div className="text-slate-500">Customer: {result.customerName}</div>

              {result.status === "Confirmed" && (
                <button
                  type="button"
                  disabled={isCancelling}
                  onClick={handleCancel}
                  className="mt-2 w-full py-2 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white font-semibold inline-flex items-center justify-center gap-1.5 transition"
                >
                  {isCancelling ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5" />
                  )}
                  <span>Cancel This Appointment</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
