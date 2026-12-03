#!/usr/bin/env bash
# Vercel "Ignored Build Step" (wired up via ignoreCommand in vercel.json).
#
# Exit 0 = SKIP the build, exit 1 = BUILD. Vercel's convention, not ours.
#
# Skips a deploy only when every file changed since the branch's last
# successful deployment is on the short list below - files the website never
# reads. Anything else, or any doubt at all, builds. Getting this wrong in the
# skip direction means a real site change silently never deploys, so:
#   - keep the list short and obvious; never add app/, lib/, components/,
#     public/, package*.json, next.config.*, vercel.json or this script;
#   - compare against VERCEL_GIT_PREVIOUS_SHA (last successful deploy for the
#     branch), NOT HEAD^: a push of several commits whose LAST one is docs-only
#     would otherwise skip the site changes before it.
#
# GitHub CI (typecheck, lint, tests) still runs on every push regardless.

SKIP_PATHS=(
  ':(exclude)docs'
  ':(exclude,glob)**/*.md'
  ':(exclude)scripts/c25k_promo.py'
)

prev="${VERCEL_GIT_PREVIOUS_SHA:-}"

if [ -z "$prev" ]; then
  echo "No previous deployment for this branch - building."
  exit 1
fi

# Vercel clones shallowly; if the previous deploy's commit is not in the
# clone, try to fetch it, and build if that fails.
if ! git cat-file -e "${prev}^{commit}" 2>/dev/null; then
  git fetch --quiet --depth=1 origin "$prev" 2>/dev/null || true
fi
if ! git cat-file -e "${prev}^{commit}" 2>/dev/null; then
  echo "Previous deploy commit $prev not available - building."
  exit 1
fi

changed=$(git diff --name-only "$prev" HEAD -- . "${SKIP_PATHS[@]}")
status=$?
if [ $status -ne 0 ]; then
  echo "git diff failed - building."
  exit 1
fi

if [ -z "$changed" ]; then
  echo "Only docs / promo-script files changed since $prev - skipping build."
  git diff --name-only "$prev" HEAD
  exit 0
fi

echo "Site files changed since $prev - building:"
echo "$changed"
exit 1
