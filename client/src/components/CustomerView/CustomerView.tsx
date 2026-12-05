/**
 * @file CustomerView.tsx
 * @description Orchestrates the complete Customer Booking Portal workflow:
 *   - Step 1: Service Catalog Selection
 *   - Step 2: Qualified Specialist, Asia/Manila Date & Live 30-Min Slot Matrix
 *   - Step 3: Validated Contact Details Form + 409 Conflict Recovery
 *   - Step 4: Instant Confirmation Receipt (`APX-XXX`)
 *   - Plus: Self-Service Booking Lookup & Cancellation Modal
 *
 * Automatically re-fetches live availability whenever `syncVersion` increments from SSE events
 * (`BOOKING_CREATED`, `BOOKING_UPDATED`, `DEMO_RESET`) so slots reflect OpenClaw bookings in < 1.5s.
 *
 * Architecture Role: Client Tier — Customer Booking Portal Container (Epic 3).
 */

import { useCallback, useEffect, useState } from "react";
import { Search } from "lucide-react";
import type { Appointment, ServiceItem, Specialist, TimeSlot } from "@apexbook/shared";
import { ApiError, createAppointment, fetchAvailability } from "../../api/client";
import { formatTime12h, getManilaDateString, isPastManilaSlot } from "../../utils/format";
import { ServiceCatalog } from "./ServiceCatalog";
import { SlotPicker } from "./SlotPicker";
import { BookingForm } from "./BookingForm";
import { BookingReceipt } from "./BookingReceipt";
import { BookingLookupModal } from "./BookingLookupModal";

/**
 * Props contract for CustomerView.
 */
export interface CustomerViewProps {
  /** Unified service catalog loaded from GET /api/catalog. */
  services: ServiceItem[];
  /** Staff specialist directory loaded from GET /api/catalog. */
  specialists: Specialist[];
  /** Monotonic counter incremented by App.tsx on every SSE event to trigger live slot refresh. */
  syncVersion: number;
}

/**
 * Customer Booking Portal container component.
 *
 * @param {CustomerViewProps} props - Catalog data and real-time sync trigger.
 * @returns {JSX.Element} Complete Customer View layout.
 */
