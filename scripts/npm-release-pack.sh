#!/usr/bin/env bash
# Builds and packs every package the npm release would publish (DEXTO-5398).
#
#   NPM_RELEASE_DIR=<dir> bash scripts/npm-release-pack.sh [--all]
#
# changesets-publish.yml runs this as the changesets/action publish command of its `release` job,
# which has no `id-token`, so no install or build script can mint an npm publish token. The
# `publish` job then publishes the tarballs with scripts/npm-release-publish.sh.
#
# It picks packages the way `changeset publish` (@changesets/cli 2.31) does: every workspace
# package that is not private and whose version is not on npm yet, with dist-tag `latest`, or in
# pre mode (.changeset/pre.json) the pre tag, except `latest` for a package whose every published
# version is a prerelease under that tag. With --all it packs every public package without asking
# npm (the pull-request check). When nothing is to be published it builds nothing.
#
# Output in NPM_RELEASE_DIR: one `pnpm pack` tarball per package (workspace: and catalog: ranges
# resolved, as `pnpm publish` does), release.jsonl with {name, version, tag, file} per tarball, and
# SHA256SUMS. The directory is left empty when nothing is to be published.
set -euo pipefail

dir="${NPM_RELEASE_DIR:?set NPM_RELEASE_DIR to the output directory}"
all=false
[[ "${1:-}" == --all ]] && all=true

rm -rf "${dir}"
mkdir -p "${dir}"
work="$(mktemp -d)"
trap 'rm -rf "${work}"' EXIT

pre_tag=""
[[ -f .changeset/pre.json ]] && pre_tag="$(jq -r .tag .changeset/pre.json)"

# Prints the package's published versions as a JSON array, [] when it was never published.
# Read anonymously, as the other release jobs do.
published_versions() {
    local out
    if out="$(NPM_CONFIG_USERCONFIG=/dev/null npm view "$1" versions --json 2>"${work}/view.err")"; then
        jq -c 'if type == "array" then . else [.] end' <<<"${out}"
    elif grep -q E404 - "${work}/view.err" <<<"${out}"; then
        echo '[]'
    else
        cat "${work}/view.err" >&2
        echo "::error::npm view $1 failed" >&2
        return 1
    fi
}

plan="${work}/plan.jsonl"
: >"${plan}"
while read -r path; do
    manifest="${path}/package.json"
    [[ "$(jq -r '.private // false' "${manifest}")" == true ]] && continue
    name="$(jq -r .name "${manifest}")"
    version="$(jq -r .version "${manifest}")"
    tag="${pre_tag:-latest}"
    if [[ "${all}" == false ]]; then
        versions="$(published_versions "${name}")"
        if jq -e --arg v "${version}" 'index($v) != null' <<<"${versions}" >/dev/null; then
            echo "${name}@${version} is already on npm."
            continue
        fi
        if [[ -n "${pre_tag}" ]] && jq -e --arg tag "${pre_tag}" \
            'length > 0 and all(.[]; (split("+")[0] | split("-")[1:] | join("-") | split(".")[0]) == $tag)' \
            <<<"${versions}" >/dev/null; then
            tag=latest
        fi
    fi
    echo "${name}@${version} will be published under ${tag}."
    jq -nc --arg name "${name}" --arg version "${version}" --arg tag "${tag}" --arg path "${path}" \
        '{name: $name, version: $version, tag: $tag, path: $path}' >>"${plan}"
done < <(pnpm -r ls --depth -1 --json | jq -r '.[].path')

if [[ ! -s "${plan}" ]]; then
    echo "No unpublished packages; nothing to build or pack."
    exit 0
fi

pnpm -w build

manifest_out="${dir}/release.jsonl"
while read -r entry; do
    path="$(jq -r .path <<<"${entry}")"
    rm -rf "${work}/pack"
    mkdir "${work}/pack"
    pnpm --dir "${path}" pack --pack-destination "${work}/pack" >/dev/null
    tarballs=("${work}/pack"/*.tgz)
    [[ ${#tarballs[@]} -eq 1 ]] || { echo "::error::pnpm pack in ${path} made ${#tarballs[@]} tarballs" >&2; exit 1; }
    file="$(basename "${tarballs[0]}")"
    mv "${tarballs[0]}" "${dir}/${file}"
    jq -c --arg file "${file}" '{name, version, tag, file: $file}' <<<"${entry}" >>"${manifest_out}"
    echo "Packed ${file}."
done <"${plan}"

(cd "${dir}" && sha256sum -- *.tgz release.jsonl >SHA256SUMS)
