#!/usr/bin/env bash
# Ends token publishing for Dexto's npm packages (DEXTO-5355). Run once by an npm owner who is a
# truffle-ai/dexto admin, on their own machine, signed in to gh and npm, only after a release has
# published every package through trusted publishing:
#
#   bash scripts/npm-lockdown.sh
#
# 1. Deletes the NPM_TOKEN secret from truffle-ai/dexto.
# 2. Sets every package to "Require two-factor authentication and disallow tokens"
#    (`npm access set mfa=publish`). Trusted publishing keeps working: it does not use tokens.
# 3. Revokes the old publish token(s) by name (dexto-auto-publish-*), never printing them.
#
# npm asks for two-factor authentication once, at the start; tick "skip two-factor authentication
# for the next 5 minutes". Prints one line per step and PASS or FAIL. Re-running is safe.
set -uo pipefail

REPO="truffle-ai/dexto"
TOKEN_NAME_PREFIX="dexto-auto-publish-"
PACKAGES=(
    dexto
    @dexto/agent-config @dexto/agent-management @dexto/analytics @dexto/client-sdk
    @dexto/cloud-client @dexto/core @dexto/image-bundler @dexto/image-local
    @dexto/image-logger-agent @dexto/llm @dexto/registry @dexto/server @dexto/storage
    @dexto/tools-builtins @dexto/tools-filesystem @dexto/tools-lifecycle @dexto/tools-plan
    @dexto/tools-process @dexto/tools-scheduler @dexto/tools-todo @dexto/tui
)

failed=()

# 1. The repo secret.
if ! secrets="$(gh secret list -R "${REPO}" --json name --jq '.[].name')"; then
    echo "NPM_TOKEN secret: FAILED to list repo secrets (needs gh signed in as a repo admin)"
    failed+=("secret")
elif grep -qx NPM_TOKEN <<<"${secrets}"; then
    if gh secret delete NPM_TOKEN -R "${REPO}"; then
        echo "NPM_TOKEN secret: deleted"
    else
        echo "NPM_TOKEN secret: FAILED to delete (needs repo admin)"
        failed+=("secret")
    fi
else
    echo "NPM_TOKEN secret: already gone"
fi

# One pinned npm, installed to a temp folder so the npm on this machine is left alone.
npm_dir="$(mktemp -d)"
trap 'rm -rf "${npm_dir}"' EXIT
npm install --silent --prefix "${npm_dir}" npm@11.21.3 || { echo "FAIL: could not install npm 11.21.3"; exit 1; }
npm_cli() { "${npm_dir}/node_modules/.bin/npm" "$@"; }

if ! user="$(npm_cli whoami 2>/dev/null)"; then
    npm_cli login || { echo "FAIL: npm login did not finish"; exit 1; }
    user="$(npm_cli whoami)" || { echo "FAIL: still not signed in to npm"; exit 1; }
fi
echo "Signed in to npm as ${user}."

# 2. Disallow tokens. The first call takes the two-factor approval on the terminal.
for package in "${PACKAGES[@]}"; do
    if npm_cli access set mfa=publish "${package}" --auth-type=web; then
        echo "${package}: 2FA required, tokens disallowed"
    else
        echo "${package}: FAILED to disallow tokens"
        failed+=("${package}")
    fi
    sleep 2
done

# 3. Revoke the old publish tokens. Only the key (an id, not the token) and name columns are read.
if ! listed="$(npm_cli token list --parseable)"; then
    echo "npm tokens: FAILED to list"
    failed+=("token list")
else
    keys="$(awk -F'\t' -v p="${TOKEN_NAME_PREFIX}" 'index($4, p) == 1 { print $1 }' <<<"${listed}")"
    # npm lists only the signed-in account's own tokens.
    [[ -n "${keys}" ]] || echo "npm tokens: none named ${TOKEN_NAME_PREFIX}* on ${user} (one on another account is still blocked by step 2)"
    for key in ${keys}; do
        name="$(awk -F'\t' -v k="${key}" '$1 == k { print $4 }' <<<"${listed}")"
        if npm_cli token revoke "${key}"; then
            echo "npm token ${name}: revoked"
        else
            echo "npm token ${name}: FAILED to revoke"
            failed+=("${name}")
        fi
    done
fi

if [[ ${#failed[@]} -eq 0 ]]; then
    echo "PASS: NPM_TOKEN gone, tokens disallowed on all ${#PACKAGES[@]} packages, ${user}'s ${TOKEN_NAME_PREFIX}* tokens revoked."
else
    echo "FAIL: ${failed[*]}. Run the script again."
    exit 1
fi
