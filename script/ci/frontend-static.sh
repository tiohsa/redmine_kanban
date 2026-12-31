#!/usr/bin/env bash
set -euo pipefail

# Some local Codex sessions inherit a Windows-mounted temp path that is not
# available to Node. Keep the adjustment local to this child process.
unset TMPDIR TEMP TMP

PLUGIN_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$PLUGIN_ROOT"

case "${1:-all}" in
  build)
    exec npm --prefix frontend run build
    ;;
  lint)
    baseline_path=frontend/scripts/architecture-baseline.json
    if [[ -n "${ARCHITECTURE_BASE_REF:-}" ]]; then
      baseline_entry="$(git ls-tree "$ARCHITECTURE_BASE_REF" -- "$baseline_path")"
      if [[ -n "$baseline_entry" ]]; then
        ARCHITECTURE_PREVIOUS_BASELINE="$(mktemp)"
        export ARCHITECTURE_PREVIOUS_BASELINE
        trap 'rm -f "$ARCHITECTURE_PREVIOUS_BASELINE"' EXIT
        git show "$ARCHITECTURE_BASE_REF:$baseline_path" > "$ARCHITECTURE_PREVIOUS_BASELINE"
      fi
    fi
    npm --prefix frontend run lint
    npx --prefix frontend ast-grep test
    npx --prefix frontend ast-grep scan
    ;;
  typecheck)
    exec npm --prefix frontend run typecheck
    ;;
  test)
    exec npm --prefix frontend run test -- --run
    ;;
  all)
    npm --prefix frontend run typecheck
    npm --prefix frontend run lint
    npx --prefix frontend ast-grep test
    npx --prefix frontend ast-grep scan
    npm --prefix frontend run test -- --run
    exec npm --prefix frontend run build
    ;;
  *)
    echo "usage: $0 [build|lint|typecheck|test|all]" >&2
    exit 2
    ;;
esac
