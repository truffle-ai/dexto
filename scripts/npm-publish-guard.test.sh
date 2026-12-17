#!/usr/bin/env bash
# Regression tests for scripts/npm-publish-guard.sh. Offline: a stub `npm` on PATH answers
# `npm whoami` as told by STUB_WHOAMI, and the publish command is a small shell snippet.
#   scripts/npm-publish-guard.test.sh
set -uo pipefail

guard="$(cd "$(dirname "$0")" && pwd)/npm-publish-guard.sh"
stub_dir="$(mktemp -d)"
trap 'rm -rf "${stub_dir}"' EXIT
cat >"${stub_dir}/npm" <<'STUB'
#!/usr/bin/env bash
[[ "$1" == whoami ]] || exit 99
if [[ "${STUB_WHOAMI}" == ok ]]; then echo dexto-bot; exit 0; fi
if [[ "${STUB_WHOAMI}" == down ]]; then echo "npm error code ETIMEDOUT" >&2; exit 1; fi
echo "npm error code E401" >&2
echo "npm error 401 Unauthorized - GET https://registry.npmjs.org/-/whoami" >&2
exit 1
STUB
chmod +x "${stub_dir}/npm"
export PATH="${stub_dir}:${PATH}"
rejected="npm publish token rejected: replace NPM_TOKEN, see DEXTO-4672"
failures=0

# expect <name> <whoami ok|rejected> <want status> <want rejected message yes|no> <publish snippet> [want text]
expect() {
    local name="$1" whoami="$2" want_status="$3" want_message="$4" snippet="$5" want_text="${6:-}" output status has=no
    output="$(STUB_WHOAMI="${whoami}" bash "${guard}" bash -c "${snippet}" 2>&1)"
    status=$?
    [[ "${output}" == *"${rejected}"* ]] && has=yes
    if [[ ${status} -ne ${want_status} || ${has} != "${want_message}" || "${output}" != *"${want_text}"* ]]; then
        echo "FAIL ${name}: status ${status} (want ${want_status}), message ${has} (want ${want_message}), want text: ${want_text}"
        echo "${output}" | sed 's/^/    /'
        failures=$((failures + 1))
    else
        echo "ok   ${name}"
    fi
}

expect "publishes when the token is accepted" ok 0 no 'echo published'
expect "rejected token stops before publishing" rejected 1 yes 'echo PUBLISHED'
expect "publish E401 is reported as a rejected token" ok 1 yes 'echo "npm error code E401" >&2; exit 1'
expect "publish ENEEDAUTH is reported as a rejected token" ok 1 yes 'echo "npm error code ENEEDAUTH" >&2; exit 1'
# Once whoami accepted the token, a 403 is npm refusing the publish for its own reason: show it.
# This is the changesets output of release run 46910288467 (2 Dec), trimmed to two packages.
expect "publish 403 after an accepted token shows npm's reason" ok 1 no \
    'for p in agent-config analytics; do echo "🦋  error an error occurred while publishing @dexto/$p: E403 403 Forbidden - PUT https://registry.npmjs.org/@dexto%2f$p - Your account has been temporarily suspended due to a recent security-sensitive action." >&2; echo "🦋  error npm error code E403" >&2; done; exit 1' \
    "npm refused the publish (403): Your account has been temporarily suspended due to a recent security-sensitive action."
# npm prints the code and the reason on separate lines.
expect "already-published 403 shows npm's reason" ok 1 no \
    'echo "npm error code E403" >&2; echo "npm error 403 403 Forbidden - PUT https://registry.npmjs.org/dexto - You cannot publish over the previously published versions: 1.0.0." >&2; exit 1' \
    "npm refused the publish (403): You cannot publish over the previously published versions: 1.0.0."
expect "publish 403 without a reason still says it was refused" ok 1 no 'echo "npm error code E403" >&2; exit 1' \
    "npm refused the publish (403)"
expect "other publish failures keep their status" ok 7 no 'echo "npm error code E500" >&2; exit 7'
expect "whoami failing for another reason is not called a rejected token" down 1 no 'echo PUBLISHED'

# Trusted publishing (NPM_AUTH=oidc): there is no token, so whoami (which would reject) is skipped,
# and an unauthenticated publish points at the Trusted Publisher settings, not at NPM_TOKEN.
oidc_rejected="npm trusted publishing rejected: check the package's Trusted Publisher settings"
NPM_AUTH=oidc expect "oidc publishes without asking whoami" rejected 0 no 'echo published' "published"
NPM_AUTH=oidc expect "oidc publish E401 points at the trusted publisher" rejected 1 no \
    'echo "npm error code E401" >&2; exit 1' "${oidc_rejected}"
NPM_AUTH=oidc expect "oidc publish 404 on PUT points at the trusted publisher" rejected 1 no \
    'echo "npm error code E404" >&2; echo "npm error 404 Not Found - PUT https://registry.npmjs.org/@dexto%2fcore - Not found" >&2; exit 1' \
    "${oidc_rejected}"
NPM_AUTH=oidc expect "oidc keeps npm's 403 reason" rejected 1 no \
    'echo "npm error 403 403 Forbidden - PUT https://registry.npmjs.org/dexto - You cannot publish over the previously published versions: 1.0.0." >&2; exit 1' \
    "npm refused the publish (403): You cannot publish over the previously published versions: 1.0.0."
# A 404 that is not a publish (no PUT) is not called a trusted publisher mismatch.
NPM_AUTH=oidc expect "oidc 404 on a read keeps its status" rejected 3 no \
    'echo "npm error 404 Not Found - GET https://registry.npmjs.org/x" >&2; exit 3'

# The rejected-token case must not run the publish command at all.
STUB_WHOAMI=rejected bash "${guard}" bash -c 'echo PUBLISHED' 2>/dev/null | grep -q PUBLISHED &&
    { echo "FAIL publish command ran after a rejected token"; failures=$((failures + 1)); }

[[ ${failures} -eq 0 ]] && echo "all npm-publish-guard tests passed" || exit 1
