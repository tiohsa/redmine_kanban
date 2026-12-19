---
title: Prevent AI Coding Agent Test Anti-Patterns
impact: CRITICAL
tags:
  - testing
  - quality
  - anti-patterns
---

# Prevent AI Coding Agent Test Anti-Patterns

Tests (Vitest, Rails Minitest, Playwright) must verify observable behavior against `docs/specs/` or task/issue acceptance criteria rather than mirroring implementation details or relying on hollow assertions, excessive mocks, or bloated copy-paste blocks. Static checks enforce rules 1, 3, and E2E wait/selector checks via ESLint, `ast-grep` (`rules/*.yml` + `rule-tests/*.yml`), and `verification/check-test-guardrails.mjs`; semantic rules (2, 4, 5) are enforced via acceptance-criteria traceability and code review.

## 1. No Tautological Tests or Private Internal Imports

Test through public entry points (`model/`, `application/`, `lib/redmine_kanban/` services, controller routes), never by importing `*/features/*/internal/*` (enforced by `frontend/eslint.config.js`) or duplicating internal formulas to compute expected values.

## 2. No Excessive Mocking of Internal Modules

Only mock or stub external I/O boundaries (HTTP `getJson`/`postJson`, storage, clock, Redmine iframe boundaries). Never mock internal domain/model functions just to assert `toHaveBeenCalledWith`.

## 3. No Hollow Assertions (`toBeDefined` / Bare `toThrow`)

Enforced statically in `frontend/src/**/*.test.{ts,tsx}` and `e2e/tests/**/*.js` by `ast-grep` (`no-hollow-assertion-*`) and `verification/check-test-guardrails.mjs`. Always assert concrete domain values, state transitions, types, or specific error classes/messages (`.not.toThrow()` is permitted).

**Incorrect:**
```ts
expect(parseSavedViews(raw)).toBeDefined();
expect(() => parseSavedViews(raw)).toThrow();
```

**Correct:**
```ts
expect(() => parseSavedViews('{')).toThrow(SyntaxError);
expect(() => validateViewName(' ', [])).toThrow('saved_views_name_invalid');
```

## 4. Cover Boundary & Failure Cases (Not Only Happy Paths)

Every test suite must trace to `docs/specs/` or task/issue acceptance criteria and cover boundary/edge cases (empty results, limit boundaries, unauthorized access, stale/late responses, Redmine 6.0/6.1/7.0 compatibility) alongside happy paths.

- For Canvas/drop work, directly validate eligibility, cursor/preview state, and command dispatch.
- For category swimlanes, preserve regression coverage for same-category status moves and forbidden cross-category / category-to-none / none-to-category moves.

## 5. No Copy-Paste Test Bloat

Keep each test case focused on a single behavior (aim for <= 5 assertions and <= 40 lines per test block). Extract shared setup into factories or helpers.

Reference: `frontend/src/model/view/savedViews.ts` and `frontend/src/ui/savedViews.test.ts`.

## 6. E2E Browser Guardrails (Playwright)

- Run headlessly and clean up any test data created during the browser session.
- Locate elements via user-facing attributes (`getByRole`, `getByLabel`, `getByTestId`) rather than brittle CSS classes or XPath (`no-xpath-selector-*` enforced statically).
- Never use fixed `page.waitForTimeout()` sleeps (`no-wait-for-timeout-*` enforced statically). Register `waitForResponse()` before triggering UI actions, use web-first assertions (`toBeVisible`, `toBeHidden`, `expect.poll`), or wait for animation frames when testing pointer drag/layout settling.
- Classify failures honestly as **Application Defect / Spec Change / Test Implementation Defect / Environment-Data Issue**. Never weaken or skip assertions to mask defects.
