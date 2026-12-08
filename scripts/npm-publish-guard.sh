#!/usr/bin/env bash
# Runs an npm publish command and fails loudly when npm rejects the publish token (DEXTO-4672).
#
#   bash scripts/npm-publish-guard.sh <publish command...>
#
# It first checks the token with `npm whoami` against registry.npmjs.org, so an expired or revoked
# NPM_TOKEN stops the job before anything publishes. It then runs the publish command, keeping its
# output as is. If the publish fails with E401 or ENEEDAUTH it reports the same clear error; a 403
# after whoami accepted the token is npm refusing the publish, so it reports npm's own reason. The
# token is read by npm from the .npmrc setup-node wrote; it is never printed or passed on the
# command line.
#
# With NPM_AUTH=oidc the job publishes through npm trusted publishing: npm exchanges the GitHub
# OIDC token for a short-lived publish token itself, so there is no token to check and whoami is
# skipped. A publish that npm then refuses as unauthenticated (E401, ENEEDAUTH, or the 404 npm
# answers a PUT it will not authorize) is reported as a trusted publisher mismatch.
set -uo pipefail

REGISTRY="https://registry.npmjs.org"
MESSAGE="npm publish token rejected: replace NPM_TOKEN, see DEXTO-4672"
UNAUTHENTICATED='\b(E401|ENEEDAUTH)\b|401 Unauthorized'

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

AUTH_ERROR='\b(E401|E403|ENEEDAUTH)\b|401 Unauthorized|403 Forbidden'

if [[ "${NPM_AUTH:-token}" == oidc ]]; then
    MESSAGE="npm trusted publishing rejected: check the package's Trusted Publisher settings on npmjs.com (repo truffle-ai/dexto, workflow changesets-publish.yml, environment npm-publish), see DEXTO-4672"
    UNAUTHENTICATED="${UNAUTHENTICATED}|404 Not Found - PUT"
    echo "npm auth: trusted publishing (OIDC), no token to check."
elif ! user="$(npm whoami --registry "${REGISTRY}" 2>"${stderr_log}")"; then
    cat "${stderr_log}" >&2
    grep -Eq "${AUTH_ERROR}" "${stderr_log}" && fail_token_rejected
    echo "::error title=npm whoami failed::npm whoami failed for a reason other than the token; see the npm error above." >&2
    exit 1
else
    echo "npm token accepted for ${user}."
fi

# Tee stderr only: changesets/action parses the publish command's stdout.
{ "$@" 2>&1 1>&3 | tee "${stderr_log}" >&2; } 3>&1
status=${PIPESTATUS[0]}
[[ ${status} -eq 0 ]] && exit 0

grep -Eq "${UNAUTHENTICATED}" "${stderr_log}" && fail_token_rejected

# whoami accepted the token, so a 403 is npm refusing the publish for its own reason (a suspended
# account, a missing package permission, a version already published): show that reason instead.
# npm writes it as "403 Forbidden - PUT <url> - <reason>".
if grep -Eq '\bE403\b|403 Forbidden' "${stderr_log}"; then
    reasons="$(grep -o '403 Forbidden - [A-Z]* [^ ]* - .*' "${stderr_log}" |
        sed -e 's/^403 Forbidden - [A-Z]* [^ ]* - //' -e 's/[[:space:]]*$//' | sort -u | paste -sd ';' - | sed 's/;/; /g')"
    message="npm refused the publish (403)${reasons:+: ${reasons}}"
    echo "::error title=npm publish refused::${message}" >&2
    echo "${message}" >&2
fi
exit "${status}"
