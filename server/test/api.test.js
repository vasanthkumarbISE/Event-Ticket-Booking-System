import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import request from "supertest";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "../src/app.js";

const SECRET = "test-secret-with-enough-length";
let db;
let app;
let memberToken;
let adminToken;
let eventId;

async function register(email, role = "member") {
  const response = await request(app)
    .post("/api/auth/register")
    .send({ name: email.split("@")[0], email, password: "password123" });
  assert.equal(response.status, 201);
  if (role === "admin") {
    db.prepare("UPDATE users SET role = 'admin' WHERE email = ?").run(email);
    const login = await request(app)
      .post("/api/auth/login")
      .send({ email, password: "password123" });
    return login.body.token;
  }
  return response.body.token;
}

beforeEach(async () => {
  db = new DatabaseSync(":memory:");
  app = createApp({ db, jwtSecret: SECRET });
  memberToken = await register("member@example.com");
  adminToken = await register("admin@example.com", "admin");
  const response = await request(app)
    .post("/api/events")
    .set("Authorization", `Bearer ${adminToken}`)
    .send({
      code: "NIGHT-001",
      name: "Midnight Lights",
      venue: "The Hall",
      category: "concert",
      startsAt: "2099-06-20T19:00:00.000Z",
      ticketPrice: 42.5,
      seatsAvailable: 4
    });
  assert.equal(response.status, 201);
  eventId = response.body.id;
});

afterEach(() => db.close());

test("registers users, rejects duplicate emails, and prevents self-assigned admin roles", async () => {
  const selfAssigned = await request(app)
    .post("/api/auth/register")
    .send({ name: "New Member", email: "new@example.com", password: "password123", role: "admin" });
  assert.equal(selfAssigned.status, 201);
  assert.equal(selfAssigned.body.user.role, "member");

  const duplicate = await request(app)
    .post("/api/auth/register")
    .send({ name: "Another", email: "member@example.com", password: "password123", role: "admin" });
  assert.equal(duplicate.status, 409);

  const events = await request(app).get("/api/events");
  assert.equal(events.status, 401);

  const badLogin = await request(app).post("/api/auth/login").send({ email: "member@example.com", password: "incorrect" });
  assert.equal(badLogin.status, 401);
});

test("requires admin role to create events and rejects duplicate event codes", async () => {
  const denied = await request(app)
    .post("/api/events")
    .set("Authorization", `Bearer ${memberToken}`)
    .send({ code: "OTHER", name: "Private", venue: "Hall", category: "concert", startsAt: "2099-07-01T10:00:00Z", ticketPrice: 10, seatsAvailable: 10 });
  assert.equal(denied.status, 403);

  const duplicate = await request(app)
    .post("/api/events")
    .set("Authorization", `Bearer ${adminToken}`)
    .send({ code: "night-001", name: "Duplicate", venue: "Hall", category: "concert", startsAt: "2099-07-01T10:00:00Z", ticketPrice: 10, seatsAvailable: 10 });
  assert.equal(duplicate.status, 409);
  assert.match(duplicate.body.error, /code/i);
});

test("searches events by venue, category, dates, and price", async () => {
  const result = await request(app)
    .get("/api/events/search?venue=hall&category=concert&minPrice=40&maxPrice=45")
    .set("Authorization", `Bearer ${memberToken}`);
  assert.equal(result.status, 200);
  assert.equal(result.body.length, 1);
  assert.equal(result.body[0].id, eventId);
});

