#!/usr/bin/env bash
# Backport only the Node startup fix to the last 2.18.x release.
set -euo pipefail

out=$(realpath "${1:?absolute output directory}")
mkdir -p "$out"
base=695022e992d9e327d6b221038e4540bb2943382e # dexto@2.18.0
fix=c63eadece9fd28ca9121ffd060705f7e278edf0c # PR #1483
scratch=$(mktemp -d)
repo=$(git rev-parse --show-toplevel)
checkout="$scratch/source"
cleanup() {
    git -C "$repo" worktree remove --force "$checkout" 2>/dev/null || true
    rm -rf "$scratch"
}
trap cleanup EXIT

git -C "$repo" worktree add --detach "$checkout" "$base"
git -C "$repo" diff "$fix^" "$fix" -- \
    .changeset/cli-node-version-check.md packages/cli/package.json packages/cli/src/index.ts \
    | git -C "$checkout" apply --index
cd "$checkout"
pnpm install --frozen-lockfile
pnpm -w changeset version
version=$(node -p 'require("./packages/cli/package.json").version')
[[ "$version" == 2.18.1 ]]
pnpm run build
pnpm -C packages/cli pack --pack-destination "$out"

cd "$scratch"
export HOME="$scratch/home" DEXTO_LLM_REGISTRY_DISABLE_FETCH=1
mkdir -p "$HOME"
npm install -g --engine-strict --no-audit --no-fund --prefix "$scratch/global" "$out/dexto-2.18.1.tgz"
cli="$scratch/global/bin/dexto"
[[ "$("$cli" --version)" == 2.18.1 ]]
status=0
output=$("$cli" login --api-key not-a-real-key --org smoke 2>&1) || status=$?
[[ "$status" == 2 ]]
grep -Fq 'An API key acts as itself' <<< "$output"
