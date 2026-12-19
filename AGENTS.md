# AGENTS.md

Repository operating instructions for AI coding agents and developers (Redmine 6.0 / 6.1 / 7.0 plugin: Rails + React 18 / TypeScript / Vite / TanStack Query). Keep this file concise (<100 lines); detailed rules live in `agents/rules/`.

## 1. Architecture & Directory Map

- **Mode:** `BROWNFIELD_RATCHET` (existing Redmine plugin layout preserved; baseline ratchet via `frontend/scripts/architecture-baseline.json`).
- **Dependency Rules (`->` = may import from):**
  - Frontend: `ui -> application -> infrastructure -> model` (`model` has zero React/DOM/HTTP/Storage imports; `ui` routes API/storage through `application`; cross-feature imports never target `*/features/*/internal/*`).
  - Backend: `app/controllers/redmine_kanban/ -> lib/redmine_kanban/`.
- **Key Paths:**
  - `frontend/src/{model,infrastructure,application,ui}/`: Frontend source (`assets/` is generated; never edit manually).
  - `lib/redmine_kanban/`: Backend business logic; keep controllers as thin HTTP adapters.
  - `docs/specs/` (`docs/specs/README.md`): Canonical per-feature specifications (`正本`).
  - `ARCHITECTURE.md`: State, boundary, and ratchet baseline rationale.
  - `sgconfig.yml`, `rules/`, `rule-tests/`: Declarative `ast-grep` rules and unit tests (E2E waits, XPath, hollow assertions).
  - `verification/`: `feature-map.json`, `verify-cli.mjs`, and `check-test-guardrails.mjs`.
- **Feature Reference:** Before creating new pure model logic or tests, inspect `frontend/src/model/view/savedViews.ts` and `frontend/src/ui/savedViews.test.ts`.

## 2. Active Rules (`agents/rules/`)

- `agents/rules/kanban-invariants.md` — **Required.** Non-negotiable invariants (API v3 snapshots, mutations/reconciliation, hierarchy, Canvas/DnD & category swimlanes, Redmine permissions, delete/aging/work-time, `docs/specs/` sync, Redmine 6.0/6.1/7.0 compatibility, Scope Lock).
- `agents/rules/testing-anti-patterns.md` — Read when writing or modifying Vitest, Minitest, or Playwright tests.
- `agents/rules/logging-and-secrets.md` — Read when adding logging, external I/O, or handling config/secrets.

## 3. Standard Development & Verification Workflow

1. **Confirm Acceptance Criteria & Specs:** Check `docs/specs/` and task/issue acceptance criteria (including boundary/failure cases) before editing. Update matching `docs/specs/*.md` in the same task when behavior or contracts change.
2. **Implement Within Boundaries:** Preserve `lock_version`, Redmine authorization, resource limits, and existing normalized board/state paths. Prefer `npx --prefix frontend ast-grep run` for syntax-aware searches and `ast-grep scan` to check project rules. Never add file-level suppression directives (`eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `# rubocop:disable`).
3. **Behavior-Driven Tests:** Follow `agents/rules/testing-anti-patterns.md`. Static checks block `waitForTimeout()`, XPath selectors, `toBeDefined()`, bare `toThrow()`, `console.log`, and `*/features/*/internal/*` imports.
4. **Run Verification:**
   ```bash
   bash script/ci/frontend-static.sh all
   ```
   - Backend: directly affected Rails Minitest suites (see `script/ci/ruby-full.sh`).
   - E2E: `npm --prefix e2e test` (headless Playwright; run `node verification/verify-cli.mjs --help` for structured multi-step verification).
   - Generated assets: rebuild via `npm --prefix frontend run build` whenever the production bundle changes.

## 4. Continuous Hardening (Three-Strike Rule)

- If a code review or verification failure repeats **3 or more times**, promote it into ESLint, an `ast-grep` rule (`rules/*.yml` paired with `rule-tests/*.yml`), or a safe helper wrapper.
- Never modify `frontend/eslint.config.js`, `frontend/scripts/architecture-*`, `sgconfig.yml`, `rules/`, `rule-tests/`, `agents/rules/`, `verification/`, or `.githooks/` to weaken checks without explicit human approval.
