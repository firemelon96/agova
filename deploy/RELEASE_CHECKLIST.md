# Release checklist

Every production release, in order. There is no staging yet (on hold, PILOT_READINESS step 7), so
these checks are what stands between a commit and the businesses using Kumpas. How `deploy.sh`
works is in [README.md](README.md#every-update-deploysh).

`<live>` is the version running now: the last `<sha> deployed` line in `/opt/kumpas/deploys.log`.
`<tag>` is the short SHA you are about to deploy.

## Before

On your own machine, in the repository, on an up-to-date `main`:

- [ ] **CI is green for `<tag>`**: all jobs, including "Docker images", which publishes the images
      `deploy.sh` pulls. A red or still-running commit has no images.
      Commits that change only documentation (`docs/`, `*.md`) skip CI and have no images either:
      `<tag>` is then the latest commit before them that changed code. Documentation needs no deploy.
- [ ] **The browser tests pass**: `pnpm test:e2e` (sign-in, booking, deposits with a stand-in for
      PayMongo; about four minutes with the build). If payment code changed, also make a real test
      payment ([docs/paymongo.md](../docs/paymongo.md)).
- [ ] **Know what goes out**: `git log --oneline <live>..<tag>`.
- [ ] **Migrations**: `git diff --stat <live>..<tag> -- packages/db/prisma/migrations`.
  - None: going back is a plain `./deploy.sh <live>`.
  - Only additions (new tables, columns, indexes): going back stays safe.
  - Anything that drops, renames or rewrites data: going back past it is not safe. Read the
    migration and decide what you would do if the release fails before deploying.
- [ ] **Server files**: `git diff --stat <live>..<tag> -- deploy/compose.yml deploy/deploy.sh deploy/domain.sh deploy/nginx deploy/.env.production.example`.
  - `compose.yml`, `deploy.sh` or `domain.sh` changed: copy them to `/opt/kumpas` first.
  - `.env.production.example` changed: add the new settings to `.env.production` first.
  - `nginx/kumpas.conf` changed: apply it by hand, then `nginx -t` and reload (README, step 5).
  - Everything else in `deploy/` is built into the images and needs nothing.

## Deploy

On the server:

- [ ] Inside tmux, so a dropped connection does not stop it halfway:
      `tmux new -s deploy` (or `tmux attach -t deploy` to get back to it).
- [ ] `cd /opt/kumpas && ./deploy.sh <tag>`
- [ ] It ends with `done: <tag> is live` and `to go back: ./deploy.sh <live>`. If it says
      `rolled back`, `<live>` is serving again: stop here and look at why
      (`docker compose --env-file .env.production logs --tail 200 api web`). If it says the
      rollback is not healthy either, the site is down: check `docker compose ps` and the logs now.
- [ ] "another deploy is running": a deploy is still going, perhaps in a lost session. Find it
      (`ps aux | grep deploy.sh`) and let it finish or stop it before trying again. Don't delete
      the lock file.

## After, within 10 minutes

- [ ] `curl -s https://getkumpas.com/api/v1/health/ready` answers `"status":"ok"` with the
      database ok; the homepage loads.
- [ ] Signed in: the Overview, the bookings list and a booking open.
- [ ] A public booking page (`/b/<slug>`): pick a trip and a date, and go as far as the guest
      details without submitting, so no real booking or email is made.
- [ ] What this release changed works in production.
- [ ] Sentry shows no new issues since the deploy; UptimeRobot is green.
- [ ] A progress entry in `docs/planning/PROGRESS.md`: the version now live and what was checked.

## If it goes wrong after the deploy

- [ ] No migration between `<live>` and `<tag>`, or only additions: `./deploy.sh <live>`
      (the deploy printed that command when it finished).
- [ ] A migration that removed or changed data: don't go back blindly. The backup taken at step 2
      of the deploy is the way back (README, "Backups and restore").
- [ ] Note what happened in the progress entry.
