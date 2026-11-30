#!/usr/bin/env bash
# Runs Renovate's local-platform lookup dry run against test/fixtures with the
# exported default.json as the repository config, then asserts the policy on
# the resulting report. Needs a read-only GitHub token in GITHUB_COM_TOKEN or
# GITHUB_TOKEN (read from the environment only, never printed).
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

export GITHUB_COM_TOKEN="${GITHUB_COM_TOKEN:-${GITHUB_TOKEN:?set GITHUB_COM_TOKEN or GITHUB_TOKEN}}"

cp -R "$root/test/fixtures/." "$work/"
cp "$root/default.json" "$work/renovate.json"

report="${REPORT_PATH:-$work/report.json}"
cd "$work"
LOG_LEVEL="${LOG_LEVEL:-info}" renovate --platform=local --dry-run=lookup \
	--report-type=file --report-path="$report" >"$work/renovate.log" 2>&1 || {
	tail -n 40 "$work/renovate.log" >&2
	exit 1
}
# The renovate package sits beside node_modules/.bin, where the binary resolves.
RENOVATE_DIR="$(cd "$(dirname "$(command -v renovate)")/../renovate" && pwd)" \
	node "$root/test/assert-lookup.mjs" "$report" "$work/renovate.log"
