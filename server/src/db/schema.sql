-- SQLite Schema for ApexBook
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS services (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT CHECK(category IN ('Consultation', 'Full Package', 'Express')) NOT NULL,
    duration_minutes INTEGER CHECK(duration_minutes IN (30, 60, 90)) NOT NULL,
    price_php INTEGER CHECK(price_php >= 0) NOT NULL,
    description TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS specialists (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    avatar_initials TEXT CHECK(length(avatar_initials) = 2) NOT NULL,
    service_ids TEXT NOT NULL -- JSON array string
);

CREATE TABLE IF NOT EXISTS appointments (
    id TEXT PRIMARY KEY,
    reference_code TEXT NOT NULL UNIQUE,
    service_id TEXT NOT NULL REFERENCES services(id),
    specialist_id TEXT NOT NULL REFERENCES specialists(id),
    date TEXT NOT NULL, -- YYYY-MM-DD
    start_time TEXT NOT NULL, -- HH:mm
    end_time TEXT NOT NULL, -- HH:mm
    customer_name TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    notes TEXT,
    status TEXT CHECK(status IN ('Confirmed', 'Completed', 'No-Show', 'Cancelled')) DEFAULT 'Confirmed' NOT NULL,
    source TEXT CHECK(source IN ('WEB_PORTAL', 'OPENCLAW_BOT')) NOT NULL,
    created_at TEXT NOT NULL -- ISO-8601 UTC
);

CREATE INDEX IF NOT EXISTS idx_appointments_lookup 
ON appointments(date, specialist_id, status);

CREATE INDEX IF NOT EXISTS idx_appointments_ref 
ON appointments(reference_code);
