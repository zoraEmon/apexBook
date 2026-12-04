/**
 * @file ChatSimulator.tsx
 * @description Interactive OpenClaw Conversational AI Bot Simulator for ApexBook.
 * Allows customers and live demo presenters to chat naturally, execute the 4 grounded
 * OpenClaw tools against the real ApexBook API, inspect expandable Tool Call Trace badges,
 * and verify zero-hallucination bookings syncing in < 1.5s to Customer & Admin Views.
 *
 * Architecture Role: Client Tier — Interactive OpenClaw Demo Client (Epic 5, US-5.2).
 */

import { FormEvent, useEffect, useRef, useState } from "react";
import {
  Bot,
  CheckCircle2,
  Loader2,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  User,
  Wrench,
  XCircle
} from "lucide-react";
import {
  OpenClawConversationState,
  processOpenClawMessage,
  ToolCallTrace
} from "./openclawEngine";

/**
 * Single rendered chat bubble in the OpenClaw simulator transcript.
 */
interface ChatMessage {
  /** Unique message identifier. */
  id: string;
  /** Message author role. */
  role: "user" | "assistant";
  /** Message body text (supports simple **bold** and `code` inline formatting). */
  text: string;
  /** Optional deterministic OpenClaw tool execution traces attached to bot replies. */
  traces?: ToolCallTrace[];
  /** Optional 1-click quick-reply suggestions. */
  quickReplies?: string[];
  /** Timestamp label for display. */
  timestamp: string;
}

/** Initial greeting message shown when the simulator opens or resets. */
function createWelcomeMessage(): ChatMessage {
  return {
    id: "welcome",
    role: "assistant",
    text:
      "Hello! I'm the **OpenClaw AI Booking Assistant** connected directly to the live ApexBook schedule.\n\n" +
      "Try asking about our services & `₱` rates, checking specialist availability, booking a slot in 3–4 turns, or testing my scope guardrails below!",
    quickReplies: [
      "What services & rates do you offer?",
      "Who is available tomorrow for Full Service Package?",
      "Book an appointment",
      "Check booking APX-204 09189876543",
      "Can I pay via GCash or get a discount?"
    ],
    timestamp: new Date().toLocaleTimeString("en-PH", {
      hour: "2-digit",
      minute: "2-digit"
    })
  };
}

/**
 * Props contract for ChatSimulator.
 */
export interface ChatSimulatorProps {
  /** Monotonic counter incremented when Demo Reset fires so the chat notices fresh seed state. */
  demoResetVersion: number;
}

/**
 * Interactive OpenClaw Conversational AI Simulator component.
 *
 * @param {ChatSimulatorProps} props - Demo reset version signal.
 * @returns {JSX.Element} Full chat simulator workspace with sidebar guardrails summary.
 */
