#!/usr/bin/env bash
set -euo pipefail

stable_tag='^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'
if [[ ( "$GITHUB_EVENT_NAME" != workflow_dispatch || -n "$TRIGGERED_TAG" ) && ! "$TRIGGERED_TAG" =~ $stable_tag ]]; then
  echo "::error::${TRIGGERED_TAG} is not a strict stable Headlamp release tag."
  exit 1
fi

# A successful build may have finished after a newer stable release.
tags=$(git tag --list --sort=-version:refname 'v*')
while read -r tag; do
  [[ "$tag" =~ $stable_tag ]] || continue
  if [[ -n "$TRIGGERED_TAG" && "$TRIGGERED_TAG" != "$tag" ]]; then
    echo "Skipping ${TRIGGERED_TAG}; the newest stable tag is ${tag}."
    exit 0
  fi
  if [[ "${REQUIRE_PUBLISHED:-false}" == true ]]; then
    latest=$(gh api "repos/$GITHUB_REPOSITORY/releases/latest" --jq '.tag_name')
    if [[ "$latest" != "$tag" ]]; then
      echo "Skipping $tag; GitHub's latest published release is $latest."
      exit 0
    fi
  fi
  echo "tag=$tag" >> "$GITHUB_OUTPUT"
  exit 0
done <<< "$tags"

echo "::error::No stable Headlamp tags found."
exit 1
