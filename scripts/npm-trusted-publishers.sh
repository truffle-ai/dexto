#!/usr/bin/env bash
# Points every published package's npm Trusted Publisher at the release workflow and its GitHub
# environment (DEXTO-5355). Run by an npm owner, on their own machine, signed in to gh and npm:
#
#   bash scripts/npm-trusted-publishers.sh
#
# 1. Creates the `npm-publish` GitHub environment on truffle-ai/dexto, deployable from main only
#    (needs repo admin; re-running leaves it as is).
# 2. For each package: removes its existing Trusted Publishers (npm cannot edit one) and adds one
#    for truffle-ai/dexto, .github/workflows/changesets-publish.yml, environment npm-publish,
#    allowed to publish. Ends each package with one "<package>: set" or "FAILED" line.
#
# npm asks for two-factor authentication once, on the first package; tick "skip two-factor
# authentication for the next 5 minutes" and the rest go through. `npm trust` cannot grant
# dist-tag access: afterwards tick "Allow npm dist-tag" by hand on dexto and @dexto/core (npmjs.com,
# package Settings, Trusted publishing). A new entry stays "Pending validation" until a release
# publishes through it. Reads and prints no token.
set -uo pipefail

REPO="truffle-ai/dexto"
FILE="changesets-publish.yml"
ENVIRONMENT="npm-publish"
PACKAGES=(
    dexto
    @dexto/agent-config @dexto/agent-management @dexto/analytics @dexto/client-sdk
    @dexto/cloud-client @dexto/core @dexto/image-bundler @dexto/image-local
    @dexto/image-logger-agent @dexto/llm @dexto/registry @dexto/server @dexto/storage
    @dexto/tools-builtins @dexto/tools-filesystem @dexto/tools-lifecycle @dexto/tools-plan
    @dexto/tools-process @dexto/tools-scheduler @dexto/tools-todo @dexto/tui
)

gh api -X PUT "repos/${REPO}/environments/${ENVIRONMENT}" \
    -F 'deployment_branch_policy[protected_branches]=false' \
    -F 'deployment_branch_policy[custom_branch_policies]=true' >/dev/null ||
    { echo "FAIL: could not create the ${ENVIRONMENT} environment (needs repo admin)"; exit 1; }
branches="$(gh api "repos/${REPO}/environments/${ENVIRONMENT}/deployment-branch-policies" \
    --jq '[.branch_policies[] | "\(.type):\(.name)"] | join(" ")')" || exit 1
if [[ " ${branches} " != *" branch:main "* ]]; then
    gh api -X POST "repos/${REPO}/environments/${ENVIRONMENT}/deployment-branch-policies" \
        -f name=main -f type=branch >/dev/null || { echo "FAIL: could not limit ${ENVIRONMENT} to main"; exit 1; }
fi
echo "GitHub environment ${ENVIRONMENT}: deployable from main only."

# One pinned npm with `npm trust` (11.15.0 or later), installed to a temp folder so the npm on
# this machine is left alone.
npm_dir="$(mktemp -d)"
trap 'rm -rf "${npm_dir}"' EXIT
npm install --silent --prefix "${npm_dir}" npm@11.21.3 || { echo "FAIL: could not install npm 11.21.3"; exit 1; }
npm_cli() { "${npm_dir}/node_modules/.bin/npm" "$@"; }

if ! user="$(npm_cli whoami 2>/dev/null)"; then
    npm_cli login || { echo "FAIL: npm login did not finish"; exit 1; }
    user="$(npm_cli whoami)" || { echo "FAIL: still not signed in to npm"; exit 1; }
fi
echo "Signed in to npm as ${user}."

# Two-factor authentication first, on the terminal: the loop below reads `npm trust list` through
# $(...), where npm cannot wait for web two-factor approval and fails with EOTP (7 Dec run).
npm_cli trust list "${PACKAGES[0]}" --auth-type=web ||
    { echo "FAIL: npm two-factor authentication did not finish"; exit 1; }

failed=()
for package in "${PACKAGES[@]}"; do
    echo "== ${package}"
    # `npm trust list` prints an "id: <id>" line per entry (its --json output has no workflow
    # either). npm's output stays on the terminal so its two-factor link is always visible.
    if ! listed="$(npm_cli trust list "${package}" --no-color | tee /dev/stderr)"; then
        echo "${package}: FAILED to list its Trusted Publishers"
        failed+=("${package}")
        continue
    fi
    ids="$(sed -n 's/^id: *//p' <<<"${listed}")"
    revoked=0
    for id in ${ids}; do
        npm_cli trust revoke "${package}" --id "${id}" && revoked=$((revoked + 1))
        sleep 2
    done
    if npm_cli trust github "${package}" --repo "${REPO}" --file "${FILE}" --env "${ENVIRONMENT}" \
        --allow-publish --yes; then
        echo "${package}: set (environment ${ENVIRONMENT}; removed ${revoked} old)"
    else
        echo "${package}: FAILED to add (removed ${revoked} old)"
        failed+=("${package}")
    fi
    sleep 2
done

if [[ ${#failed[@]} -eq 0 ]]; then
    echo "PASS: all ${#PACKAGES[@]} packages trust ${REPO} ${FILE} in environment ${ENVIRONMENT}."
    echo "Now tick \"Allow npm dist-tag\" on dexto and @dexto/core."
else
    echo "FAIL: ${failed[*]}. Run the script again; it replaces each package's entry."
    exit 1
fi
