#!/usr/bin/env bash
# Regression tests for scripts/npm-check-trusted-publish.sh. Offline: a stub `npm` answers
# `npm view <pkg>@<ver> <field>` from STUB_OIDC (packages published through OIDC) and STUB_SEEN
# (packages the registry shows at all).
#   scripts/npm-check-trusted-publish.test.sh
set -uo pipefail

check="$(cd "$(dirname "$0")" && pwd)/npm-check-trusted-publish.sh"
stub_dir="$(mktemp -d)"
trap 'rm -rf "${stub_dir}"' EXIT
cat >"${stub_dir}/npm" <<'STUB'
#!/usr/bin/env bash
[[ "$1" == view ]] || exit 99
name="${2%@*}"
[[ " ${STUB_SEEN} " == *" ${name} "* ]] || exit 1
# Hold each package's first lookup until its peer starts, with a timeout for serial checks.
if [[ -n "${STUB_BARRIER_DIR:-}" && "$3" == version ]]; then
    marker="${STUB_BARRIER_DIR}/lookup-${name##*/}"
    if [[ ! -e "${marker}" ]]; then
        touch "${marker}"
        for _ in {1..100}; do
            [[ -e "${STUB_BARRIER_DIR}/lookup-core" && -e "${STUB_BARRIER_DIR}/lookup-dexto" ]] && break
            /bin/sleep 0.05
        done
        if [[ ! -e "${STUB_BARRIER_DIR}/lookup-core" || ! -e "${STUB_BARRIER_DIR}/lookup-dexto" ]]; then
            touch "${STUB_BARRIER_DIR}/serialized"
        fi
    fi
fi
if ((STUB_LAG > 0)); then
    [[ " $* " == *" --prefer-online "* ]] || exit 1
    (($(wc -l < "${STUB_WAITS}") >= STUB_LAG)) || exit 1
fi
case "$3" in
    version) echo "${2##*@}" ;;
    _npmUser.trustedPublisher.id) [[ " ${STUB_OIDC} " == *" ${name} "* ]] && echo github ;;
    *) exit 98 ;;
esac
exit 0
STUB
cat >"${stub_dir}/sleep" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$1" >> "${STUB_WAITS}"
STUB
chmod +x "${stub_dir}/npm" "${stub_dir}/sleep"
export PATH="${stub_dir}:${PATH}" STUB_WAITS="${stub_dir}/waits"
published='[{"name":"@dexto/core","version":"1.23.0"},{"name":"@dexto/llm","version":"1.23.0"}]'
failures=0

# expect <name> <published json> <oidc packages> <seen packages> <want status> <want text> [lag in retries] [second text]
expect() {
    local name="$1" output status
    : > "${STUB_WAITS}"
    output="$(PUBLISHED_PACKAGES="$2" STUB_OIDC="$3" STUB_SEEN="$4" STUB_LAG="${7:-0}" \
        bash "${check}" @dexto/core dexto 2>&1)"
    status=$?
    if [[ ${status} -ne $5 || "${output}" != *"$6"* || "${output}" != *"${8:-}"* ]]; then
        echo "FAIL ${name}: status ${status} (want $5), want text: $6 ${8:-}"
        echo "${output}" | sed 's/^/    /'
        failures=$((failures + 1))
    else
        echo "ok   ${name}"
    fi
}

expect_waits() {
    local waits
    waits="$(paste -sd ' ' "${STUB_WAITS}")"
    if [[ "${waits}" != "$1" ]]; then
        echo "FAIL retry waits: got '${waits}', wanted '$1'"
        failures=$((failures + 1))
    fi
}

expect "OIDC publish passes" "${published}" "@dexto/core" "@dexto/core @dexto/llm" 0 \
    "@dexto/core@1.23.0: published through trusted publishing"
expect_waits ''
expect "token fallback on a required package fails" "${published}" "" "@dexto/core @dexto/llm" 1 \
    "@dexto/core@1.23.0 was published with NPM_TOKEN, not trusted publishing"
expect "packages not published in the run are skipped" "${published}" "@dexto/core" "@dexto/core" 0 \
    "dexto: not published in this run, skipped."
expect "delayed visibility recovers with fresh registry reads" "${published}" "@dexto/core" "@dexto/core" 0 \
    "@dexto/core@1.23.0: published through trusted publishing" 3
expect_waits '5 10 20'
expect "a version the registry never shows fails" "${published}" "" "" 1 \
    "@dexto/core@1.23.0 is not on npm after 10 tries"
expect_waits '5 10 20 40 60 60 60 60 60'
published_pair='[{"name":"@dexto/core","version":"1.23.0"},{"name":"dexto","version":"1.23.0"}]'
STUB_BARRIER_DIR="${stub_dir}" expect "two packages with missing provenance both report errors" \
    "${published_pair}" "" "@dexto/core dexto" 1 \
    "@dexto/core@1.23.0 was published with NPM_TOKEN, not trusted publishing" 0 \
    "dexto@1.23.0 was published with NPM_TOKEN, not trusted publishing"
if [[ -e "${stub_dir}/serialized" ]]; then
    echo 'FAIL registry checks for two packages did not overlap'
    failures=$((failures + 1))
fi
expect "nothing published passes" "[]" "" "" 0 "@dexto/core: not published in this run, skipped."
expect "malformed publishedPackages fails" "" "" "" 1 "PUBLISHED_PACKAGES is not a JSON array"

[[ ${failures} -eq 0 ]] || { echo "${failures} failure(s)"; exit 1; }
echo "all passed"
