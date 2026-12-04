/**
 * @file App.tsx
 * @description Root application component for the ApexBook Tier 1 Web Portal.
 * Manages unified catalog and appointments state, subscribes to real-time Server-Sent Events
 * via `useSSE`, renders live cross-channel toast alerts, handles 1-click Demo Reset, and
 * coordinates seamless 1-click switching across Customer View, Admin View, and OpenClaw AI Bot.
 *
 * Architecture Role: Client Tier — Root Application Shell & Real-Time State Coordinator.
 * Target Timezone: Asia/Manila (UTC+8)
 * Currency Standard: Philippine Peso (₱)
 */

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, Bell, Loader2 } from "lucide-react";
import type { Appointment, ServiceItem, Specialist } from "@apexbook/shared";
import { fetchAppointments, fetchCatalog, resetDemoData } from "./api/client";
import { useSSE } from "./hooks/useSSE";
import { ActiveView, Navbar } from "./components/Navbar";
import { CustomerView } from "./components/CustomerView/CustomerView";
import { AdminView } from "./components/AdminView/AdminView";
import { ChatSimulator } from "./components/ChatSimulator/ChatSimulator";

/**
 * Root ApexBook application component.
 *
 * @returns {JSX.Element} Complete ApexBook portal with sticky Navbar, live toasts, and active view.
 */
export default function App(): JSX.Element {
  const [activeView, setActiveView] = useState<ActiveView>("customer");
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [specialists, setSpecialists] = useState<Specialist[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);

  const [isLoadingInitial, setIsLoadingInitial] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isResetting, setIsResetting] = useState<boolean>(false);

  // Monotonic counters bumped by SSE events to refresh child views deterministically
  const [syncVersion, setSyncVersion] = useState<number>(0);
  const [demoResetVersion, setDemoResetVersion] = useState<number>(0);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  /** Displays a temporary non-intrusive toast notification for 4 seconds. */
  const showToast = useCallback((message: string): void => {
    setToastMessage(message);
  }, []);

  useEffect(() => {
    if (!toastMessage) {
      return;
    }
    const timer = setTimeout(() => setToastMessage(null), 4000);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  /** Fetches all appointments from GET /api/appointments. */
  const refreshAppointments = useCallback(async (): Promise<void> => {
    const latest = await fetchAppointments();
    setAppointments(latest);
  }, []);

  /** Loads initial catalog and appointments on application boot. */
  const loadInitialData = useCallback(async (): Promise<void> => {
    setIsLoadingInitial(true);
    setLoadError(null);
    try {
      const [catalogData, apptsData] = await Promise.all([
        fetchCatalog(),
        fetchAppointments()
      ]);
      setServices(catalogData.services);
      setSpecialists(catalogData.specialists);
      setAppointments(apptsData);
    } catch {
      setLoadError(
        "Unable to connect to the ApexBook Core API. Ensure the backend server is running on port 3001."
      );
    } finally {
      setIsLoadingInitial(false);
    }
  }, []);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  // Subscribe to real-time SSE events for < 1.5s cross-channel synchronization (FR-04, NFR-02)
  const { status: sseStatus } = useSSE({
    onBookingCreated: (created) => {
      setSyncVersion((v) => v + 1);
      void refreshAppointments();
      const channelLabel = created.source === "OPENCLAW_BOT" ? "OpenClaw AI" : "Web Portal";
      showToast(
        `New ${channelLabel} booking: ${created.referenceCode} (${created.startTime} on ${created.date})`
      );
    },
    onBookingUpdated: (updated) => {
      setSyncVersion((v) => v + 1);
      void refreshAppointments();
      showToast(
        updated.status === "Cancelled"
          ? `Slot released: ${updated.referenceCode} was Cancelled.`
          : `Booking ${updated.referenceCode} updated to ${updated.status}.`
      );
    },
    onDemoReset: () => {
      setSyncVersion((v) => v + 1);
      setDemoResetVersion((v) => v + 1);
      void loadInitialData();
      showToast("Demo data restored: 4 services, 3 specialists, 7 sample appointments.");
    }
  });

  /** Triggers POST /api/demo/reset to restore clean seed data across Web and OpenClaw. */
  const handleResetDemo = async (): Promise<void> => {
    setIsResetting(true);
    try {
      await resetDemoData();
      // When SSE is connected, the DEMO_RESET event handler refreshes state automatically;
      // only trigger a manual fallback reload if the SSE stream is currently reconnecting.
      if (sseStatus !== "connected") {
        await loadInitialData();
        setSyncVersion((v) => v + 1);
        setDemoResetVersion((v) => v + 1);
      }
    } catch {
      showToast("Demo reset failed. Please verify the API server is reachable.");
    } finally {
      setIsResetting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <Navbar
        activeView={activeView}
        onChangeView={setActiveView}
        sseStatus={sseStatus}
        isResetting={isResetting}
        onResetDemo={() => void handleResetDemo()}
      />

      {/* Live Cross-Channel SSE Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-40 max-w-sm bg-slate-900 text-white px-4 py-3 rounded-xl shadow-lg border border-slate-700 flex items-center gap-2.5 text-xs font-medium"
        >
          <Bell className="w-4 h-4 text-blue-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6">
        {isLoadingInitial ? (
          <div className="bg-white rounded-xl border border-slate-200 p-12 flex flex-col items-center justify-center gap-3 text-slate-500">
            <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
            <p className="text-sm font-medium">Loading ApexBook live schedule...</p>
          </div>
        ) : loadError ? (
          <div className="bg-rose-50 border border-rose-200 rounded-xl p-6 text-rose-900 flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold">API Connection Error</h2>
              <p className="text-xs mt-1">{loadError}</p>
              <button
                type="button"
                onClick={() => void loadInitialData()}
                className="mt-3 px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 transition"
              >
                Retry Connection
              </button>
            </div>
          </div>
        ) : (
          <>
            {activeView === "customer" && (
              <CustomerView
                services={services}
                specialists={specialists}
                syncVersion={syncVersion}
              />
            )}

            {activeView === "admin" && (
              <AdminView
                appointments={appointments}
                services={services}
                specialists={specialists}
                onRefreshAppointments={refreshAppointments}
                onNotify={showToast}
              />
            )}

            {/* Keep ChatSimulator mounted across tab switches so live demo transcripts persist */}
            <div className={activeView === "chat" ? "block" : "hidden"}>
              <ChatSimulator demoResetVersion={demoResetVersion} />
            </div>
          </>
        )}
      </main>
    </div>
  );
}
