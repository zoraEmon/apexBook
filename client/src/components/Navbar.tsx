/**
 * @file Navbar.tsx
 * @description Persistent top navigation bar for ApexBook.
 * Provides brand identity, live Asia/Manila (UTC+8) clock, real-time SSE connection badge,
 * 1-click view switcher (Customer View, Admin View, OpenClaw AI Bot), and 1-click Demo Reset.
 *
 * Architecture Role: Client Tier — Global Navigation & Demo Presentation Controls (US-2.1, US-2.3).
 */

import { useEffect, useState } from "react";
import { Calendar, LayoutDashboard, MessageSquare, RotateCcw, Wifi, WifiOff } from "lucide-react";
import type { SSEConnectionStatus } from "../hooks/useSSE";
import { getManilaClockString } from "../utils/format";

/** Supported top-level demo views in the ApexBook Web Portal. */
export type ActiveView = "customer" | "admin" | "chat";

/**
 * Props contract for the global Navbar component.
 */
export interface NavbarProps {
  /** Currently active view tab. */
  activeView: ActiveView;
  /** Callback fired when the user clicks a view tab. */
  onChangeView: (view: ActiveView) => void;
  /** Live Server-Sent Events connection status. */
  sseStatus: SSEConnectionStatus;
  /** True while POST /api/demo/reset is in flight. */
  isResetting: boolean;
  /** Callback fired when the user clicks "Reset Demo Data". */
  onResetDemo: () => void;
}

/**
 * Top navigation header with 1-click role switching, Manila timezone indicator,
 * SSE sync health badge, and idempotent Demo Data Reset trigger.
 *
 * @param {NavbarProps} props - Navbar state and handlers.
 * @returns {JSX.Element} Rendered sticky header bar.
 */
export function Navbar({
  activeView,
  onChangeView,
  sseStatus,
  isResetting,
  onResetDemo
}: NavbarProps): JSX.Element {
  const [manilaClock, setManilaClock] = useState<string>(() => getManilaClockString());

  // Refresh the Asia/Manila clock display every 30 seconds
  useEffect(() => {
    const timer = setInterval(() => {
      setManilaClock(getManilaClockString());
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  const isLive = sseStatus === "connected";

  return (
    <header className="bg-white border-b border-slate-200 sticky top-0 z-30 shadow-xs">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        {/* Brand Identity & Manila Timezone Telemetry */}
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-blue-600 text-white font-bold text-sm flex items-center justify-center shadow-sm tracking-tight">
            APX
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base sm:text-lg font-bold text-slate-900 leading-tight">
                ApexBook
              </h1>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                  isLive
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-amber-50 text-amber-700 border-amber-200"
                }`}
                title="Real-time Server-Sent Events synchronization status"
              >
                {isLive ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                {isLive ? "Live Sync" : "Reconnecting"}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Asia/Manila (UTC+8) • {manilaClock} • Pay-on-Site (₱)
            </p>
          </div>
        </div>

        {/* 1-Click Role Switcher (No Login Required per Tier 1 PRD) */}
        <nav
          aria-label="Primary View Switcher"
          className="flex items-center bg-slate-100 p-1 rounded-lg border border-slate-200"
        >
          <button
            type="button"
            onClick={() => onChangeView("customer")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition ${
              activeView === "customer"
                ? "bg-white text-blue-600 shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>Customer View</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeView("admin")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition ${
              activeView === "admin"
                ? "bg-white text-blue-600 shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <LayoutDashboard className="w-3.5 h-3.5" />
            <span>Admin View</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeView("chat")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition ${
              activeView === "chat"
                ? "bg-white text-purple-700 shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>OpenClaw AI Bot</span>
          </button>
        </nav>

        {/* 1-Click Demo State Reset */}
        <button
          type="button"
          onClick={onResetDemo}
          disabled={isResetting}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 hover:border-slate-400 disabled:opacity-60 transition"
          title="Restore the default 4 services, 3 specialists, and 7 seed appointments"
        >
          <RotateCcw className={`w-3.5 h-3.5 ${isResetting ? "animate-spin" : ""}`} />
          <span>{isResetting ? "Resetting..." : "Reset Demo Data"}</span>
        </button>
      </div>
    </header>
  );
}
