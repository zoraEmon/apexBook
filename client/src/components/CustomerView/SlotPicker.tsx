/**
 * @file SlotPicker.tsx
 * @description Step 2 of the Customer Booking Portal: qualified specialist selector
 * (including "Any Available" load-balancing), Asia/Manila date picker (Today, Tomorrow, custom),
 * and real-time 30-minute availability matrix with visual disabled states for booked slots.
 *
 * Architecture Role: Client Tier — Live Slot Picker (US-3.2, FR-01, FR-03, FR-04).
 */

import { AlertCircle, CalendarDays, Clock, Sparkles, UserCheck } from "lucide-react";
import type { ServiceItem, Specialist, TimeSlot } from "@apexbook/shared";
import {
  formatDateLabel,
  formatTime12h,
  getManilaDateString,
  isPastManilaSlot
} from "../../utils/format";

/**
 * Props contract for SlotPicker.
 */
export interface SlotPickerProps {
  /** Currently selected service (used to filter eligible specialists). */
  selectedService: ServiceItem;
  /** Full list of specialists from GET /api/catalog. */
  specialists: Specialist[];
  /** Selected specialist ID or "ANY". */
  selectedSpecialistId: string;
  /** Selected date in YYYY-MM-DD format (Asia/Manila). */
  selectedDate: string;
  /** Currently highlighted slot startTime (HH:mm), or null. */
  selectedStartTime: string | null;
  /** Live computed slots returned by GET /api/availability. */
  slots: TimeSlot[];
  /** True while availability is being fetched. */
  isLoadingSlots: boolean;
  /** Optional real-time alert message (e.g., when SSE notifies that the selected slot was just taken). */
  liveSlotNotice: string | null;
  /** Handler for specialist changes. */
  onChangeSpecialist: (specialistId: string) => void;
  /** Handler for date changes. */
  onChangeDate: (date: string) => void;
  /** Handler for clicking an open time slot. */
  onSelectSlot: (startTime: string) => void;
}

/**
 * Renders specialist selection, Manila date controls, and live 30-minute time slots.
 *
 * @param {SlotPickerProps} props - Slot picker state and callbacks.
 * @returns {JSX.Element} Step 2 section.
 */
