#!/usr/bin/env bash
# Local validator in WSL with the devnet-flavoured Airloft program preloaded.
export PATH=$HOME/.local/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH
REPO="${REPO:-$(cd "$(dirname "$0")/.." && pwd)}"
# extra arguments go to the validator, e.g. --gossip-port 8020 --dynamic-port-range 8021-8060 when port 8000 is taken
cp "$REPO/chain/artifacts/airloft-devnet.so" /tmp/airloft.so
cd /tmp && solana-test-validator --reset --quiet --ledger /tmp/airloft-ledger \
  --bpf-program CDttbzCPTTYtUZ5yZMoPinfKuTzUTodxmsbFUN9WwRmx /tmp/airloft.so "$@"
