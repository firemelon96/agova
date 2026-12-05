---
paths:
  - "apps/**"
  - "packages/**"
---

# Security rules

- Treat all browser input, uploaded files, webhook payloads, and external content as untrusted.
- Never log passwords, session tokens, API keys, payment credentials, full sensitive customer details, or raw webhook secrets.
- Enforce tenant membership and permission checks on the server, not only in UI navigation.
- Use secure cookies and a documented session-verification design between Next.js and Express.
- Configure allowed origins narrowly; do not use wildcard credentialed CORS.
- Protect cookie-authenticated state-changing requests against CSRF using the chosen auth framework's supported approach.
- Rate-limit authentication, public booking, and sensitive endpoints based on risk.
- Verify payment webhook signatures using official provider guidance and protect against replay/duplicate events.
- Avoid raw card-data handling; use provider-hosted/tokenized payment collection.
- For security-sensitive changes, request review from the `security-reviewer` agent.
- Do not run destructive commands, expose secrets, or weaken access controls to make tests pass.
