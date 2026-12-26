# Krikbuzz Live

A real-time cricket match centre. The repository is being built in the phases described in the project brief.

## Project Links

- **Live Application:** https://client-pi-azure-92.vercel.app/match/demo
- **Backend API:** https://krikbuzz-live-api-yedm.onrender.com
- **Health Check:** https://krikbuzz-live-api-yedm.onrender.com/api/health
- **GitHub Repository:** https://github.com/HariPriya816141/krikbuzz-live

## Quick Demo

1. Open the live application.
2. Create an account or log in.
3. Open the demo match to view the live scoreboard and ball-by-ball feed.
4. Explore predictions, leaderboard, fan chat and Ask Match.
5. The match simulator generates deliveries automatically, and the live feed updates through WebSockets.

## Current implementation

Phases 1–7 provide the Express API, MongoDB persistence, JWT authentication, persistent demo match and simulator, WebSocket replay, predictions and leaderboard, moderated fan chat, AI commentary, and grounded Ask the Match answers. Phase 8 adds the React/Vite frontend and connects it to those APIs and WebSocket events.

## Requirements

- Node.js 20.19 or later, or 22.12 or later (Vite 8 requirement)
- MongoDB (local or Atlas)

## Run locally

1. Copy `server/.env.example` to `server/.env` and set `MONGODB_URI` and a long random `JWT_SECRET`.
2. Install dependencies from the repository root with `npm install`.
3. Start the API with `npm run dev`.
4. In a second terminal, start the frontend with `npm run client:dev`.
5. Open `http://localhost:5173` and check `GET http://localhost:4000/api/health` and `GET http://localhost:4000/api/ready`.

Vite binds to `0.0.0.0:5173` and proxies `/api` and `/ws` to the API on port 4000. Port 5173 is strict: if another process owns it, Vite exits with an address-in-use error instead of silently changing the URL. The API uses `PORT` (default 4000) and likewise reports an address-in-use error if occupied. Stop the process using the port or set `PORT` and update the Vite proxy target in `client/vite.config.js` together.

The frontend uses same-origin `/api` and `/ws` by default, so the Vite proxy keeps HTTP and WebSocket traffic aligned. For a separately hosted backend, set `VITE_API_URL` in `client/.env` to its absolute `/api` URL; the WebSocket URL is derived from that host. Set `VITE_WS_URL` only when WebSockets use a different host. `CLIENT_URL` in `server/.env` accepts comma-separated frontend origins for direct cross-origin API access. With `CLIENT_URL` unset, the API allows only the local Vite origins `http://localhost:5173` and `http://127.0.0.1:5173` (plus requests without an `Origin`, such as server-to-server calls). Vite reads `client/.env` at startup, so restart it after changing frontend environment values.

### Deploy to Render and Vercel

Deploy the backend as a Render **Web Service** from the repository root. Use `npm ci` as the build command and `npm start` as the start command. Use Node.js 22.12 or later. Render supplies `PORT`; the server binds to `0.0.0.0`. Configure `/api/ready` as the HTTP health check so a running process without MongoDB is not marked ready. Allow the Render service's outbound connection in MongoDB Atlas Network Access. Keep one backend instance: the simulator uses a MongoDB lease to prevent two instances from writing the demo match. A continuously running service is recommended because the match simulator is intended to keep running.

Set these Render environment variables:

- `MONGODB_URI` — required Atlas connection string.
- `JWT_SECRET` — required long, random signing secret.
- `CLIENT_URL` — production Vercel origin, for example `https://your-app.vercel.app`. Add additional approved origins as comma-separated exact origins.
- `AI_ENABLED` — optional; defaults to `false`. When false, the backend sends no Gemini requests. Set to `true` to enable optional Gemini commentary enhancement and chat moderation.
- `GEMINI_API_KEY` — only needed when `AI_ENABLED=true`. Gemini provider behavior is not verified.
- `GEMINI_MODEL` — optional model name; the example is `gemini-3.5-flash-lite`.
- `CHAT_BLOCKED_TERMS` — optional comma-separated words or phrases checked locally before chat is stored. This basic list is not comprehensive AI moderation.
- `MATCH_MAX_OVERS` — optional simulator innings limit; defaults to 20 overs. An innings also ends at 10 wickets.
- `MONGODB_DNS_SERVERS` — optional comma-separated resolver addresses if the host needs an explicit resolver.

Create a Vercel project from the repository root and use the root `package-lock.json`. The checked-in `vercel.json` builds with `npm run build`, publishes `client/dist`, and rewrites `/match/...`, `/login`, and `/signup` to the SPA entry point. Set `VITE_API_URL` to the Render URL ending in `/api`, such as `https://your-api.onrender.com/api`. The frontend derives a secure `wss:` URL ending in `/ws`; set `VITE_WS_URL` only if WebSockets use a separate host. These `VITE_` values are public build-time configuration and must not contain credentials. Add the Vercel production origin to Render's `CLIENT_URL` and redeploy the backend after changing it.

Render supports WebSocket upgrades on the same public port as HTTP. Connections can end during deployment or instance restarts; the frontend reconnects and replays missed balls. Keep the backend at one instance while the demo simulator is active.

### MongoDB Atlas setup

