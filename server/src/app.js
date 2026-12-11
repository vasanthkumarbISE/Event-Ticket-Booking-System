import bcrypt from "bcryptjs";
import express from "express";
import jwt from "jsonwebtoken";
import { initializeDatabase } from "./db.js";

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const categories = new Set(["concert", "conference", "sports", "theatre", "other"]);
const eventFields = {
  code: "code",
  name: "name",
  venue: "venue",
  category: "category",
  startsAt: "starts_at",
  ticketPrice: "ticket_price",
  seatsAvailable: "seats_available"
};

function isPositiveInteger(value) {
  return Number.isInteger(value) && value >= 1;
}

function validateEvent(input, partial = false) {
  const values = {};
  for (const [field, column] of Object.entries(eventFields)) {
    if (partial && !Object.hasOwn(input, field)) continue;
    const value = input[field];
    if (field === "ticketPrice") {
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
        throw new HttpError(400, "Ticket price must be a non-negative number.");
      }
    } else if (field === "seatsAvailable") {
      if (!Number.isInteger(value) || value < 0) {
        throw new HttpError(400, "Available seats must be a non-negative whole number.");
      }
    } else if (field === "startsAt") {
      if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
        throw new HttpError(400, "Event date and time must be a valid date.");
      }
    } else if (typeof value !== "string" || !value.trim()) {
      throw new HttpError(400, `${field} is required.`);
    }
    if (field === "category" && !categories.has(value.toLowerCase())) {
      throw new HttpError(400, "Category must be concert, conference, sports, theatre, or other.");
    }
    values[column] = field === "category" ? value.toLowerCase() : value;
  }
  if (!partial && Object.keys(values).length !== Object.keys(eventFields).length) {
    throw new HttpError(400, "All event fields are required.");
  }
  if (partial && Object.keys(values).length === 0) {
    throw new HttpError(400, "Provide at least one event field to update.");
  }
  return values;
}

function eventDto(row) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    venue: row.venue,
    category: row.category,
    startsAt: row.starts_at,
    ticketPrice: row.ticket_price,
    seatsAvailable: row.seats_available
  };
}

function bookingDto(row) {
  return {
    id: row.id,
    eventId: row.event_id,
    eventName: row.event_name,
    venue: row.venue,
    startsAt: row.starts_at,
    tickets: row.tickets,
    totalPrice: row.total_price,
    bookedAt: row.booked_at,
    status: row.status
  };
}

