/**
 * @file AdminView.tsx
 * @description Business Owner Operations & Calendar Dashboard container.
 * Combines live KPIs (Total, Confirmed, Completed, Projected Revenue in ₱),
 * date/channel/status filter controls, the pure-Tailwind Specialist Schedule Timeline Grid,
 * and the 1-click Appointment Management Table.
 *
 * Architecture Role: Client Tier — Admin Dashboard Container (Epic 4).
 */

import { type FormEvent, useEffect, useState } from "react";
import { CalendarDays, Filter, KeyRound, Lock, ShieldCheck } from "lucide-react";
import type {
  Appointment,
  BookingSource,
  BookingStatus,
  ServiceItem,
  Specialist
} from "@apexbook/shared";
import {
  ApiError,
  createAdminSession,
  fetchAdminSession,
  revokeAdminSession,
  updateAppointmentStatus
} from "../../api/client";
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

  // Server-verified HttpOnly admin session state (never stores ADMIN_API_KEY in browser storage)
  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState<boolean>(false);
  const [isAdminConfigured, setIsAdminConfigured] = useState<boolean>(true);
  const [isSessionLoading, setIsSessionLoading] = useState<boolean>(true);
  const [adminKeyInput, setAdminKeyInput] = useState<string>("");
  const [isAuthenticating, setIsAuthenticating] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Query GET /api/admin/session on mount to reflect any active server-issued HttpOnly session cookie
  useEffect(() => {
    let isMounted = true;
    void fetchAdminSession()
      .then((session) => {
        if (isMounted) {
          setIsAdminAuthenticated(session.authenticated);
          setIsAdminConfigured(session.configured);
        }
      })
      .catch(() => {
        if (isMounted) {
          setIsAdminAuthenticated(false);
        }
      })
      .finally(() => {
        if (isMounted) {
          setIsSessionLoading(false);
        }
      });
    return () => {
      isMounted = false;
    };
  }, []);

  /** Exchanges the operator-entered secret for an HttpOnly admin session cookie and clears input state. */
  const handleUnlockAdminSession = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const trimmedKey = adminKeyInput.trim();
    if (!trimmedKey) {
      setAuthError("Enter the server ADMIN_API_KEY to unlock admin status actions.");
      return;
    }

    setIsAuthenticating(true);
    setAuthError(null);
    // Clear key from React input state immediately so the secret never lingers in memory
    setAdminKeyInput("");
    try {
      const session = await createAdminSession(trimmedKey);
      setIsAdminAuthenticated(session.authenticated);
      setIsAdminConfigured(session.configured);
      onNotify("Admin session unlocked — status actions are now enabled.");
    } catch (err: unknown) {
      setIsAdminAuthenticated(false);
      setAuthError(err instanceof ApiError ? err.message : "Failed to verify admin credentials.");
    } finally {
      setIsAuthenticating(false);
    }
  };

  /** Revokes the server-side admin session cookie immediately. */
  const handleLockAdminSession = async (): Promise<void> => {
    setIsAuthenticating(true);
    try {
      const session = await revokeAdminSession();
      setIsAdminAuthenticated(session.authenticated);
      setIsAdminConfigured(session.configured);
      onNotify("Admin session locked.");
    } catch {
      onNotify("Unable to lock admin session. Please retry.");
    } finally {
      setIsAuthenticating(false);
    }
  };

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
      // If the server rejected the request as 401 UNAUTHORIZED, reflect locked session state
      if (err instanceof ApiError && err.statusCode === 401) {
        setIsAdminAuthenticated(false);
        setAuthError(err.message);
      }
      // Surface specific server conflict/auth messages (e.g., 409 ERR_SLOT_TAKEN, 401 UNAUTHORIZED)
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

      {/* Server-Verified Admin Session Control Bar (HttpOnly Cookie — Zero Bundled Secrets) */}
      {!isSessionLoading && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs ${
            isAdminAuthenticated
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : "bg-amber-50 border-amber-200 text-amber-900"
          }`}
        >
          {isAdminAuthenticated ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 font-semibold">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>Admin Session Active (HttpOnly server session)</span>
              </div>
              <button
                type="button"
                disabled={isAuthenticating}
                onClick={() => void handleLockAdminSession()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white border border-emerald-300 text-emerald-800 font-semibold hover:bg-emerald-100 disabled:opacity-50 transition"
              >
                <Lock className="w-3.5 h-3.5" />
                Lock Session
              </button>
            </div>
          ) : !isAdminConfigured ? (
            <div className="flex items-center gap-2 font-medium">
              <Lock className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                Admin status actions are disabled because <code>ADMIN_API_KEY</code> is not
                provisioned on the server. Set <code>ADMIN_API_KEY</code> in the server environment
                and restart to enable privileged status transitions.
              </span>
            </div>
          ) : (
            <form
              onSubmit={(e) => void handleUnlockAdminSession(e)}
              className="flex flex-wrap items-center justify-between gap-3"
            >
              <div className="inline-flex items-center gap-2 font-medium">
                <KeyRound className="w-4 h-4 text-amber-700 shrink-0" />
                <span>
                  Admin status transitions require a verified server session. Enter{" "}
                  <code>ADMIN_API_KEY</code> to unlock:
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="password"
                  value={adminKeyInput}
                  onChange={(e) => setAdminKeyInput(e.target.value)}
                  placeholder="Server ADMIN_API_KEY"
                  autoComplete="off"
                  aria-label="Server admin API key"
                  className="px-2.5 py-1.5 rounded-md border border-amber-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400"
                />
                <button
                  type="submit"
                  disabled={isAuthenticating}
                  className="px-3 py-1.5 rounded-md bg-slate-900 text-white font-semibold hover:bg-slate-800 disabled:opacity-50 transition"
                >
                  {isAuthenticating ? "Verifying..." : "Unlock Admin"}
                </button>
              </div>
              {authError && (
                <p className="w-full text-red-700 font-medium" role="alert">
                  {authError}
                </p>
              )}
            </form>
          )}
        </div>
      )}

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
        actionsDisabled={!isAdminAuthenticated || isSessionLoading}
        actionsDisabledReason={
          isSessionLoading
            ? "Checking admin session status..."
            : !isAdminConfigured
              ? "Admin actions are disabled because ADMIN_API_KEY is not configured on the server."
              : "Unlock the Admin Session above to change appointment statuses."
        }
        onUpdateStatus={handleUpdateStatus}
      />
    </div>
  );
}
