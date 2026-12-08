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
case "$3" in
    version) echo "${2##*@}" ;;
    _npmUser.trustedPublisher.id) [[ " ${STUB_OIDC} " == *" ${name} "* ]] && echo github ;;
    *) exit 98 ;;
esac
exit 0
STUB
chmod +x "${stub_dir}/npm"
export PATH="${stub_dir}:${PATH}" TRUSTED_PUBLISH_RETRIES=2 TRUSTED_PUBLISH_WAIT=0
published='[{"name":"@dexto/core","version":"1.23.0"},{"name":"@dexto/llm","version":"1.23.0"}]'
failures=0

# expect <name> <published json> <oidc packages> <seen packages> <want status> <want text>
expect() {
    local name="$1" output status
    output="$(PUBLISHED_PACKAGES="$2" STUB_OIDC="$3" STUB_SEEN="$4" bash "${check}" @dexto/core dexto 2>&1)"
    status=$?
    if [[ ${status} -ne $5 || "${output}" != *"$6"* ]]; then
        echo "FAIL ${name}: status ${status} (want $5), want text: $6"
        echo "${output}" | sed 's/^/    /'
        failures=$((failures + 1))
    else
        echo "ok   ${name}"
    fi
}

expect "OIDC publish passes" "${published}" "@dexto/core" "@dexto/core @dexto/llm" 0 \
    "@dexto/core@1.23.0: published through trusted publishing"
expect "token fallback on a required package fails" "${published}" "" "@dexto/core @dexto/llm" 1 \
    "@dexto/core@1.23.0 was published with NPM_TOKEN, not trusted publishing"
expect "packages not published in the run are skipped" "${published}" "@dexto/core" "@dexto/core" 0 \
    "dexto: not published in this run, skipped."
expect "a version the registry never shows fails" "${published}" "" "" 1 \
    "@dexto/core@1.23.0 is not on npm after 2 tries"
expect "nothing published passes" "[]" "" "" 0 "@dexto/core: not published in this run, skipped."
expect "malformed publishedPackages fails" "" "" "" 1 "PUBLISHED_PACKAGES is not a JSON array"

[[ ${failures} -eq 0 ]] || { echo "${failures} failure(s)"; exit 1; }
echo "all passed"
