/**
 * @file format.ts
 * @description Locale, currency, phone validation, and Asia/Manila (UTC+8) date/time
 * formatting utilities shared across all ApexBook React views.
 *
 * Architecture Role: Client Tier — Localization & Formatting Helpers.
 * Target Timezone: Asia/Manila (UTC+8)
 * Currency Standard: Philippine Peso (₱)
 * Mobile Format: 09XXXXXXXXX (11 digits)
 */

import {
  getManilaDateString,
  getManilaNow,
  isPastManilaSlot,
  timeToMinutes
} from "@apexbook/shared";

// Re-export shared DST-safe Asia/Manila date/time helpers for client components
export { getManilaDateString, getManilaNow, isPastManilaSlot, timeToMinutes };

/** Regular expression validating a sanitized 11-digit Philippine mobile number. */
export const PH_PHONE_REGEX = /^09\d{9}$/;

/** Regular expression validating a 6-character ApexBook reference code (APX-XXX). */
export const APX_REF_REGEX = /^APX-[A-Z0-9]{3}$/i;

/**
 * Strips spaces and hyphens from a user-entered mobile number string.
 *
 * @param {string} rawPhone - User-entered phone string (e.g., "0917-123-4567").
 * @returns {string} Compact digits-only string (e.g., "09171234567").
 */
export function sanitizePhone(rawPhone: string): string {
  return rawPhone.replace(/[\s-]/g, "").trim();
}

/**
 * Formats an integer amount in Philippine Pesos (₱) with thousands separators.
 *
 * @param {number} amountPhp - Amount in PHP (e.g., 1200).
 * @returns {string} Formatted currency string (e.g., "₱1,200").
 */
export function formatPhp(amountPhp: number): string {
  return `₱${amountPhp.toLocaleString("en-PH")}`;
}

/**
 * Returns the current live clock string in Asia/Manila (e.g., "09:42 PM").
 *
 * @returns {string} Human-readable Manila time string.
 */
export function getManilaClockString(): string {
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true
  }).format(new Date());
}

/**
 * Formats a YYYY-MM-DD date string into a friendly label (e.g., "Today • Dec 2" or "Wed, Dec 3").
 *
 * @param {string} dateStr - Calendar date in YYYY-MM-DD format.
 * @returns {string} Friendly display label.
 */
export function formatDateLabel(dateStr: string): string {
  const today = getManilaDateString(0);
  const tomorrow = getManilaDateString(1);

  const [y, m, d] = dateStr.split("-").map(Number);
  const dateObj = new Date(Date.UTC(y, m - 1, d));
  const shortMonthDay = new Intl.DateTimeFormat("en-PH", {
    month: "short",
    day: "numeric",
    timeZone: "UTC"
  }).format(dateObj);

  if (dateStr === today) {
    return `Today (${shortMonthDay})`;
  }
  if (dateStr === tomorrow) {
    return `Tomorrow (${shortMonthDay})`;
  }

  return new Intl.DateTimeFormat("en-PH", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC"
  }).format(dateObj);
}

/**
 * Formats a 24-hour "HH:mm" time string into 12-hour AM/PM format (e.g., "14:30" -> "2:30 PM").
 *
 * @param {string} time24 - Time string in 24-hour "HH:mm" format.
 * @returns {string} Human-readable 12-hour time string.
 */
export function formatTime12h(time24: string): string {
  const [hoursRaw, minutes] = time24.split(":").map(Number);
  const period = hoursRaw >= 12 ? "PM" : "AM";
  const hours12 = hoursRaw % 12 === 0 ? 12 : hoursRaw % 12;
  return `${hours12}:${String(minutes).padStart(2, "0")} ${period}`;
}
