#!/usr/bin/env bash
# Fails loudly when a package that must publish through npm trusted publishing went out with the
# NPM_TOKEN fallback instead (DEXTO-4672).
#
#   PUBLISHED_PACKAGES='<changesets publishedPackages JSON>' bash scripts/npm-check-trusted-publish.sh <package...>
#
# The release job publishes with OIDC where a package has a Trusted Publisher and with NPM_TOKEN
# otherwise: npm tries the OIDC exchange first and quietly keeps the token when the exchange fails.
# So a Trusted Publisher that does not match the workflow never shows up as a failed publish. npm
# records a trusted publish as `_npmUser.trustedPublisher.id: github`; this checks that field for
# each named package this run published (packages it did not publish are skipped). The registry can
# take a minute to show a new version, so it retries.
set -uo pipefail

RETRIES="${TRUSTED_PUBLISH_RETRIES:-10}"
WAIT_SECONDS="${TRUSTED_PUBLISH_WAIT:-30}"

if [[ $# -eq 0 ]]; then
    echo "usage: PUBLISHED_PACKAGES=<json> npm-check-trusted-publish.sh <package...>" >&2
    exit 2
fi

if ! jq -e 'type == "array"' <<<"${PUBLISHED_PACKAGES:-}" >/dev/null 2>&1; then
    echo "::error title=bad publishedPackages::PUBLISHED_PACKAGES is not a JSON array of {name, version}" >&2
    exit 1
fi

failures=0
for package in "$@"; do
    version="$(jq -r --arg name "${package}" '.[] | select(.name == $name) | .version' <<<"${PUBLISHED_PACKAGES}")"
    if [[ -z "${version}" ]]; then
        echo "${package}: not published in this run, skipped."
        continue
    fi

    # The publisher id is empty for a token publish; the version is empty until the registry shows it.
    publisher="" visible=""
    for ((attempt = 1; attempt <= RETRIES; attempt++)); do
        # Version first: once it is visible, the publisher read after it sees the same version.
        visible="$(npm view "${package}@${version}" version --registry https://registry.npmjs.org 2>/dev/null)"
        publisher="$(npm view "${package}@${version}" _npmUser.trustedPublisher.id --registry https://registry.npmjs.org 2>/dev/null)"
        [[ -n "${publisher}" ]] && break
        ((attempt < RETRIES)) && sleep "${WAIT_SECONDS}"
    done

    if [[ "${publisher}" == github ]]; then
        echo "${package}@${version}: published through trusted publishing (OIDC)."
        continue
    fi
    if [[ -z "${visible}" ]]; then
        message="${package}@${version} is not on npm after ${RETRIES} tries, so trusted publishing could not be checked, see DEXTO-4672"
    else
        message="${package}@${version} was published with NPM_TOKEN, not trusted publishing: its Trusted Publisher on npmjs.com does not match (repo truffle-ai/dexto, workflow changesets-publish.yml, environment npm-publish), see DEXTO-4672"
    fi
    echo "::error title=npm trusted publishing not used::${message}" >&2
    echo "${message}" >&2
    failures=$((failures + 1))
done

exit $((failures > 0 ? 1 : 0))
