#!/usr/bin/env bash
# Publishes the tarballs scripts/npm-release-pack.sh made (DEXTO-5398).
#
#   NPM_RELEASE_DIR=<dir> bash scripts/npm-publish-guard.sh bash scripts/npm-release-publish.sh
#
# changesets-publish.yml runs this as the changesets/action publish command of its `publish` job,
# the only job with `id-token: write`. It installs and builds nothing: each tarball goes to
# `npm publish` with --ignore-scripts, and npm exchanges the job's OIDC token for a publish token
# (trusted publishing). It checks SHA256SUMS and that every tarball is the package and version
# release.jsonl names first.
#
# It behaves as `changeset publish` does for the action: npm output goes to stderr, and stdout gets
# one "New tag: <name>@<version>" line per published package, and each gets the local annotated git
# tag `changeset publish` makes. From those lines changesets/action pushes
# the git tags, creates the GitHub releases and sets its published outputs. A version npm already
# has is skipped with a warning; any other failure fails the run after the other packages publish.
set -uo pipefail

dir="${NPM_RELEASE_DIR:?set NPM_RELEASE_DIR to the directory npm-release-pack.sh wrote}"

(cd "${dir}" && sha256sum --quiet --check SHA256SUMS) >&2 || { echo "::error::tarball checksums do not match SHA256SUMS" >&2; exit 1; }

failed=0
while read -r entry; do
    name="$(jq -r .name <<<"${entry}")"
    version="$(jq -r .version <<<"${entry}")"
    tag="$(jq -r .tag <<<"${entry}")"
    tarball="${dir}/$(jq -r .file <<<"${entry}")"

    packed="$(tar -xzOf "${tarball}" package/package.json | jq -r '"\(.name)@\(.version)"')"
    if [[ "${packed}" != "${name}@${version}" ]]; then
        echo "::error::${tarball} holds ${packed}, not ${name}@${version}" >&2
        failed=1
        continue
    fi

    echo "Publishing ${name}@${version} under ${tag}." >&2
    output="$(npm publish "${tarball}" --access public --tag "${tag}" --ignore-scripts 2>&1)"
    status=$?
    printf '%s\n' "${output}" >&2
    if [[ ${status} -eq 0 ]]; then
        # The annotated tag `changeset publish` makes (@changesets/git); changesets/action pushes it.
        if git tag "${name}@${version}" -m "${name}@${version}" >&2; then
            echo "New tag: ${name}@${version}"
        else
            echo "::error::${name}@${version} is published, but git tag ${name}@${version} failed." >&2
            failed=1
        fi
    elif grep -q "cannot publish over the previously published version" <<<"${output}"; then
        echo "::warning::${name}@${version} is already on npm; skipped." >&2
    else
        echo "::error::npm publish ${name}@${version} failed." >&2
        failed=1
    fi
done <"${dir}/release.jsonl"

exit "${failed}"