export function CustomerView({
  services,
  specialists,
  syncVersion
}: CustomerViewProps): JSX.Element {
  const [selectedServiceId, setSelectedServiceId] = useState<string | null>(
    services[0]?.id ?? null
  );
  const [selectedSpecialistId, setSelectedSpecialistId] = useState<string>("ANY");
  const [selectedDate, setSelectedDate] = useState<string>(() => getManilaDateString(0));
  const [selectedStartTime, setSelectedStartTime] = useState<string | null>(null);

  const [slots, setSlots] = useState<TimeSlot[]>([]);
  const [isLoadingSlots, setIsLoadingSlots] = useState<boolean>(false);
  const [liveSlotNotice, setLiveSlotNotice] = useState<string | null>(null);

  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [suggestedSlots, setSuggestedSlots] = useState<string[]>([]);
  const [confirmedAppointment, setConfirmedAppointment] = useState<Appointment | null>(null);
  const [isLookupOpen, setIsLookupOpen] = useState<boolean>(false);

  // Default to the first service once catalog finishes loading
  useEffect(() => {
    if (!selectedServiceId && services.length > 0) {
      setSelectedServiceId(services[0].id);
    }
  }, [services, selectedServiceId]);

  const selectedService = services.find((s) => s.id === selectedServiceId) ?? null;
  const selectedSpecialist =
    selectedSpecialistId === "ANY"
      ? null
      : specialists.find((sp) => sp.id === selectedSpecialistId) ?? null;

  /**
   * Loads live slot availability from GET /api/availability and clears any highlighted slot
   * that became unavailable via another channel (e.g., OpenClaw AI booking).
   */
  const loadAvailability = useCallback(async (): Promise<void> => {
    if (!selectedServiceId) {
      return;
    }

    setIsLoadingSlots(true);
    try {
      const response = await fetchAvailability(
        selectedDate,
        selectedServiceId,
        selectedSpecialistId
      );
      setSlots(response.slots);

      // If the customer's currently highlighted slot became unavailable, explain why accurately and clear it
      setSelectedStartTime((currentStart) => {
        if (!currentStart) {
          return null;
        }
        const match = response.slots.find((s) => s.startTime === currentStart);
        if (!match || !match.available) {
          const elapsed = isPastManilaSlot(selectedDate, currentStart);
          setLiveSlotNotice(
            elapsed
              ? `The ${formatTime12h(currentStart)} slot has already passed in Asia/Manila. Please select a future available time below.`
              : `The ${formatTime12h(currentStart)} slot was just booked on another channel. Please select another available time below.`
          );
          return null;
        }
        return currentStart;
      });
    } catch {
      setSlots([]);
    } finally {
      setIsLoadingSlots(false);
    }
  }, [selectedDate, selectedServiceId, selectedSpecialistId]);

  // Re-fetch slots whenever selection changes OR an SSE event bumps syncVersion
  useEffect(() => {
    if (!confirmedAppointment) {
      void loadAvailability();
    }
  }, [loadAvailability, syncVersion, confirmedAppointment]);

  // Re-evaluate Asia/Manila clock every 30s so today's elapsed slots disable live and midnight rollovers restart refreshes
  useEffect(() => {
    if (confirmedAppointment) {
      return;
    }

    let previousManilaToday = getManilaDateString(0);

    const timer = window.setInterval(() => {
      const currentManilaToday = getManilaDateString(0);
      const dateRolledOver = currentManilaToday !== previousManilaToday;
      previousManilaToday = currentManilaToday;

      // Refresh every 30s when viewing Manila today, or once immediately when midnight flips a selected date to today/past
      if (selectedDate === currentManilaToday || dateRolledOver) {
        void loadAvailability();
      }
    }, 30_000);

    return () => {
      window.clearInterval(timer);
    };
  }, [confirmedAppointment, selectedDate, loadAvailability]);

  /** Handles service selection and resets specialist to "ANY" if previously chosen specialist is ineligible. */
  const handleSelectService = (serviceId: string): void => {
    setSelectedServiceId(serviceId);
    setSelectedStartTime(null);
    setLiveSlotNotice(null);
    setSubmitError(null);
    setSuggestedSlots([]);

    if (selectedSpecialistId !== "ANY") {
      const sp = specialists.find((item) => item.id === selectedSpecialistId);
      if (!sp || !sp.serviceIds.includes(serviceId)) {
        setSelectedSpecialistId("ANY");
      }
    }
  };

  /** Submits a new Web Portal booking and handles 409 Conflict Recovery gracefully. */
  const handleSubmitBooking = async (formData: {
    customerName: string;
    customerPhone: string;
    notes?: string;
  }): Promise<void> => {
    if (!selectedServiceId || !selectedStartTime) {
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);
    setSuggestedSlots([]);

    try {
      const created = await createAppointment({
        serviceId: selectedServiceId,
        specialistId: selectedSpecialistId,
        date: selectedDate,
        startTime: selectedStartTime,
        customerName: formData.customerName,
        customerPhone: formData.customerPhone,
        notes: formData.notes,
        source: "WEB_PORTAL"
      });
      setConfirmedAppointment(created);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setSubmitError(err.message);
        if (err.statusCode === 409 && err.suggestedSlots) {
          setSuggestedSlots(err.suggestedSlots);
          void loadAvailability();
        } else if (err.error === "ERR_PAST_TIME" || err.error === "ERR_PAST_DATE") {
          // Clear the expired slot highlight and refresh availability so elapsed slots disable immediately
          setSelectedStartTime(null);
          void loadAvailability();
        }
      } else {
        setSubmitError("An unexpected error occurred while creating your booking.");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  /** Switches directly to a 409-suggested alternative slot in 1 click. */
  const handlePickSuggestedSlot = (altTime: string): void => {
    setSelectedStartTime(altTime);
    setSubmitError(null);
    setSuggestedSlots([]);
    setLiveSlotNotice(null);
  };

  /** Resets the flow to create another appointment after viewing a confirmation receipt. */
  const handleBookAnother = (): void => {
    setConfirmedAppointment(null);
    setSelectedStartTime(null);
    setSubmitError(null);
    setSuggestedSlots([]);
    setLiveSlotNotice(null);
  };

  return (
    <div className="space-y-5">
      {/* Page Sub-Header with Self-Service Lookup Button */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Book an Appointment</h2>
          <p className="text-xs text-slate-500">
            Real-time availability synced with our OpenClaw AI assistant • Instant APX-XXX receipt
          </p>
        </div>

        <button
          type="button"
          onClick={() => setIsLookupOpen(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:border-slate-400 transition shadow-2xs"
        >
          <Search className="w-3.5 h-3.5 text-blue-600" />
          <span>Check / Cancel Existing Booking</span>
        </button>
      </div>

      {confirmedAppointment ? (
        <BookingReceipt
          appointment={confirmedAppointment}
          service={services.find((s) => s.id === confirmedAppointment.serviceId)}
          specialist={specialists.find((sp) => sp.id === confirmedAppointment.specialistId)}
          onBookAnother={handleBookAnother}
        />
      ) : (
        <div className="space-y-5">
          {/* Step 1: Service Catalog */}
          <ServiceCatalog
            services={services}
            selectedServiceId={selectedServiceId}
            onSelectService={handleSelectService}
          />

          {/* Step 2 & Step 3 */}
          {selectedService && (
            <>
              <SlotPicker
                selectedService={selectedService}
                specialists={specialists}
                selectedSpecialistId={selectedSpecialistId}
                selectedDate={selectedDate}
                selectedStartTime={selectedStartTime}
                slots={slots}
                isLoadingSlots={isLoadingSlots}
                liveSlotNotice={liveSlotNotice}
                onChangeSpecialist={(spId) => {
                  setSelectedSpecialistId(spId);
                  setSelectedStartTime(null);
                  setLiveSlotNotice(null);
                }}
                onChangeDate={(date) => {
                  setSelectedDate(date);
                  setSelectedStartTime(null);
                  setLiveSlotNotice(null);
                }}
                onSelectSlot={(startTime) => {
                  setSelectedStartTime(startTime);
                  setLiveSlotNotice(null);
                  setSubmitError(null);
                  setSuggestedSlots([]);
                }}
              />

              <BookingForm
                selectedService={selectedService}
                selectedSpecialist={selectedSpecialist}
                selectedDate={selectedDate}
                selectedStartTime={selectedStartTime}
                isSubmitting={isSubmitting}
                submitError={submitError}
                suggestedSlots={suggestedSlots}
                onPickSuggestedSlot={handlePickSuggestedSlot}
                onSubmit={handleSubmitBooking}
              />
            </>
          )}
        </div>
      )}

      {/* Self-Service Booking Lookup / Cancellation Modal */}
      <BookingLookupModal
        isOpen={isLookupOpen}
        services={services}
        specialists={specialists}
        onClose={() => setIsLookupOpen(false)}
      />
    </div>
  );
}
