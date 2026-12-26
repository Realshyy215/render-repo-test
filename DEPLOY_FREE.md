# Free public demo deployment

VEX can be exposed with a stable free URL on one of these paths. All three are
demo-grade: no uptime SLA, no paid hosting, and no guarantee of production
security or media quality.

## Option A — Render free (recommended for a permanent-looking demo URL)

- Gives a permanent `https://<service>.onrender.com` URL.
- No card required. The free service sleeps after inactivity and cold-starts.
- The filesystem is ephemeral. Use `/tmp` for SQLite/uploads and reseed demo
  accounts on each cold start; user-created data is not guaranteed across
  restarts.
- Deploy with the Render CLI after `render login`:
  1. `gh auth login` (or sign in to GitHub in the browser), then create a
     private repo from this folder and push:
     `gh repo create vex-demo --private --source=. --push`
  2. `render services create --repo <repo-url> --name vex-demo --type web_service --runtime node --plan free --region ohio --build-command "npm ci --omit=dev" --start-command "node server.js" --env-var NODE_VERSION=24.x --env-var DB_PATH=/tmp/vex.sqlite --env-var UPLOAD_DIR=/tmp/uploads --env-var SEED_DEMO=1 --confirm`
  3. Open the URL Render prints. The first deploy builds and cold-starts.
- Deploy: create a free Render account, connect a GitHub/GitLab repo containing
  this folder, or use the Render CLI with a service created from this repo.
  `render.yaml` is included for a Blueprint deploy.

## Option B — Fly.io free plan

- Gives a permanent `https://<app>.fly.dev` URL and a persistent Fly Volume for
  SQLite/uploads.
- The Free plan includes $5 of usage/month after adding a card; a small app
  should stay inside that. The one-time $1 no-card credit lasts about 7 days.
  This option needs a Fly account and a card for ongoing free-tier usage.
- Deploy: `fly launch` from this folder, or use the included `fly.toml`.

## Option C — named Cloudflare Tunnel (stable hostname, app stays local)

- Needs a domain on Cloudflare and a Cloudflare account; the tunnel is free.
- The URL is stable while the Cloudflare account/domain exist, but the app must
  stay running on the machine running `cloudflared`. If that machine sleeps or
  the tunnel stops, the URL stops serving.
- Use this only when keeping the app on your own machine is acceptable.

## Important limits

- Free hosting is not a production service. Expect sleeps, restarts, cold starts,
  and no guaranteed uptime.
- Free tiers often lose local data on restart. For a demo, reseed is fine; for
  real users, use a persistent database/volume or a hosted database.
- WebRTC video may need a TURN server on restrictive networks; signaling has
  been tested, but end-to-end media has not been proven.
- Do not expose this prototype to strangers without moderation, rate limiting,
  and security hardening. The demo accounts are public demo credentials.

See `SECURITY.md` for the app's current security notes.