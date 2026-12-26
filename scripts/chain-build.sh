#!/usr/bin/env bash
# Build the Anchor program inside WSL (Linux FS for speed) and copy artifacts back into the repo.
# usage: bash scripts/chain-build.sh [devnet|mainnet]
set -euo pipefail
export PATH=$HOME/.local/bin:$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH
FLAVOR="${1:-devnet}"
REPO="${REPO:-$(cd "$(dirname "$0")/.." && pwd)}"
WORK="$HOME/airloft-chain"
mkdir -p "$WORK"
rsync -a --delete --exclude target --exclude .anchor "$REPO/chain/" "$WORK/"
mkdir -p "$WORK/target/deploy"
cp "$HOME/airlock-keys/program-lanes.json" "$WORK/target/deploy/airloft-keypair.json"
cd "$WORK"
if [ "$FLAVOR" = "devnet" ]; then
  anchor build -- --features devnet
else
  anchor build
fi
mkdir -p "$REPO/chain/artifacts"
cp target/deploy/airloft.so "$REPO/chain/artifacts/airloft-$FLAVOR.so"
cp target/idl/airloft.json "$REPO/chain/artifacts/airloft.idl.json"
[ -f target/types/airloft.ts ] && cp target/types/airloft.ts "$REPO/chain/artifacts/airloft.types.ts" || true
echo "BUILD OK ($FLAVOR)"
