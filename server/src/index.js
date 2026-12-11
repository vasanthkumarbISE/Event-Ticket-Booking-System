import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import express from "express";
import { createApp } from "./app.js";

if (process.env.NODE_ENV === "production" && !process.env.JWT_SECRET) {
  throw new Error("JWT_SECRET must be set in production.");
}

mkdirSync("data", { recursive: true });
const db = new DatabaseSync(process.env.DATABASE_PATH || "data/events.sqlite");
const app = createApp({ db });
const frontend = resolve("dist");
if (existsSync(frontend)) {
  app.use(express.static(frontend));
  app.get("/{*path}", (_req, res) => res.sendFile(resolve(frontend, "index.html")));
}
const port = Number(process.env.PORT || 3000);
const server = app.listen(port, () => console.log(`Ticket API listening on http://localhost:${port}`));

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
