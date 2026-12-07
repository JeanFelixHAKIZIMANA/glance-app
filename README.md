# Glance

A daily visual-perception puzzle for iPhone, Android and the web. Three quick puzzle types a day, the same set for everyone, a score, a streak and a worldwide comparison.

Built with Expo (SDK 58, Expo Router) and Supabase.

## Run it

```bash
npm install
npx expo start          # press i / a / w for iOS, Android, web
```

`.env` points at the live Supabase project (`glance`, org Potential_Use, eu-central-1, ref `opnrzoklnvxapfqlnpjl`). It holds only public values. Remove them and the app runs fully offline with sample world stats.

## Layout

| Path | What |
|---|---|
| `src/engine/` | Pure game logic: seeded puzzles, daily pick, scoring, streaks, profile. Tested with Vitest. |
| `src/app/` | Screens (Expo Router): tabs for Today, Archive, Stats, Settings; `play` and `results`. |
| `src/ui/` | Board (puzzle renderer), charts, shared components, theme. |
| `src/lib/` | Local store (AsyncStorage), API client (retries, offline queue), navigation helpers. |
| `supabase/` | Database migration and the `submit-score` edge function. |

## Checks

```bash
npm run typecheck && npx expo lint && npm test
```

CI runs the same on every push, plus a web export and `deno check` on the edge function.

## Backend

Already live: migration applied, `submit-score` deployed (JWT check off; the function validates its own input), cron job running. To change it:

1. `supabase link --project-ref opnrzoklnvxapfqlnpjl`.
2. `supabase db push` applies `supabase/migrations` (scores, day_stats, RLS, a pg_cron job every 10 min).
3. `supabase secrets set IP_SALT=<random string>` and `supabase functions deploy submit-score`.
4. Put the project URL and anon key in `.env.local` (and in EAS environment variables for builds).

### Accounts

Every player gets a silent guest account on first launch (Supabase anonymous sign-in), so scores sync from day one. Settings and the results page (after a 3-day streak) offer "Continue with Google / Apple", which links that login to the guest account and keeps its history. Signing in on a new phone pulls history back and uploads any days the server lacks (`sync()` in `src/lib/api.ts`, merge rule in `mergeHistory()`). "Delete account" erases the user and all their scores.

Dashboard setup (one time, Authentication section):
- Sign In / Providers: enable **anonymous sign-ins** and **manual linking**; configure **Google** and **Apple** (client IDs from Google Cloud and Apple Developer).
- URL Configuration → Redirect URLs: add `glance://auth` and the web app's origin.

How scoring stays honest: the server recomputes every score from the raw answers, checks the day's skills match, rejects impossible times (<150 ms), accepts one score per player per day (retries are safe), requires a signed-in player, rate-limits per IP, and only accepts dates within a day of server UTC time. Clients can read `day_stats`, never raw scores.

## Play on the web

Live at https://glance-app-lime.vercel.app. Vercel builds every push to `main` using `vercel.json` (static Expo web export, all routes served by `index.html`).

## Build and ship

```bash
npx eas-cli@latest build --profile preview --platform all   # installable test builds
npx eas-cli@latest build --profile production
npx eas-cli@latest submit
```

## Known gaps (next milestones)

- Notifications (8:00 reminder, 9 PM streak alert): switches save, scheduling not wired yet.
- Purchases and ads are simulated; wire RevenueCat + AdMob.
- Drills aren't synced yet (daily and archive sets are).
- Sign in with Apple tokens aren't revoked on account deletion yet (needed before App Store submission).
- Home-screen widgets (SwiftUI on iOS, Glance/Jetpack on Android).
- Past days on the 7-day chart use sample world means.