1. Create an Atlas project and database deployment, then create a database user with read/write access to the application database.
2. In Network Access, allow the development machine's current public IP. Avoid opening access to every IP unless you deliberately accept that exposure.
3. Copy the driver's connection string and replace the username, password, and database name. If the password contains URI-reserved characters, percent-encode them.
4. Put the URI in `MONGODB_URI` in `server/.env`. Keep `server/.env` out of source control and never paste credentials into source files.
5. Restart the API and check `/api/health` for process liveness and `/api/ready` for database readiness. No in-memory database is substituted.

For local MongoDB, `server/.env.example` shows the corresponding local URI. The server does not need Atlas credentials to build or run its health endpoint.

In local development, the API can start without a database so liveness remains observable; readiness and database-backed endpoints return `503`. In production, a missing MongoDB URI or failed initial connection prevents the server from starting. Public signup always assigns the `fan` role; this project does not currently provide admin account seeding or admin management routes.

## Current API

- `GET /api/health` — returns `{ "status": "ok" }`.
- `GET /api/ready` — returns `200` only when MongoDB is connected, otherwise `503`.
- `POST /api/auth/signup` — accepts `{ "email", "password", "name" }` and returns a token and public user fields.
- `POST /api/auth/login` — accepts `{ "email", "password" }` and returns a token and public user fields.
- `GET /api/matches/:id/balls?since=0` — returns persisted deliveries after the supplied sequence in ascending order.
- `POST /api/matches/:id/predictions` — fan-only; accepts `{ "innings", "over", "bucket" }` before the over starts.
- `GET /api/matches/:id/leaderboard` — returns ranked prediction totals without sensitive user fields.
- `POST /api/matches/:id/chat` — fan-only; accepts `{ "text": "..." }`, moderates, stores, and broadcasts approved messages.
- `POST /api/matches/:id/ask` — accepts `{ "question": "..." }` and returns an answer from verified match data.

Connect to `/ws?matchId=demo&since=0` for live deliveries. On reconnect, send the highest sequence the client successfully processed. The hub subscribes first, loads the stored replay, buffers new live events during that query, then sends the merged sequence without duplicates. Clients with excessive outbound buffering are closed and can reconnect from their last processed sequence.

Predictions become locked when the first stored delivery for their innings and over exists. The simulator checks the stored over after each ball; six legal deliveries complete it, while wides and no-balls remain part of the same over and their extras count toward runs. Scoring changes a prediction from pending or locked to scored with a conditional update, so repeated processing cannot award points twice. Startup reconciliation catches up completed overs after a restart.

Chat messages are limited to 500 characters and five messages per fan in a rolling ten-second window. Local moderation checks the optional `CHAT_BLOCKED_TERMS` list and rejects a match with `422`. With `AI_ENABLED=false` (the default), no Gemini requests are sent and messages that pass the local list are allowed. With AI enabled, Gemini can add a moderation decision; provider failures and rate limits fall back to the local list. This basic blocked-term check is not comprehensive moderation. Decisions are cached briefly by a hash of normalized text, and identical simultaneous checks share one request. The in-memory rate limiter suits one backend instance; multiple instances will need shared storage such as Redis.

Every persisted delivery immediately receives a short rule-based commentary line, which is stored and sent as a `commentary_update` WebSocket event. The lines cover dots, runs, boundaries, wickets, wides, and no-balls. When `AI_ENABLED=true`, Gemini can enhance selected commentary in the background; a timeout, provider failure, or rate limit leaves the stored local line in place. Startup recovery adds local commentary to every stored delivery that is missing it.

Ask the Match answers score, wickets, run rate, overs, fours, sixes, wides, no-balls, extras, over totals, the last over, and recent-delivery questions from stored MongoDB balls. Answers do not depend on Gemini. Player-level questions state that player information is unavailable because the Ball model does not store batter identities.

The demo match has the stable ID `demo`. Once MongoDB connects, the server creates it only if missing, reconstructs the scoreboard from stored deliveries, and starts a guarded simulator that produces a delivery every three seconds. Sequence numbers follow the last successfully stored ball, and each ball has a unique `(matchId, seq)` index. Legal balls alone advance overs; wides and no-balls add extras without advancing the legal-ball count. The innings stops at 10 wickets or `MATCH_MAX_OVERS` legal overs and remains stopped after restart when persisted balls show it is complete.

The frontend provides match discovery, login and signup, the live match centre, predictions, leaderboard, fan chat, and Ask the Match. Its match and scoreboard values come from the backend; the WebSocket connection streams deliveries, commentary, leaderboard updates, and chat messages. The JWT is stored in `localStorage` so login persists across reloads. JavaScript running on the same site can read that token, so an XSS vulnerability could expose it; use HTTPS in production, keep dependencies and input rendering safe, and consider an HttpOnly cookie design if the backend contract is changed later.

Authenticated routes can use `requireAuth(jwtSecret)`; privileged routes can add `requireRole('admin')`. Password hashes are excluded from normal user queries and never included in API responses.

## Tests

Run `npm test` from the root for the backend suite and `npm run build` for the frontend production build. The automated backend suite uses the Node.js built-in test runner and covers validation, predictions, chat, moderation, commentary, Ask the Match, rate limiting, WebSocket behavior, readiness, shutdown, and simulator leases. Database and Gemini tests use model/provider doubles; passing them does not verify live Gemini or Atlas connectivity. Frontend browser flows require MongoDB for live match data and are not covered by the backend test suite.
