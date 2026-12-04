/**
 * @file BookingForm.tsx
 * @description Step 3 of the Customer Booking Portal: validated customer details form
 * (Full Name, 11-digit Philippine mobile `09XXXXXXXXX`, optional notes up to 200 chars),
 * live booking summary, and deterministic 409 Conflict Recovery with 1-click alternative slot chips.
 *
 * Architecture Role: Client Tier — Customer Booking Submission & Conflict Recovery (US-3.3).
 */

import { FormEvent, useState } from "react";
import { AlertTriangle, Check, Loader2, Phone, StickyNote, User } from "lucide-react";
import type { ServiceItem, Specialist } from "@apexbook/shared";
import {
  formatDateLabel,
  formatPhp,
  formatTime12h,
  PH_PHONE_REGEX,
  sanitizePhone
} from "../../utils/format";

/**
 * Props contract for BookingForm.
 */
export interface BookingFormProps {
  /** Selected service details. */
  selectedService: ServiceItem;
  /** Selected specialist object, or null when "ANY" is selected. */
  selectedSpecialist: Specialist | null;
  /** Selected date in YYYY-MM-DD format (Asia/Manila). */
  selectedDate: string;
  /** Selected startTime in HH:mm format, or null. */
  selectedStartTime: string | null;
  /** True while POST /api/appointments is in flight. */
  isSubmitting: boolean;
  /** Server-returned error message if submission failed. */
  submitError: string | null;
  /** Up to 3 nearest alternative start times returned on 409 ERR_SLOT_TAKEN. */
  suggestedSlots: string[];
  /** Callback when the user clicks a suggested alternative slot chip. */
  onPickSuggestedSlot: (startTime: string) => void;
  /** Callback submitting validated customer details to POST /api/appointments. */
  onSubmit: (data: { customerName: string; customerPhone: string; notes?: string }) => Promise<void>;
}

/**
 * Renders the customer booking form with live PH phone validation and 409 conflict recovery.
 *
 * @param {BookingFormProps} props - Form state and handlers.
 * @returns {JSX.Element} Step 3 booking form section.
 */
export function BookingForm({
  selectedService,
  selectedSpecialist,
  selectedDate,
  selectedStartTime,
  isSubmitting,
  submitError,
  suggestedSlots,
  onPickSuggestedSlot,
  onSubmit
}: BookingFormProps): JSX.Element {
  const [customerName, setCustomerName] = useState<string>("");
  const [customerPhone, setCustomerPhone] = useState<string>("");
  const [notes, setNotes] = useState<string>("");
  const [validationError, setValidationError] = useState<string | null>(null);

  const cleanedPhone = sanitizePhone(customerPhone);
  const isPhoneValid = PH_PHONE_REGEX.test(cleanedPhone);

  /**
   * Validates name, 11-digit PH mobile number, and slot selection before calling the API.
   *
   * @param {FormEvent} e - HTML form submit event.
   */
  const handleSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setValidationError(null);

    if (!selectedStartTime) {
      setValidationError("Please choose an available time slot in Step 2 first.");
      return;
    }

    if (customerName.trim().length < 2) {
      setValidationError("Please enter your full name (at least 2 characters).");
      return;
    }

    if (!isPhoneValid) {
      setValidationError(
        "Please enter a valid 11-digit Philippine mobile number starting with 09 (e.g., 09171234567)."
      );
      return;
    }

    await onSubmit({
      customerName: customerName.trim(),
      customerPhone: cleanedPhone,
      notes: notes.trim() || undefined
    });
  };

  return (
    <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs">
      <div className="mb-4">
        <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600">
          Step 3 of 3
        </span>
        <h2 className="text-base font-bold text-slate-900">Your Contact Details & Confirmation</h2>
      </div>

      {/* Compact Live Summary Strip */}
      <div className="mb-4 p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
        <div className="flex items-center justify-between">
          <span className="font-bold text-slate-900">{selectedService.name}</span>
          <span className="font-bold text-blue-700">
            {formatPhp(selectedService.pricePhp)} (Pay On-Site)
          </span>
        </div>
        <div className="text-slate-600">
          {selectedSpecialist ? selectedSpecialist.name : "Any Available Specialist"} •{" "}
          {formatDateLabel(selectedDate)} •{" "}
          {selectedStartTime ? (
            <span className="font-semibold text-slate-900">{formatTime12h(selectedStartTime)}</span>
          ) : (
            <span className="text-amber-600 font-medium">No time slot selected yet</span>
          )}
        </div>
      </div>

      {/* 409 Conflict Recovery Banner with 1-Click Alternative Slots */}
      {submitError && (
        <div
          role="alert"
          className="mb-4 p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 text-xs space-y-2"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span className="font-medium">{submitError}</span>
          </div>

          {suggestedSlots.length > 0 && (
            <div className="pl-6">
              <p className="text-[11px] text-rose-700 font-semibold mb-1.5">
                Nearest open slots on {formatDateLabel(selectedDate)} (click to switch):
              </p>
              <div className="flex flex-wrap gap-2">
                {suggestedSlots.map((altTime) => (
                  <button
                    key={altTime}
                    type="button"
                    onClick={() => onPickSuggestedSlot(altTime)}
                    className="px-2.5 py-1 rounded-md bg-white border border-rose-300 text-rose-800 font-semibold hover:bg-rose-100 transition"
                  >
                    {formatTime12h(altTime)} ({altTime})
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Client-Side Validation Feedback */}
      {validationError && (
        <div
          role="alert"
          className="mb-4 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs"
        >
          {validationError}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Full Name */}
          <div>
            <label
              htmlFor="customer-name"
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Full Name <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                id="customer-name"
                type="text"
                required
                minLength={2}
                placeholder="e.g., Maria Clara Santos"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
          </div>

          {/* 11-Digit PH Mobile Number */}
          <div>
            <label
              htmlFor="customer-phone"
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Philippine Mobile Number <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                id="customer-phone"
                type="tel"
                required
                placeholder="09171234567"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                className={`w-full pl-9 pr-8 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 ${
                  customerPhone.length > 0 && !isPhoneValid
                    ? "border-amber-400 focus:ring-amber-400"
                    : "border-slate-300 focus:ring-blue-500 focus:border-blue-500"
                }`}
              />
              {isPhoneValid && (
                <Check className="w-4 h-4 text-emerald-600 absolute right-2.5 top-2.5" />
              )}
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              Format: 11 digits starting with 09 (used to verify status/cancellations)
            </p>
          </div>
        </div>

        {/* Optional Notes */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label
              htmlFor="customer-notes"
              className="block text-xs font-semibold text-slate-700"
            >
              Notes / Special Requests (Optional)
            </label>
            <span className="text-[11px] text-slate-400">{notes.length}/200</span>
          </div>
          <div className="relative">
            <StickyNote className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <textarea
              id="customer-notes"
              rows={2}
              maxLength={200}
              placeholder="Any preferences or arrival notes..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 resize-none"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={isSubmitting || !selectedStartTime}
          className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-semibold text-sm transition flex items-center justify-center gap-2 shadow-xs"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Confirming Slot...</span>
            </>
          ) : (
            <span>
              Confirm Booking • {formatPhp(selectedService.pricePhp)} Pay On-Site
            </span>
          )}
        </button>
      </form>
    </section>
  );
}
