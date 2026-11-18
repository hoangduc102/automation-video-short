#!/usr/bin/env bash
# Prerequisite P1 (ticket 03, ADR-0008 §4): build the arm64 image and run the walking
# skeleton on mock data inside it. Exit 0 means one scene was rendered and encoded.
#
#   deploy/smoke-arm64.sh        # Node 24 (the image the plan ships)
#   deploy/smoke-arm64.sh 26     # forward check against Node 26
#
# On Oracle A1 this builds natively; on an amd64 machine Docker emulates arm64 with QEMU
# (slow, and render times there mean nothing: only A1 numbers count, ADR-0008).
set -euo pipefail

node_version="${1:-24}"
tag="shorts-smoke:node${node_version}-arm64"
cd "$(dirname "$0")/.."

docker buildx build --platform linux/arm64 --build-arg "NODE_VERSION=${node_version}" --tag "$tag" --load .
# shm_size matches the planned compose file (plan §4).
docker run --rm --platform linux/arm64 --shm-size=2g "$tag" smoke
