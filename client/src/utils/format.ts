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
 * Computes a calendar date string (YYYY-MM-DD) anchored to Asia/Manila (UTC+8),
 * optionally offset by a number of days from Manila today.
 *
 * @param {number} [offsetDays=0] - Number of days to add (e.g., 0 = Today, 1 = Tomorrow).
 * @returns {string} ISO calendar date string in YYYY-MM-DD format.
 */
export function getManilaDateString(offsetDays: number = 0): string {
  const now = new Date();
  const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
  const manilaDate = new Date(utcMs + 8 * 3600000);
  if (offsetDays !== 0) {
    manilaDate.setDate(manilaDate.getDate() + offsetDays);
  }
  const year = manilaDate.getFullYear();
  const month = String(manilaDate.getMonth() + 1).padStart(2, "0");
  const day = String(manilaDate.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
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

/**
 * Converts a 24-hour "HH:mm" time string to total minutes from midnight.
 *
 * @param {string} time24 - Time string in "HH:mm" format.
 * @returns {number} Minutes since 00:00.
 */
export function timeToMinutes(time24: string): number {
  const [h, m] = time24.split(":").map(Number);
  return h * 60 + m;
}

/**
 * Computes the current calendar date (`YYYY-MM-DD`) and elapsed minutes since midnight
 * in `Asia/Manila` (`UTC+8`), independent of the browser's local timezone.
 *
 * @param {Date} [referenceNow=new Date()] - Optional Date reference for deterministic evaluation.
 * @returns {{ date: string; minutes: number }} Current Manila date and minutes elapsed since 00:00.
 */
export function getManilaNow(referenceNow: Date = new Date()): { date: string; minutes: number } {
  // Philippines observes fixed UTC+8 year-round without DST
  const manilaUtcView = new Date(referenceNow.getTime() + 8 * 60 * 60 * 1000);
  const year = manilaUtcView.getUTCFullYear();
  const month = String(manilaUtcView.getUTCMonth() + 1).padStart(2, "0");
  const day = String(manilaUtcView.getUTCDate()).padStart(2, "0");
  const minutes = manilaUtcView.getUTCHours() * 60 + manilaUtcView.getUTCMinutes();

  return {
    date: `${year}-${month}-${day}`,
    minutes
  };
}

/**
 * Evaluates whether a candidate `(dateStr, startTime)` slot has already passed in `Asia/Manila`.
 * Used by the Customer SlotPicker to label elapsed slots as "Past" rather than "Booked".
 *
 * @param {string} dateStr - Calendar date in YYYY-MM-DD format (Asia/Manila).
 * @param {string} startTime - 24-hour start time in HH:mm format.
 * @param {Date} [referenceNow=new Date()] - Optional Date reference for deterministic evaluation.
 * @returns {boolean} True if the date is before Manila today, or today with startTime <= current Manila minute.
 */
export function isPastManilaSlot(
  dateStr: string,
  startTime: string,
  referenceNow: Date = new Date()
): boolean {
  const { date: todayManila, minutes: currentManilaMinutes } = getManilaNow(referenceNow);

  // Any calendar date strictly before today in Manila is entirely in the past
  if (dateStr < todayManila) {
    return true;
  }

  // On today's date, slots whose start time is at or before the current Manila minute have elapsed
  if (dateStr === todayManila) {
    return timeToMinutes(startTime) <= currentManilaMinutes;
  }

  return false;
}
