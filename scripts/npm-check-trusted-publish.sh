#!/usr/bin/env bash
# Verifies that packages published in this run went out through npm trusted publishing (DEXTO-4672).
#
#   PUBLISHED_PACKAGES='<changesets publishedPackages JSON>' bash scripts/npm-check-trusted-publish.sh <package...>
#
# npm records a trusted publish as `_npmUser.trustedPublisher.id: github`. Registry metadata can
# take minutes to show a new version, so allow ten attempts with up to 60 seconds between reads.
set -uo pipefail

retry_delays=(0 5 10 20 40 60 60 60 60 60)

npm_view() {
    NPM_CONFIG_USERCONFIG=/dev/null npm view "$@" --registry https://registry.npmjs.org \
        --prefer-online --fetch-retries=0 --fetch-timeout=10000 2>/dev/null
}

check_published_package() {
    local package="$1" version="$2" publisher="" visible="" delay message
    # Keep retrying while the version or its publisher metadata is missing.
    for delay in "${retry_delays[@]}"; do
        ((delay == 0)) || sleep "${delay}"
        if [[ "$(npm_view "${package}@${version}" version)" != "${version}" ]]; then
            continue
        fi
        visible="${version}"
        publisher="$(npm_view "${package}@${version}" _npmUser.trustedPublisher.id)"
        [[ -n "${publisher}" ]] && break
    done

    if [[ "${publisher}" == github ]]; then
        echo "${package}@${version}: published through trusted publishing (OIDC)."
        return 0
    fi
    if [[ -z "${visible}" ]]; then
        message="${package}@${version} is not on npm after ${#retry_delays[@]} tries, so trusted publishing could not be checked, see DEXTO-4672"
    else
        message="${package}@${version} was published with NPM_TOKEN, not trusted publishing: its Trusted Publisher on npmjs.com does not match (repo truffle-ai/dexto, workflow changesets-publish.yml, environment npm-publish), see DEXTO-4672"
    fi
    echo "::error title=npm trusted publishing not used::${message}" >&2
    echo "${message}" >&2
    return 1
}

if [[ $# -eq 0 ]]; then
    echo "usage: PUBLISHED_PACKAGES=<json> npm-check-trusted-publish.sh <package...>" >&2
    exit 2
fi

if ! jq -e 'type == "array"' <<<"${PUBLISHED_PACKAGES:-}" >/dev/null 2>&1; then
    echo "::error title=bad publishedPackages::PUBLISHED_PACKAGES is not a JSON array of {name, version}" >&2
    exit 1
fi

# Give each published package a retry window within the same job timeout.
check_pids=()
for package in "$@"; do
    version="$(jq -r --arg name "${package}" '.[] | select(.name == $name) | .version' <<<"${PUBLISHED_PACKAGES}")"
    if [[ -z "${version}" ]]; then
        echo "${package}: not published in this run, skipped."
        continue
    fi
    check_published_package "${package}" "${version}" &
    check_pids+=("$!")
done

failed=0
for pid in "${check_pids[@]}"; do
    wait "${pid}" || failed=1
done
exit "${failed}"
