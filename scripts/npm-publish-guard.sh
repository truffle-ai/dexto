#!/usr/bin/env bash
# Runs an npm publish command and fails loudly when npm rejects the publish token (DEXTO-4672).
#
#   bash scripts/npm-publish-guard.sh <publish command...>
#
# It first checks the token with `npm whoami` against registry.npmjs.org, so an expired or revoked
# NPM_TOKEN stops the job before anything publishes. It then runs the publish command, keeping its
# output as is, and if the command fails with an npm auth error (E401, E403 or ENEEDAUTH) it reports
# the same clear error. The token is read by npm from the .npmrc setup-node wrote; it is never
# printed or passed on the command line.
set -uo pipefail

REGISTRY="https://registry.npmjs.org"
MESSAGE="npm publish token rejected: replace NPM_TOKEN, see DEXTO-4672"

fail_token_rejected() {
    echo "::error title=npm token rejected::${MESSAGE}" >&2
    echo "${MESSAGE}" >&2
    exit 1
}

if [[ $# -eq 0 ]]; then
    echo "usage: npm-publish-guard.sh <publish command...>" >&2
    exit 2
fi

stderr_log="$(mktemp)"
trap 'rm -f "${stderr_log}"' EXIT

if ! user="$(npm whoami --registry "${REGISTRY}" 2>"${stderr_log}")"; then
    cat "${stderr_log}" >&2
    fail_token_rejected
fi
echo "npm token accepted for ${user}."

# Tee stderr only: changesets/action parses the publish command's stdout.
{ "$@" 2>&1 1>&3 | tee "${stderr_log}" >&2; } 3>&1
status=${PIPESTATUS[0]}
[[ ${status} -eq 0 ]] && exit 0

# "You cannot publish over the previously published versions" is a 403 that is not about the token.
if grep -v 'previously published' "${stderr_log}" | grep -Eq '\b(E401|E403|ENEEDAUTH)\b|401 Unauthorized|403 Forbidden'; then
    fail_token_rejected
fi
exit "${status}"