export function SlotPicker({
  selectedService,
  specialists,
  selectedSpecialistId,
  selectedDate,
  selectedStartTime,
  slots,
  isLoadingSlots,
  liveSlotNotice,
  onChangeSpecialist,
  onChangeDate,
  onSelectSlot
}: SlotPickerProps): JSX.Element {
  // Filter specialists strictly to those qualified for the chosen service (FR-03)
  const eligibleSpecialists = specialists.filter((sp) =>
    sp.serviceIds.includes(selectedService.id)
  );

  const todayManila = getManilaDateString(0);
  const tomorrowManila = getManilaDateString(1);
  const openCount = slots.filter((s) => s.available).length;

  return (
    <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600">
            Step 2 of 3
          </span>
          <h2 className="text-base font-bold text-slate-900">
            Choose Specialist, Date & Time Slot
          </h2>
        </div>
        <span className="text-xs font-medium text-slate-500">
          {selectedService.durationMinutes}-min slots • 09:00 AM – 06:00 PM
        </span>
      </div>

      {/* Specialist Selector */}
      <div>
        <label className="block text-xs font-semibold text-slate-700 mb-2">
          Qualified Specialist ({eligibleSpecialists.length} available for {selectedService.name})
        </label>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {/* "Any Available" Load-Balanced Option */}
          <button
            type="button"
            onClick={() => onChangeSpecialist("ANY")}
            className={`p-3 rounded-lg border text-left transition flex items-center gap-2.5 ${
              selectedSpecialistId === "ANY"
                ? "border-blue-600 bg-blue-50/50 ring-1 ring-blue-200"
                : "border-slate-200 hover:border-slate-300 bg-white"
            }`}
          >
            <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 truncate">Any Available</div>
              <div className="text-[11px] text-slate-500 truncate">Auto load-balanced</div>
            </div>
          </button>

          {/* Eligible Staff Cards */}
          {eligibleSpecialists.map((sp) => {
            const isSelected = selectedSpecialistId === sp.id;
            return (
              <button
                key={sp.id}
                type="button"
                onClick={() => onChangeSpecialist(sp.id)}
                className={`p-3 rounded-lg border text-left transition flex items-center gap-2.5 ${
                  isSelected
                    ? "border-blue-600 bg-blue-50/50 ring-1 ring-blue-200"
                    : "border-slate-200 hover:border-slate-300 bg-white"
                }`}
              >
                <div className="w-8 h-8 rounded-full bg-slate-800 text-white text-xs font-bold flex items-center justify-center shrink-0">
                  {sp.avatarInitials}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 truncate">{sp.name}</div>
                  <div className="text-[11px] text-slate-500 truncate">{sp.role}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Asia/Manila Date Controls */}
      <div>
        <label className="block text-xs font-semibold text-slate-700 mb-2">
          Appointment Date (Asia/Manila)
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onChangeDate(todayManila)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
              selectedDate === todayManila
                ? "bg-blue-600 text-white border-blue-600"
                : "bg-white text-slate-700 border-slate-200 hover:border-slate-300"
            }`}
          >
            {formatDateLabel(todayManila)}
          </button>

          <button
            type="button"
            onClick={() => onChangeDate(tomorrowManila)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
              selectedDate === tomorrowManila
                ? "bg-blue-600 text-white border-blue-600"
                : "bg-white text-slate-700 border-slate-200 hover:border-slate-300"
            }`}
          >
            {formatDateLabel(tomorrowManila)}
          </button>

          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50">
            <CalendarDays className="w-3.5 h-3.5 text-slate-500" />
            <input
              type="date"
              min={todayManila}
              value={selectedDate}
              onChange={(e) => {
                if (e.target.value) {
                  onChangeDate(e.target.value);
                }
              }}
              aria-label="Pick custom Manila date"
              className="bg-transparent text-xs font-medium text-slate-800 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Real-Time SSE Alert if highlighted slot was taken by another channel */}
      {liveSlotNotice && (
        <div
          role="alert"
          className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs"
        >
          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>{liveSlotNotice}</span>
        </div>
      )}

      {/* Live 30-Minute Time Slot Matrix */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-slate-400" />
            Available Slots for {formatDateLabel(selectedDate)}
          </span>
          <span className="text-[11px] font-medium text-slate-500">
            {isLoadingSlots ? "Refreshing..." : `${openCount} of ${slots.length} slots open`}
          </span>
        </div>

        {isLoadingSlots && slots.length === 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div
                key={idx}
                className="h-14 rounded-lg bg-slate-100 animate-pulse border border-slate-200"
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
            {slots.map((slot) => {
              const isSelected = selectedStartTime === slot.startTime && slot.available;
              // Distinguish elapsed Asia/Manila slots from active customer bookings for clear UX
              const isPast = !slot.available && isPastManilaSlot(selectedDate, slot.startTime);

              return (
                <button
                  key={slot.startTime}
                  type="button"
                  disabled={!slot.available}
                  onClick={() => onSelectSlot(slot.startTime)}
                  className={`p-2.5 rounded-lg border text-center transition ${
                    !slot.available
                      ? "bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed line-through"
                      : isSelected
                        ? "bg-blue-600 border-blue-600 text-white shadow-sm ring-2 ring-blue-200"
                        : "bg-white border-slate-200 text-slate-800 hover:border-blue-400 hover:bg-blue-50/40"
                  }`}
                >
                  <div className="text-xs font-bold">{formatTime12h(slot.startTime)}</div>
                  <div
                    className={`text-[10px] mt-0.5 ${
                      !slot.available
                        ? "text-slate-400 no-underline"
                        : isSelected
                          ? "text-blue-100"
                          : "text-slate-500"
                    }`}
                  >
                    {!slot.available ? (
                      isPast ? (
                        "Past"
                      ) : (
                        "Booked"
                      )
                    ) : (
                      <span className="inline-flex items-center gap-0.5">
                        <UserCheck className="w-2.5 h-2.5" />
                        {slot.startTime}–{slot.endTime}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
