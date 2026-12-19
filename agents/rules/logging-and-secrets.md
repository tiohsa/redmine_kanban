---
title: Enforce Structured Logging & Secret Protection
impact: CRITICAL
tags:
  - logging
  - security
  - secrets
  - observability
---

# Enforce Structured Logging & Secret Protection

Keep operational logging minimal and structured, and never expose credentials, tokens, or raw PII in logs or agent context.

## 1. Logging Rules

1. **Frontend (`frontend/src/`):** Raw `console.log`, `console.debug`, and `console.info` are banned by ESLint (`no-console: ['error', { allow: ['warn', 'error'] }]`). Only use `console.warn`/`console.error` for unrecoverable external boundary failures (e.g., cross-origin iframe access in `frontend/src/ui/IframeEditDialog.tsx`).
2. **Backend (`lib/redmine_kanban/`, `app/controllers/`):** Use Redmine's `Rails.logger` (never `puts` or `p`). Log summaries (entity IDs, counts, timings, status codes) rather than full issue/user payloads or request bodies.
3. **Log and Rethrow / Explicit Failure:** When catching an operational error to log it, rethrow or return an explicit failure result (`ServiceResponse` / structured API error)—never swallow errors into a false success.

## 2. Zero Secrets or Raw PII in Logs & Agent Context

- **Never Log Sensitive Values:** Auth tokens, Redmine API keys, CSRF tokens, session cookies, passwords, and raw PII (full email, phone, address) must never appear in any log level.
- **Lock Down `.env*` Access:** Keep `.env*` and private keys in `.gitignore` (already excluded) and do not read or paste live credentials into prompts, logs, or tests.

Reference: `frontend/src/ui/IframeEditDialog.tsx` (`console.warn` boundary) and `lib/redmine_kanban/board_snapshot_telemetry.rb`.