function transaction(db, work) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function createApp({ db, jwtSecret = process.env.JWT_SECRET || "local-development-secret-change-me", clock = () => new Date() }) {
  initializeDatabase(db);
  const app = express();
  app.use(express.json({ limit: "32kb" }));

  function authenticate(req, _res, next) {
    const authorization = req.get("authorization") || "";
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) return next(new HttpError(401, "A valid bearer token is required."));
    try {
      const payload = jwt.verify(match[1], jwtSecret);
      const user = db.prepare("SELECT id, name, email, role FROM users WHERE id = ?").get(payload.sub);
      if (!user) throw new HttpError(401, "This account no longer exists.");
      req.user = user;
      return next();
    } catch (error) {
      if (error instanceof HttpError) return next(error);
      return next(new HttpError(401, "The access token is invalid or expired."));
    }
  }

  function requireAdmin(req, _res, next) {
    if (req.user.role !== "admin") return next(new HttpError(403, "Administrator access is required."));
    return next();
  }

  function issueToken(user) {
    return jwt.sign({ sub: user.id }, jwtSecret, { expiresIn: "12h" });
  }

  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));

  app.post("/api/auth/register", async (req, res, next) => {
    try {
      const { name, email, password } = req.body || {};
      if (typeof name !== "string" || !name.trim()) throw new HttpError(400, "Name is required.");
      if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "A valid email is required.");
      if (typeof password !== "string" || password.length < 8) throw new HttpError(400, "Password must be at least 8 characters.");
      const passwordHash = await bcrypt.hash(password, 12);
      try {
        const result = db.prepare("INSERT INTO users (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)")
          .run(name.trim(), email.trim().toLowerCase(), passwordHash, clock().toISOString());
        const user = { id: Number(result.lastInsertRowid), name: name.trim(), email: email.trim().toLowerCase(), role: "member" };
        return res.status(201).json({ user, token: issueToken(user) });
      } catch (error) {
        if (error.errcode === 2067 || error.code === "SQLITE_CONSTRAINT_UNIQUE") throw new HttpError(409, "An account with this email already exists.");
        throw error;
      }
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/auth/login", async (req, res, next) => {
    try {
      const { email, password } = req.body || {};
      if (typeof email !== "string" || typeof password !== "string") throw new HttpError(400, "Email and password are required.");
      const user = db.prepare("SELECT id, name, email, role, password_hash FROM users WHERE email = ?").get(email.trim());
      if (!user || !(await bcrypt.compare(password, user.password_hash))) {
        throw new HttpError(401, "Email or password is incorrect.");
      }
      const { password_hash: _passwordHash, ...safeUser } = user;
      return res.json({ user: safeUser, token: issueToken(safeUser) });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/events/search", authenticate, (req, res, next) => {
    try {
      const clauses = ["starts_at > ?"];
      const values = [clock().toISOString()];
      for (const [parameter, column] of [["name", "name"], ["venue", "venue"], ["category", "category"]]) {
        const search = req.query[parameter];
        if (typeof search === "string" && search.trim()) {
          clauses.push(`LOWER(${column}) LIKE ?`);
          values.push(`%${search.trim().toLowerCase()}%`);
        }
      }
      for (const [parameter, operator] of [["from", ">="], ["to", "<="]]) {
        const dateValue = req.query[parameter];
        if (dateValue !== undefined) {
          if (typeof dateValue !== "string" || Number.isNaN(Date.parse(dateValue))) {
            throw new HttpError(400, `${parameter} must be a valid date.`);
          }
          const date = new Date(dateValue);
          if (parameter === "to" && /^\d{4}-\d{2}-\d{2}$/.test(dateValue)) {
            date.setUTCHours(23, 59, 59, 999);
          }
          clauses.push(`starts_at ${operator} ?`);
          values.push(date.toISOString());
        }
      }
      for (const [parameter, operator] of [["minPrice", ">="], ["maxPrice", "<="]]) {
        if (req.query[parameter] !== undefined) {
          const amount = Number(req.query[parameter]);
          if (!Number.isFinite(amount) || amount < 0) throw new HttpError(400, `${parameter} must be a non-negative number.`);
          clauses.push(`ticket_price ${operator} ?`);
          values.push(amount);
        }
      }
      const rows = db.prepare(`SELECT * FROM events WHERE ${clauses.join(" AND ")} ORDER BY starts_at`)
        .all(...values);
      return res.json(rows.map(eventDto));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/events", authenticate, (_req, res) => {
    const rows = db.prepare("SELECT * FROM events WHERE starts_at > ? ORDER BY starts_at").all(clock().toISOString());
    res.json(rows.map(eventDto));
  });

  app.post("/api/events", authenticate, requireAdmin, (req, res, next) => {
    try {
      const values = validateEvent(req.body || {});
      const result = db.prepare("INSERT INTO events (code, name, venue, category, starts_at, ticket_price, seats_available) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(values.code.trim(), values.name.trim(), values.venue.trim(), values.category, new Date(values.starts_at).toISOString(), values.ticket_price, values.seats_available);
      const created = db.prepare("SELECT * FROM events WHERE id = ?").get(result.lastInsertRowid);
      return res.status(201).json(eventDto(created));
    } catch (error) {
      if (error.errcode === 2067 || error.code === "SQLITE_CONSTRAINT_UNIQUE") return next(new HttpError(409, "An event with this code already exists."));
      return next(error);
    }
  });

  app.put("/api/events/:id", authenticate, requireAdmin, (req, res, next) => {
    try {
      const values = validateEvent(req.body || {}, true);
      const id = Number(req.params.id);
      const existing = db.prepare("SELECT id FROM events WHERE id = ?").get(id);
      if (!existing) throw new HttpError(404, "Event not found.");
      const entries = Object.entries(values);
      const normalized = entries.map(([column, value]) => [column, column === "starts_at" ? new Date(value).toISOString() : typeof value === "string" ? value.trim() : value]);
      db.prepare(`UPDATE events SET ${normalized.map(([column]) => `${column} = ?`).join(", ")} WHERE id = ?`)
        .run(...normalized.map(([, value]) => value), id);
      return res.json(eventDto(db.prepare("SELECT * FROM events WHERE id = ?").get(id)));
    } catch (error) {
      if (error.errcode === 2067 || error.code === "SQLITE_CONSTRAINT_UNIQUE") return next(new HttpError(409, "An event with this code already exists."));
      return next(error);
    }
  });

  app.delete("/api/events/:id", authenticate, requireAdmin, (req, res, next) => {
    try {
      const result = db.prepare("DELETE FROM events WHERE id = ?").run(Number(req.params.id));
      if (!result.changes) throw new HttpError(404, "Event not found.");
      return res.status(204).end();
    } catch (error) {
      if (error.errcode === 787 || error.errcode === 1811 || error.code === "SQLITE_CONSTRAINT_FOREIGNKEY") return next(new HttpError(409, "An event with bookings cannot be deleted."));
      return next(error);
    }
  });

  app.post("/api/events/:id/add-seats", authenticate, requireAdmin, (req, res, next) => {
    try {
      const { seats } = req.body || {};
      if (!isPositiveInteger(seats)) throw new HttpError(400, "Seats must be a whole number of at least 1.");
      const result = db.prepare("UPDATE events SET seats_available = seats_available + ? WHERE id = ?").run(seats, Number(req.params.id));
      if (!result.changes) throw new HttpError(404, "Event not found.");
      return res.json(eventDto(db.prepare("SELECT * FROM events WHERE id = ?").get(Number(req.params.id))));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/events/:id/book", authenticate, (req, res, next) => {
    try {
      const { tickets } = req.body || {};
      if (!isPositiveInteger(tickets)) throw new HttpError(400, "Tickets must be a whole number of at least 1.");
      const booking = transaction(db, () => {
        const event = db.prepare("SELECT * FROM events WHERE id = ?").get(Number(req.params.id));
        if (!event) throw new HttpError(404, "Event not found.");
        const bookedAt = clock();
        if (Date.parse(event.starts_at) <= bookedAt.getTime()) throw new HttpError(400, "This event has already started or passed.");
        const update = db.prepare("UPDATE events SET seats_available = seats_available - ? WHERE id = ? AND seats_available >= ?")
          .run(tickets, event.id, tickets);
        if (!update.changes) throw new HttpError(409, "There are not enough seats available.");
        const totalPrice = Math.round(event.ticket_price * tickets * 100) / 100;
        const result = db.prepare("INSERT INTO bookings (user_id, event_id, tickets, total_price, booked_at) VALUES (?, ?, ?, ?, ?)")
          .run(req.user.id, event.id, tickets, totalPrice, bookedAt.toISOString());
        return { id: Number(result.lastInsertRowid), eventId: event.id, tickets, totalPrice, bookedAt: bookedAt.toISOString(), status: "confirmed" };
      });
      return res.status(201).json(booking);
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/bookings/me", authenticate, (req, res) => {
    const rows = db.prepare(`
      SELECT b.*, e.name AS event_name, e.venue, e.starts_at
      FROM bookings b JOIN events e ON e.id = b.event_id
      WHERE b.user_id = ? ORDER BY b.booked_at DESC
    `).all(req.user.id);
    res.json(rows.map(bookingDto));
  });

  app.post("/api/bookings/:id/cancel", authenticate, (req, res, next) => {
    try {
      const booking = transaction(db, () => {
        const row = db.prepare(`
          SELECT b.*, e.starts_at FROM bookings b
          JOIN events e ON e.id = b.event_id WHERE b.id = ?
        `).get(Number(req.params.id));
        if (!row) throw new HttpError(404, "Booking not found.");
        if (row.user_id !== req.user.id) throw new HttpError(403, "You can only cancel your own bookings.");
        if (row.status !== "confirmed") throw new HttpError(409, "This booking has already been cancelled.");
        if (Date.parse(row.starts_at) <= clock().getTime()) throw new HttpError(400, "A booking cannot be cancelled after the event starts.");
        db.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?").run(row.id);
        db.prepare("UPDATE events SET seats_available = seats_available + ? WHERE id = ?").run(row.tickets, row.event_id);
        return { ...row, status: "cancelled" };
      });
      return res.json({ id: booking.id, status: booking.status });
    } catch (error) {
      next(error);
    }
  });

  app.use("/api", (_req, _res, next) => next(new HttpError(404, "API endpoint not found.")));
  app.use((error, _req, res, _next) => {
    const status = error instanceof HttpError ? error.status : error.type === "entity.parse.failed" ? 400 : 500;
    if (status === 500) console.error(error);
    res.status(status).json({ error: status === 500 ? "An unexpected server error occurred." : error.message });
  });
  return app;
}
