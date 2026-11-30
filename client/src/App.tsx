import { useState } from "react";

export default function App() {
  const [activeView, setActiveView] = useState<"customer" | "admin" | "chat">("customer");

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between sticky top-0 z-30">
        <div className="flex items-center space-x-3">
          <div className="w-9 h-9 rounded-lg bg-blue-600 text-white font-bold flex items-center justify-center shadow-sm">
            APX
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900 leading-tight">ApexBook</h1>
            <p className="text-xs text-slate-500">Tier 1 SME Scheduling Portal (Asia/Manila UTC+8)</p>
          </div>
        </div>

        {/* View Switcher Demo Toggle */}
        <div className="flex items-center bg-slate-100 p-1 rounded-lg border border-slate-200">
          <button
            onClick={() => setActiveView("customer")}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
              activeView === "customer"
                ? "bg-white text-blue-600 shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            📅 Customer View
          </button>
          <button
            onClick={() => setActiveView("admin")}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
              activeView === "admin"
                ? "bg-white text-blue-600 shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            📊 Admin View
          </button>
          <button
            onClick={() => setActiveView("chat")}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
              activeView === "chat"
                ? "bg-white text-blue-600 shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            💬 OpenClaw AI Bot
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto p-6">
        <div className="bg-white rounded-xl border border-slate-200 p-8 shadow-sm">
          <h2 className="text-xl font-bold text-slate-800 mb-2">Welcome to ApexBook</h2>
          <p className="text-slate-600 mb-4">
            Active Mode: <span className="font-semibold uppercase text-blue-600">{activeView}</span>
          </p>
          <div className="text-sm text-slate-500">
            System scaffold initialized with shared types, Node.js + better-sqlite3 engine, and React client.
          </div>
        </div>
      </main>
    </div>
  );
}
