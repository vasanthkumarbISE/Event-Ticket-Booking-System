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
  ["CARNATIC-NIGHT", "Carnatic Vocal Concert: Ragas at Dusk", "Music Academy, Chennai", "concert", 12, 750],
  ["RAAG-YAMAN", "Hindustani Classical: Raag Yaman", "NCPA, Mumbai", "concert", 20, 1200],
  ["SITAR-TABLA", "Sitar & Tabla Jugalbandi", "Ravindra Natya Mandir, Mumbai", "concert", 27, 900],
  ["BHARATANATYAM", "Bharatanatyam: Stories in Motion", "Kalakshetra, Chennai", "theatre", 35, 650]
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
