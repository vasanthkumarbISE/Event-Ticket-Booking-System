import bcrypt from "bcryptjs";
import { mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { initializeDatabase } from "./db.js";

if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD) {
  throw new Error("Set ADMIN_EMAIL and ADMIN_PASSWORD before running the seed command.");
}

mkdirSync("data", { recursive: true });
const db = new DatabaseSync(process.env.DATABASE_PATH || "data/events.sqlite");
initializeDatabase(db);
const passwordHash = await bcrypt.hash(process.env.ADMIN_PASSWORD, 12);
db.prepare(`
  INSERT INTO users (name, email, password_hash, role, created_at)
  VALUES (?, ?, ?, 'admin', ?)
  ON CONFLICT(email) DO UPDATE SET password_hash = excluded.password_hash, role = 'admin'
`).run(process.env.ADMIN_NAME || "Event Admin", process.env.ADMIN_EMAIL.trim().toLowerCase(), passwordHash, new Date().toISOString());
const sampleEvents = [
  ["AFTERGLOW-01", "Afterglow — Live at The Foundry", "The Foundry", "concert", 12, 49],
  ["IDEAS-2027", "Designing What's Next", "The Assembly", "conference", 20, 35],
  ["HOME-COURT", "The Home Stretch", "Riverside Arena", "sports", 27, 28],
  ["MIDNIGHT-STAGE", "A Midsummer Night's Dream", "The Lantern Theatre", "theatre", 35, 42]
];
const insertEvent = db.prepare(`
  INSERT OR IGNORE INTO events (code, name, venue, category, starts_at, ticket_price, seats_available)
  VALUES (?, ?, ?, ?, ?, ?, ?)
`);
for (const [code, name, venue, category, daysFromNow, ticketPrice] of sampleEvents) {
  const startsAt = new Date(Date.now() + daysFromNow * 24 * 60 * 60 * 1000);
  startsAt.setHours(19, 0, 0, 0);
  insertEvent.run(code, name, venue, category, startsAt.toISOString(), ticketPrice, 80);
}
console.log(`Administrator account ready for ${process.env.ADMIN_EMAIL}.`);
console.log("Sample upcoming events are ready.");
db.close();
