# Support and incidents (pilot)

How pilot businesses get help, and what to do when Kumpas breaks. Owner decisions 2026-12-20
(PILOT_READINESS D5). Deploying and rolling back: [deploy/RELEASE_CHECKLIST.md](../deploy/RELEASE_CHECKLIST.md).

## Support

| | |
| --- | --- |
| Who answers | The owner, alone during the pilot |
| Hours | Every day, 8:00 to 20:00 Philippine time |
| Channels | Email (the address in `SUPPORT_CONTACT_EMAIL`, shown in Kumpas's emails) and Messenger or Viber |
| Urgent | First answer within 2 hours, inside those hours |
| Everything else | Answered by the end of the next day |

Outside the hours, messages wait for the morning. A suspected data breach is the exception: start
on it as soon as you see it (the 72-hour clock below runs from then).

**Urgent** means guests or a business can't do their work right now:

- the site or a booking page is down, or guests can't finish a booking;
- bookings are missing, duplicated, or show the wrong seats, dates or amounts;
- a payment is wrong (once online payments are live);
- someone sees another business's data, or guest details may have been exposed.

Anything else (a question, a setting, a feature request, a cosmetic fault) is normal.

### Answering a request

- Ask for: the business, the booking reference if there is one, what they did and what they
  expected, and a screenshot.
- **Check who is asking before sharing anything.** Give booking or guest details only to someone
  who is an owner or admin of that business in Kumpas, matched by the email on their account, not
  by a name in a chat. Never ask for a password or a sign-in code.
- Don't change a business's data in the database by hand to fix a request; if there is no other
  way, take a backup first (deploy/README.md, "Backups and restore") and write down what changed.
- A fault in Kumpas: note it in `docs/planning/PROGRESS.md` or as an issue, so it is fixed and
  not only answered.

## Incidents

An incident is anything urgent that affects more than one person, or any suspected exposure of
data. Work through it in order.

### 1. Confirm

- `https://getkumpas.com/status`, and `curl -s https://getkumpas.com/api/v1/health/ready`.
- UptimeRobot and Sentry: what alerted, and since when.
- On the server, in `/opt/kumpas`: `docker compose --env-file .env.production ps` (all healthy?) and
  `docker compose --env-file .env.production logs --tail 200 api web`.
- Write down the time you learned of it. It matters for telling people and, for a breach, for the
  law.

### 2. Stop the harm

- **Started after a deploy:** go back to the previous version (`./deploy.sh <previous>`), as the
  release checklist says. Check its migration rule first.
- **A container is down:** `docker compose --env-file .env.production up -d --wait`, then check
  health again.
- **The server itself is down:** Hostinger's panel (restart the VPS; their status page).
- **Database damaged or data lost:** restore from the latest good backup (deploy/README.md,
  "Backups and restore"; a restore takes seconds). Bookings made after that backup are lost:
  note the time of the backup, since affected businesses need it.
- **Email not going out:** the outbox retries by itself; check the API logs and Resend's status.
  Bookings are not affected.
- **Data exposed:** see "Data breach" below, now.

### 3. Tell the businesses

Message each pilot business's owner directly, by email and Messenger or Viber, as soon as the
problem is confirmed, and again when it is fixed. Don't wait for the cause.

> Kumpas is having a problem since [time]: [what doesn't work, e.g. guests can't book online].
> Bookings you already have are [safe / being checked]. We're working on it and will message you
> as soon as it's fixed. Until then: [what they can do, e.g. take bookings by message and add them
> afterwards].

> Fixed at [time]: [what was wrong, in a sentence]. [What they should check, e.g. bookings made
> between [time] and [time].] Sorry for the trouble.

### 4. Afterwards

Within a day, add a progress entry: what happened, when it started, was noticed and was fixed,
the cause, who was affected, and what will stop it happening again. Turn the last part into tasks.

## Data breach

**Pending the privacy review (D6):** the steps below follow the Data Privacy Act (RA 10173) and
the National Privacy Commission's breach rules as generally understood; the reviewer confirms the
deadlines, which rules apply, and the wording of the notices.

A breach is guest or business data seen, copied, changed or lost by someone who shouldn't have it:
a bug showing one business another's data, a leaked password or key, a lost or exposed backup.

1. **Contain.** Close the hole: roll back or take the affected page down, change the leaked
   secret, end sessions. Don't delete logs or data: they are the evidence.
2. **Record.** The time it was discovered, what data, which businesses and roughly how many
   people, what was done and when. Keep it in a private note, not in the repository.
3. **Tell the businesses affected, without delay.** For guests' details, each business is the
   personal information controller and Kumpas its processor (privacy policy): the business must
   hear first, with what you know, so it can tell its guests.
4. **The National Privacy Commission and the people affected: within 72 hours** of learning of it,
   when the breach involves sensitive personal information or information that could be used for
   identity fraud and is likely to cause real harm. Kumpas notifies for the data it controls
   (business accounts); for guests' details, agree with each business who notifies. The privacy
   policy promises to notify "as the law requires".
5. **Afterwards:** a progress entry without personal details, and the fixes as tasks.

## Still open

- Confirm that the support address and `privacy@getkumpas.com` deliver (PILOT_READINESS, Email).
- A backup person with server, Sentry and UptimeRobot access, for when the owner can't answer.
- A procedure for changing each production secret (PILOT_READINESS, Secrets); step 1 of a breach
  depends on it.
- The D6 review of the breach steps.
