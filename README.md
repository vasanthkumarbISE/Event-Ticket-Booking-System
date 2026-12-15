# Sangama — Event Ticket Booking

[![CI](https://github.com/vasanthkumarbISE/Event-Ticket-Booking-System/actions/workflows/ci.yml/badge.svg)](https://github.com/vasanthkumarbISE/Event-Ticket-Booking-System/actions/workflows/ci.yml)

## Live demo

[Open the live demo](https://sangama-event-booking-production.up.railway.app)

Sangama is a full-stack event ticket booking application. Members can discover upcoming events, search by event details and price/date range, reserve tickets, and manage cancellations. Administrators can create and edit events, manage inventory, and remove events that do not have bookings.

## Stack

- **API:** Node.js, Express 5, JSON Web Tokens
- **Database:** SQLite via Node's built-in `node:sqlite` API. The application stores data in `data/events.sqlite`; it is not an in-memory production database.
- **Authentication:** bcrypt password hashing and 12-hour signed access tokens
- **SPA:** React 19, Vite, Tailwind CSS 3
- **Tests:** Node's test runner and Supertest

Use Node.js 22.5 or newer (the project was tested with Node 24.14.1) and npm.

## Run locally

1. Install dependencies:

   ```sh
   npm install
   ```

2. Set up an administrator account. Run this from the project root. PowerShell example:

   ```powershell
   $env:ADMIN_EMAIL = "admin@example.com"
   $env:ADMIN_PASSWORD = "choose-a-strong-password"
   $env:JWT_SECRET = "use-a-long-random-secret"
   npm run seed
   ```

   The seed command creates or updates the administrator and adds four upcoming Indian classical performances at Indian venues, priced in INR. It refuses to run without the admin email and password. Repeat it with the same database to restore the admin password; sample event codes are inserted only once.

3. Start the API and frontend together:

   ```sh
   npm run dev
   ```

   Open [http://localhost:5173](http://localhost:5173). The frontend proxies `/api` requests to the API on port 3000. Create a member account in the UI, or sign in with the administrator account you seeded.

The database defaults to `data/events.sqlite`. Configure `DATABASE_PATH` to use another file and `PORT` to change the API port. Set a unique, long `JWT_SECRET` before running outside local development; never commit production secrets. An `.env.example` is provided as a reference (environment variables are read by Node, not automatically loaded from that file).

### Production build

```sh
npm run build
npm start
```

The Express server serves the built SPA from `dist/` when the directory exists, as well as the API. Configure `JWT_SECRET`, `DATABASE_PATH`, and `PORT` in the deployment environment. Run `npm run seed` once against the chosen production database to provision the administrator.

### Free Render demo deployment

The repository includes a Render Blueprint in `render.yaml`. In the Render Dashboard, choose **New → Blueprint**, enter `https://github.com/vasanthkumarbISE/Event-Ticket-Booking-System`, and select the `main` branch with the root `render.yaml` file. Using the public repository URL avoids granting Render GitHub account access, but automatic deploys are not available with this connection method. Render generates `JWT_SECRET`; enter `ADMIN_EMAIL` and `ADMIN_PASSWORD` directly in Render when prompted. The service seeds the administrator and sample events on startup.

This uses Render's Free web service with the existing SQLite database on its temporary filesystem. Free services sleep after inactivity, and their local files can be lost when they sleep or redeploy. Sangama will reseed the sample events and administrator at startup, but registered users and bookings can be lost. The first request after sleeping may take about a minute. This setup is for a demo, not durable production use. See [Render's free-instance limitations](https://render.com/docs/free).

## API

All event and booking endpoints require `Authorization: Bearer <token>`. Admin-only endpoints additionally check the user's role on the server. Registering with a `role` field never grants administrator access.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/auth/register` | Public | Create a member account |
| `POST` | `/api/auth/login` | Public | Sign in and receive a JWT |
| `GET` | `/api/health` | Public | Health check |
| `GET` | `/api/events` | Member | List upcoming events |
| `GET` | `/api/events/search` | Member | Filter by `name`, `venue`, `category`, `from`, `to`, `minPrice`, `maxPrice` |
| `POST` | `/api/events` | Admin | Create an event |
| `PUT` | `/api/events/:id` | Admin | Update event fields |
| `DELETE` | `/api/events/:id` | Admin | Delete an event without bookings |
| `POST` | `/api/events/:id/book` | Member | Book `{ "tickets": 2 }` |
| `POST` | `/api/events/:id/add-seats` | Admin | Add `{ "seats": 50 }` |
| `GET` | `/api/bookings/me` | Member | List the signed-in member's bookings |
| `POST` | `/api/bookings/:id/cancel` | Booking owner | Cancel before the event starts |

Errors return JSON in the form `{ "error": "..." }`. Event codes are unique case-insensitively. Ticket quantities and seat additions must be whole numbers; booking and cancellation update inventory inside a SQLite transaction. Bookings retain the total calculated from the ticket price at booking time and use `confirmed` or `cancelled` status.

## Tests

Run the API integration suite:

```sh
npm test
```

The suite covers registration and login, authorization, duplicate event codes (including updates), event search, validation and inventory, bookings, ownership, cancellation, seat additions, and delete restrictions. Tests create isolated in-memory SQLite databases; the running application uses the persistent file database.

**Latest test report:** `npm test` — 10 tests passed, 0 failed. Node 24 currently prints its `node:sqlite` experimental warning.

## Screenshots

Sign-in and event-discovery screenshots captured from the running application. Event cards use the supplied local artwork; dates appear in the event details rather than on the posters.

![Sangama sign-in screen](./screenshots/sign-in-page.png)

![Sangama event discovery and admin controls](./screenshots/event-discovery.png)

## My AI Usage

### AI Tools Used

- **GitHub Copilot (Copilot SDK in VS Code):** Used as a coding assistant during implementation and refinement of this project.

### How I Used AI

- **Architecture and backend:** Used Copilot to help shape the Express REST API and persistent SQLite data model, and to work through authentication, authorization, and booking rules.
- **TDD and API tests:** Used it to draft and refine integration tests with Node's test runner and Supertest for registration, access control, unique event codes, event search, booking inventory, price snapshots, booking ownership, and cancellation. The tests helped identify behavior to correct before considering the API complete.
- **Frontend:** Used it to build and refine the React, Vite, and Tailwind SPA, including authentication, event discovery and filters, booking management, and admin controls.
- **Debugging and visual refinement:** Used it to investigate implementation issues and iterate on the Sangama branding, responsive styling, and the supplied Indian classical musicians banner. I verified the UI at desktop and mobile sizes.
- **Documentation:** Used it to help organize the local setup, API, and test instructions in this README.

### Reflection on Workflow Impact

Copilot accelerated repetitive implementation and test scaffolding and helped me reason through edge cases such as duplicate event codes, rejected bookings leaving seat inventory unchanged, booking ownership, and returning seats after cancellation. AI suggestions still needed review: I checked them against the requirements, refined validation and transaction behavior, and verified the result by running `npm test` (10 passing tests) and `npm run build`. I treated generated code as a starting point, not proof that the behavior was correct.

## Conversation history for submission

The chat-history integration available in this coding environment exposes only a bounded, truncated conversation view, not a complete native export. I have not created a partial or rewritten transcript and presented it as complete. Before submitting the assessment, export this full Copilot conversation using the host application's native export feature and place the unmodified export in `prompts/`. If the host cannot export it, include the complete conversation there as required by the assessment.
