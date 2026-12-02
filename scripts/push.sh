#!/usr/bin/env bash
# ProjectHandoff — stage, commit and push ONLY the app paths.
#
# Works in both layouts:
#   * app at the repository root (flattened public repository)
#   * app nested under ProjectHandoff/ (development repository)
#
# Usage:
#   scripts/push.sh "commit message"
#
# Notes:
# - Never touches untracked scratch files outside the app.
# - Refuses to run if there is nothing staged to commit.
# - Never force-pushes; verifies the remote ref after pushing.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Nested layout: <repo>/ProjectHandoff/scripts/push.sh
if [[ -d "${SCRIPT_DIR}/../../ProjectHandoff" ]]; then
  REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
  APP_PREFIX="ProjectHandoff"
  APP_PATHS=("${APP_PREFIX}")
  STAGE_LABEL="ProjectHandoff/"
else
  # Flattened layout: <repo>/scripts/push.sh
  REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
  APP_PREFIX="."
  APP_PATHS=(backend frontend scripts tests docs README.md .env.example .gitignore)
  STAGE_LABEL="the app root"
fi

if [[ $# -lt 1 ]]; then
  echo "usage: $0 \"commit message\"" >&2
  exit 2
fi

MESSAGE="$1"
BRANCH="$(git -C "${REPO_ROOT}" rev-parse --abbrev-ref HEAD)"

cd "${REPO_ROOT}"
git add -- "${APP_PATHS[@]}"

if git diff --cached --quiet; then
  echo "nothing staged to commit under ${STAGE_LABEL} — aborting."
  exit 1
fi

git commit -m "${MESSAGE}"

# Push and verify the remote ref matches the pushed commit.
if git remote get-url origin >/dev/null 2>&1; then
  git push origin "${BRANCH}"
  LOCAL_SHA="$(git rev-parse HEAD)"
  REMOTE_SHA="$(git rev-parse "origin/${BRANCH}")"
  if [[ "${LOCAL_SHA}" == "${REMOTE_SHA}" ]]; then
    echo "push verified: origin/${BRANCH} @ ${LOCAL_SHA}"
  else
    echo "ERROR: remote ref origin/${BRANCH} (${REMOTE_SHA}) != local HEAD (${LOCAL_SHA})" >&2
    exit 1
  fi
else
  echo "no 'origin' remote configured — commit created locally only."
fi
