# VEX Security Suite

Local authorization regression suite for the VEX app at `http://localhost:3211`.

Status: **63/63 security checks pass**, **49/49 smoke checks pass**.

## Run

```bash
npm start          # server must be listening on port 3211
npm run test:security
npm run test:all   # smoke first, then security
```

The suite creates random accounts, rooms, polls, conversations, and games on each run, so use it against a development database. It does not reset or wipe the database.

## Checks

| Check | Expected |
| --- | --- |
| Non-member cannot vote in a public poll | 403 |
| Private room contents not readable by non-member | 403 or no private data |
| Non-member cannot post a room message | 403 |
| Non-member cannot close a poll | 403 |
| Member cannot vote on a closed poll | 409 |
| Duplicate vote replaces instead of inflating totals | 200, one vote |
| Invalid poll option is rejected | 400 |
| Non-member cannot vote in a private poll | 403 |
| Non-member cannot edit a conversation message | 403 |
| Non-member cannot delete a conversation message | 403 |
| Spectator cannot pick in an RPS game | 403 |
| Spectator cannot answer trivia | 403 |
| Non-host participant cannot end a game | 400 |
| Wrong private room password is rejected | 403 |

## Findings and fixes

Five authorization failures were found before the fixes:

1. **Public-poll vote** — an authenticated non-member received `200` and incremented poll totals.
2. **Private-room read** — `GET /api/rooms/:id` returned private messages, polls, and membership data to any authenticated user.
3. **Private-poll vote** — an authenticated non-member received `200` on a private poll.
4. **RPS spectator pick** — a non-participant received `200` and stored a pick.
5. **Trivia spectator answer** — a non-participant received `200` and stored an answer.

Fixed by:

- Adding a `room_members` membership check to the poll vote route in `server.js`.
- Requiring room membership before returning private-room data from `GET /api/rooms/:id`.
- Adding a participant gate at the top of `GameEngine.act` in `lib/games.js`, and mapping its `NOT_PLAYER` result to HTTP `403` in `server.js`.

Remaining pre-existing controls verified by the suite: non-members cannot post room messages or close polls, duplicate votes replace rather than add, invalid options return `400`, closed polls return `409`, message edits/deletes require ownership, non-host game ends are rejected, and wrong private-room passwords return `403`.

The separate smoke suite (`tmp/smoke.mjs`) covers chat, websockets, calls, rooms, polls, watch parties, games, moderation, and blocking; it passes 49/49 after the fixes.

## Rate limiting and connection cap

`server.js` adds two prototype-grade protections before public exposure:

- **API/upload rate limit:** 300 requests per IP per 60 seconds on `/api` and `/uploads`; exceeded requests get `429` with `Retry-After` and code `RATE_LIMITED`.
- **WebSocket cap:** 500 connections per IP per 60 seconds; excess sockets close with code `1013`.

Both use in-memory maps, so they reset on restart and are not shared across instances. On a single-instance free deploy that is sufficient; for multi-instance use, move the counters to Redis or the platform's rate limit.

## Known limitations of this prototype

- **No moderation.** Room messages and chat are not filtered; reports and moderation queues are not implemented.
- **Demo credentials.** The seeded demo accounts use documented passwords (`maya` in this demo); do not expose this deployment with public demo logins without replacing them.
- **Ephemeral storage.** On Render free, `/tmp` is cleared on restart/redeploy, so uploads and the SQLite database do not survive. Use a persistent volume or object storage before treating this as production.