export function ChatSimulator({ demoResetVersion }: ChatSimulatorProps): JSX.Element {
  const [messages, setMessages] = useState<ChatMessage[]>(() => [createWelcomeMessage()]);
  const [conversationState, setConversationState] = useState<OpenClawConversationState>({
    activeIntent: null
  });
  const [inputText, setInputText] = useState<string>("");
  const [isThinking, setIsThinking] = useState<boolean>(false);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  // Scroll transcript to latest message automatically
  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isThinking]);

  // Reset conversation draft cleanly whenever Demo Data Reset is triggered
  useEffect(() => {
    if (demoResetVersion > 0) {
      setConversationState({ activeIntent: null });
      setMessages([
        createWelcomeMessage(),
        {
          id: `reset-${demoResetVersion}`,
          role: "assistant",
          text: "Demo data was reset! All 4 services, 3 specialists, and 7 sample appointments are freshly restored.",
          timestamp: new Date().toLocaleTimeString("en-PH", {
            hour: "2-digit",
            minute: "2-digit"
          })
        }
      ]);
    }
  }, [demoResetVersion]);

  /** Sends a message (typed or from a quick-reply chip) through the grounded OpenClaw engine. */
  const sendMessage = async (textToSend: string): Promise<void> => {
    const trimmed = textToSend.trim();
    if (!trimmed || isThinking) {
      return;
    }

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      text: trimmed,
      timestamp: new Date().toLocaleTimeString("en-PH", {
        hour: "2-digit",
        minute: "2-digit"
      })
    };

    setMessages((prev) => [...prev, userMsg]);
    setInputText("");
    setIsThinking(true);

    try {
      const reply = await processOpenClawMessage(trimmed, conversationState);
      setConversationState(reply.nextState);

      const botMsg: ChatMessage = {
        id: `bot-${Date.now()}`,
        role: "assistant",
        text: reply.text,
        traces: reply.traces,
        quickReplies: reply.quickReplies,
        timestamp: new Date().toLocaleTimeString("en-PH", {
          hour: "2-digit",
          minute: "2-digit"
        })
      };
      setMessages((prev) => [...prev, botMsg]);
    } catch (err: unknown) {
      // Surface unexpected network or API failures as a friendly assistant reply instead of dropping the turn
      const fallbackMessage =
        err instanceof Error ? err.message : "Unable to reach the ApexBook Core API right now.";
      const errorBotMsg: ChatMessage = {
        id: `bot-err-${Date.now()}`,
        role: "assistant",
        text: `Sorry, I ran into a connection issue while contacting the ApexBook schedule (${fallbackMessage}). Please try again in a moment.`,
        quickReplies: ["What services & rates do you offer?", "Book an appointment"],
        timestamp: new Date().toLocaleTimeString("en-PH", {
          hour: "2-digit",
          minute: "2-digit"
        })
      };
      setMessages((prev) => [...prev, errorBotMsg]);
    } finally {
      setIsThinking(false);
    }
  };

  /** Handles HTML form submission. */
  const handleFormSubmit = (e: FormEvent): void => {
    e.preventDefault();
    void sendMessage(inputText);
  };

  /** Clears the local chat transcript and draft state. */
  const handleClearChat = (): void => {
    setConversationState({ activeIntent: null });
    setMessages([createWelcomeMessage()]);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
      {/* Main Interactive Chat Window */}
      <section className="lg:col-span-2 bg-white rounded-xl border border-slate-200 shadow-xs flex flex-col h-[640px] overflow-hidden">
        {/* Chat Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 bg-gradient-to-r from-purple-700 to-indigo-700 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-white/15 flex items-center justify-center">
              <Bot className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold leading-tight">OpenClaw AI Booking Assistant</h2>
              <p className="text-[11px] text-purple-100">
                Grounded Tool Execution • Live Shared SQLite Schedule (source: OPENCLAW_BOT)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClearChat}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/15 hover:bg-white/25 text-xs font-semibold transition"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear</span>
          </button>
        </div>

        {/* Message Transcript */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-slate-50/70">
          {messages.map((msg) => {
            const isUser = msg.role === "user";

            return (
              <div key={msg.id} className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[85%] space-y-1.5 ${isUser ? "items-end" : "items-start"}`}>
                  <div
                    className={`flex items-center gap-1.5 text-[10px] font-semibold text-slate-400 ${
                      isUser ? "justify-end" : "justify-start"
                    }`}
                  >
                    {isUser ? (
                      <>
                        <span>Customer • {msg.timestamp}</span>
                        <User className="w-3 h-3" />
                      </>
                    ) : (
                      <>
                        <Bot className="w-3 h-3 text-purple-600" />
                        <span>OpenClaw AI • {msg.timestamp}</span>
                      </>
                    )}
                  </div>

                  {/* Deterministic Tool Call Traces */}
                  {!isUser && msg.traces && msg.traces.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {msg.traces.map((trace, index) => (
                        <div
                          key={`${msg.id}-trace-${index}`}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-mono border ${
                            trace.ok
                              ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                              : "bg-rose-50 text-rose-800 border-rose-200"
                          }`}
                          title={trace.summary}
                        >
                          <Wrench className="w-2.5 h-2.5" />
                          <span className="font-bold">{trace.toolName}</span>
                          <span>• {trace.statusCode}</span>
                          {trace.ok ? (
                            <CheckCircle2 className="w-2.5 h-2.5" />
                          ) : (
                            <XCircle className="w-2.5 h-2.5" />
                          )}
                          <span className="opacity-70">({trace.durationMs}ms)</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Chat Bubble */}
                  <div
                    className={`rounded-2xl px-4 py-3 text-xs leading-relaxed whitespace-pre-line shadow-2xs ${
                      isUser
                        ? "bg-blue-600 text-white rounded-br-sm"
                        : "bg-white text-slate-800 border border-slate-200 rounded-bl-sm"
                    }`}
                  >
                    {msg.text}
                  </div>

                  {/* 1-Click Quick-Reply Pills */}
                  {!isUser && msg.quickReplies && msg.quickReplies.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {msg.quickReplies.map((qr) => (
                        <button
                          key={qr}
                          type="button"
                          disabled={isThinking}
                          onClick={() => void sendMessage(qr)}
                          className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-purple-50 text-purple-800 border border-purple-200 hover:bg-purple-100 disabled:opacity-50 transition"
                        >
                          {qr}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {isThinking && (
            <div className="flex items-center gap-2 text-xs text-purple-700 font-medium">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>OpenClaw is executing live API tools...</span>
            </div>
          )}

          <div ref={scrollEndRef} />
        </div>

        {/* Message Composer */}
        <form
          onSubmit={handleFormSubmit}
          className="p-3 bg-white border-t border-slate-200 flex items-center gap-2"
        >
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder="Ask about services, check availability, or book a slot..."
            className="flex-1 px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500"
          />
          <button
            type="submit"
            disabled={isThinking || inputText.trim().length === 0}
            className="px-4 py-2 rounded-lg bg-purple-700 hover:bg-purple-800 disabled:bg-slate-300 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send</span>
          </button>
        </form>
      </section>

      {/* Right Sidebar: Registered OpenClaw Tools & Grounding Guardrails */}
      <aside className="space-y-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs space-y-3">
          <div className="flex items-center gap-2 text-purple-800">
            <Sparkles className="w-4 h-4" />
            <h3 className="text-xs font-bold uppercase tracking-wider">
              Active OpenClaw Tools
            </h3>
          </div>
          <ul className="space-y-2 text-xs text-slate-600">
            <li className="p-2 rounded-lg bg-slate-50 border border-slate-100">
              <div className="font-mono font-bold text-slate-800">apexbook_get_catalog</div>
              <div className="text-[11px]">GET /api/catalog — Live ₱ rates & staff</div>
            </li>
            <li className="p-2 rounded-lg bg-slate-50 border border-slate-100">
              <div className="font-mono font-bold text-slate-800">
                apexbook_check_availability
              </div>
              <div className="text-[11px]">GET /api/availability — Real-time open slots</div>
            </li>
            <li className="p-2 rounded-lg bg-slate-50 border border-slate-100">
              <div className="font-mono font-bold text-slate-800">apexbook_create_booking</div>
              <div className="text-[11px]">POST /api/appointments — Atomic APX-XXX lock</div>
            </li>
            <li className="p-2 rounded-lg bg-slate-50 border border-slate-100">
              <div className="font-mono font-bold text-slate-800">apexbook_lookup_or_cancel</div>
              <div className="text-[11px]">Phone-verified status check & slot release</div>
            </li>
          </ul>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs space-y-2.5">
          <div className="flex items-center gap-2 text-emerald-700">
            <ShieldCheck className="w-4 h-4" />
            <h3 className="text-xs font-bold uppercase tracking-wider">
              Anti-Hallucination Guardrails
            </h3>
          </div>
          <ul className="list-disc pl-4 space-y-1.5 text-[11px] text-slate-600 leading-relaxed">
            <li>
              <strong>Zero Ghost Bookings:</strong> Never outputs an <code>APX-XXX</code> code
              unless <code>POST /api/appointments</code> returns HTTP <code>201</code>.
            </li>
            <li>
              <strong>PH Mobile Check:</strong> Validates <code>09XXXXXXXXX</code> before booking.
            </li>
            <li>
              <strong>409 Recovery:</strong> Automatically suggests nearest open slots on
              concurrent collision.
            </li>
            <li>
              <strong>Scope Refusal:</strong> Declines medical advice, discounts, and GCash/card
              links (Pay-on-Site <code>₱</code> only).
            </li>
          </ul>
        </div>
      </aside>
    </div>
  );
}
