# Mull PaddleSafe — Kayak Safety, Live GPS & Overdue Alert System

A full-stack replacement for the discontinued **RYA SafeTrx** platform, tailored for Ross of Mull & coastal kayaking (**Bendoran**, **Uisken**, **Fionnphort** defaults) and engineered for **Cloudflare Workers + Durable Objects + D1** with **PWA + Capacitor iOS & Android** background GPS support.

---

## Key Safety Architecture & Failsafes

1. **Server-Side Dead-Man's Switch (`TripMonitorDO` + Cron Sweeper)**
   - Overdue timers execute on Cloudflare's edge via **Durable Object Alarms** (`worker/trip-monitor-do.ts`), backed up by an independent **5-minute Cloudflare Cron Sweeper** (`worker/index.ts`) and cached trip snapshots inside Durable Object transactional storage.
   - Even if your phone runs out of battery, sinks, or loses reception behind Erraid, the `+30 min` overdue alert still reaches your shore contact on time.

2. **Anti-False-Positive Escalation (Won't Annoy Your Safety Contact)**
   - **Quiet Routine Mode**: Launch & on-time return send calm updates (Email / Ntfy / Telegram, plus optional 1-tap WhatsApp share) — routine SMS is off by default so your contact doesn't get SMS fatigue.
   - **3 Pre-Alert Warnings to You First**: At `ETA - 15m`, `ETA`, and `ETA + 15m`, the app triggers native/local phone notifications (which work **completely offline** on remote Mull beaches!) plus a `+15m` self-warning link so you can tap **I'm Back Safely** or **Extend +30m** before your contact is ever disturbed.
   - **Smart Ashore Geofence Context**: Once you paddle >300m away and later return within 250m of your landing beach/slipway, the app prompts you to end your trip — and if `ETA + 30m` still triggers, the overdue message explicitly tells your safety contact if your last GPS fix is stationary at the car park/slipway so they call you before dialing 999.
   - **Automatic All-Clear**: If an overdue alert *has* fired and you check in late, an immediate **ALL CLEAR — STAND DOWN** is sent across **all** channels (including SMS).
   - **+45m Backup Contact Escalation**: If your primary safety contact hasn't tapped **Acknowledge Alert** on the Live Watch Portal within 15 minutes of the overdue alert (`ETA + 45m`), a backup contact is automatically alerted.

3. **RYA SafeTrx Feature Parity**
   - **Sail/Float Plan Mode** & **Track-Only Mode**
   - **Ross of Mull Presets**: Bendoran, Uisken, Fionnphort + quick destination chips (Iona, Erraid & Tinker's Hole, Loch na Lathaich, Ardalanish, Kintra, Staffa) + custom spots
   - **Vessel & Gear Profile**: Hull/deck/paddle colours, PFD/cag colours, VHF/PLB details, People on Board (POB), and parked vehicle description
   - **HM Coastguard (999) Briefing Card**: Formats coordinates in **Degrees & Decimal Minutes (`56° 19.494' N, 006° 22.194' W`)** alongside an OpenSeaMap nautical chart overlay
   - **Offline GPS Queue**: Buffers GPS + battery breadcrumbs locally during Mull signal dead-zones and flushes automatically when reception returns

---

## Quick Start (Local Development)

```bash
# 1. Apply D1 SQLite schema locally
npm run db:migrate:local

# 2. Build frontend & run full-stack Cloudflare Worker + Durable Objects locally on http://localhost:8787
npm run preview
```

Run automated tests:
```bash
npm test
```

---

## Deploying to Cloudflare (Free Tier)

1. Create your D1 database:
   ```bash
   npx wrangler d1 create kayakreport-db
   ```
   Copy the returned `database_id` into `wrangler.jsonc`.

2. Apply remote database migrations:
   ```bash
   npm run db:migrate:remote
   ```

3. Configure alert channel secrets (Ntfy push works immediately with zero secrets!):
   ```bash
   npx wrangler secret put PUBLIC_BASE_URL      # e.g. https://kayakreport.<your-subdomain>.workers.dev
   npx wrangler secret put RESEND_API_KEY       # Optional: Email alerts via Resend
   npx wrangler secret put TWILIO_ACCOUNT_SID   # Optional: Urgent overdue SMS via Twilio
   npx wrangler secret put TWILIO_AUTH_TOKEN
   npx wrangler secret put TWILIO_FROM_NUMBER
   npx wrangler secret put CLUB_INVITE_CODE     # Optional: Restrict sign-ups to family/club
   ```

4. Deploy:
   ```bash
   npm run deploy
   ```

---

## Building Native iOS & Android Apps (Screen-Locked Drybag Background GPS)

Web browsers on iOS pause GPS when the screen is locked. Using the included **Capacitor** setup (`@capacitor-community/background-geolocation` + `@capacitor/local-notifications`), you can compile native iOS and Android apps from the same codebase:

```bash
# 1. Point the mobile build at your deployed Cloudflare Worker URL
VITE_API_BASE=https://kayakreport.<your-subdomain>.workers.dev npm run build

# 2. Add native platforms (first time only)
npx cap add ios
npx cap add android
npx cap sync
```

### Required Native Permissions
- **iOS (`ios/App/App/Info.plist`)**: Add `UIBackgroundModes` with `<string>location</string>`, plus `NSLocationWhenInUseUsageDescription` and `NSLocationAlwaysAndWhenInUseUsageDescription` (*"Used to log live kayak safety coordinates while your phone is sealed in a drybag"*).
- **Android (`android/app/src/main/AndroidManifest.xml`)**: Ensure `ACCESS_FINE_LOCATION`, `ACCESS_BACKGROUND_LOCATION`, and `FOREGROUND_SERVICE_LOCATION` permissions are present.
