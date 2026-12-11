export function initializeDatabase(db) {
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin')),
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY,
      code TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      venue TEXT NOT NULL,
      category TEXT NOT NULL,
      starts_at TEXT NOT NULL,
      ticket_price REAL NOT NULL CHECK (ticket_price >= 0),
      seats_available INTEGER NOT NULL CHECK (seats_available >= 0)
    );
    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
      tickets INTEGER NOT NULL CHECK (tickets >= 1),
      total_price REAL NOT NULL CHECK (total_price >= 0),
      booked_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled'))
    );
    CREATE INDEX IF NOT EXISTS bookings_user_id_idx ON bookings(user_id);
    CREATE INDEX IF NOT EXISTS events_starts_at_idx ON events(starts_at);
  `);
}