test("treats the selected end date as inclusive for event searches", async () => {
  db.prepare("INSERT INTO events (code, name, venue, category, starts_at, ticket_price, seats_available) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run("LATE-001", "Late Show", "The Hall", "concert", "2099-06-20T23:30:00.000Z", 20, 2);
  const result = await request(app)
    .get("/api/events/search?from=2099-06-20&to=2099-06-20")
    .set("Authorization", `Bearer ${memberToken}`);
  assert.equal(result.status, 200);
  assert.equal(result.body.length, 2);
});

test("books tickets atomically and leaves inventory unchanged for invalid quantities", async () => {
  for (const tickets of [0, -1, 1.5]) {
    const rejected = await request(app)
      .post(`/api/events/${eventId}/book`)
      .set("Authorization", `Bearer ${memberToken}`)
      .send({ tickets });
    assert.equal(rejected.status, 400);
  }
  const soldOut = await request(app)
    .post(`/api/events/${eventId}/book`)
    .set("Authorization", `Bearer ${memberToken}`)
    .send({ tickets: 5 });
  assert.equal(soldOut.status, 409);
  assert.equal(db.prepare("SELECT seats_available FROM events WHERE id = ?").get(eventId).seats_available, 4);

  const booked = await request(app)
    .post(`/api/events/${eventId}/book`)
    .set("Authorization", `Bearer ${memberToken}`)
    .send({ tickets: 2 });
  assert.equal(booked.status, 201);
  assert.equal(booked.body.totalPrice, 85);
  assert.equal(db.prepare("SELECT seats_available FROM events WHERE id = ?").get(eventId).seats_available, 2);
});

test("rejects bookings for events that have started", async () => {
  const past = db.prepare("INSERT INTO events (code, name, venue, category, starts_at, ticket_price, seats_available) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run("PAST-01", "Past Show", "The Hall", "concert", "2000-01-01T00:00:00.000Z", 20, 2);
  const result = await request(app)
    .post(`/api/events/${past.lastInsertRowid}/book`)
    .set("Authorization", `Bearer ${memberToken}`)
    .send({ tickets: 1 });
  assert.equal(result.status, 400);
  assert.match(result.body.error, /started|past/i);
});

test("lists the caller's bookings and only allows their cancellation once before the event", async () => {
  const booking = await request(app)
    .post(`/api/events/${eventId}/book`)
    .set("Authorization", `Bearer ${memberToken}`)
    .send({ tickets: 2 });
  const other = await register("other@example.com");
  const forbidden = await request(app)
    .post(`/api/bookings/${booking.body.id}/cancel`)
    .set("Authorization", `Bearer ${other}`)
    .send();
  assert.equal(forbidden.status, 403);

  const listed = await request(app)
    .get("/api/bookings/me")
    .set("Authorization", `Bearer ${memberToken}`);
  assert.equal(listed.status, 200);
  assert.equal(listed.body[0].tickets, 2);

  const cancelled = await request(app)
    .post(`/api/bookings/${booking.body.id}/cancel`)
    .set("Authorization", `Bearer ${memberToken}`);
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.status, "cancelled");
  assert.equal(db.prepare("SELECT seats_available FROM events WHERE id = ?").get(eventId).seats_available, 4);

  const again = await request(app)
    .post(`/api/bookings/${booking.body.id}/cancel`)
    .set("Authorization", `Bearer ${memberToken}`);
  assert.equal(again.status, 409);
});

test("adds seats and rejects cancellation after the event starts", async () => {
  const changed = await request(app)
    .post(`/api/events/${eventId}/add-seats`)
    .set("Authorization", `Bearer ${adminToken}`)
    .send({ seats: 3 });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.seatsAvailable, 7);

  const booked = await request(app)
    .post(`/api/events/${eventId}/book`)
    .set("Authorization", `Bearer ${memberToken}`)
    .send({ tickets: 1 });
  db.prepare("UPDATE events SET starts_at = ? WHERE id = ?").run("2000-01-01T00:00:00.000Z", eventId);
  const cancelled = await request(app)
    .post(`/api/bookings/${booked.body.id}/cancel`)
    .set("Authorization", `Bearer ${memberToken}`);
  assert.equal(cancelled.status, 400);
});

test("updates and deletes events with admin authorization", async () => {
  const updated = await request(app)
    .put(`/api/events/${eventId}`)
    .set("Authorization", `Bearer ${adminToken}`)
    .send({ venue: "Grand Hall" });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.venue, "Grand Hall");

  const deleted = await request(app)
    .delete(`/api/events/${eventId}`)
    .set("Authorization", `Bearer ${adminToken}`);
  assert.equal(deleted.status, 204);
});

test("rejects a duplicate code when updating and protects events with existing bookings", async () => {
  const second = await request(app)
    .post("/api/events")
    .set("Authorization", `Bearer ${adminToken}`)
    .send({ code: "NIGHT-002", name: "Another Night", venue: "The Hall", category: "concert", startsAt: "2099-07-01T10:00:00Z", ticketPrice: 10, seatsAvailable: 10 });
  const duplicate = await request(app)
    .put(`/api/events/${second.body.id}`)
    .set("Authorization", `Bearer ${adminToken}`)
    .send({ code: "night-001" });
  assert.equal(duplicate.status, 409);

  await request(app)
    .post(`/api/events/${eventId}/book`)
    .set("Authorization", `Bearer ${memberToken}`)
    .send({ tickets: 1 });
  const protectedDelete = await request(app)
    .delete(`/api/events/${eventId}`)
    .set("Authorization", `Bearer ${adminToken}`);
  assert.equal(protectedDelete.status, 409);
});
