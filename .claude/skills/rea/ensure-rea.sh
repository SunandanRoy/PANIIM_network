#!/usr/bin/env bash
# Make sure the `rea` CLI (built from SunandanRoy/rea-test) is installed and
# registered as a Claude Code MCP server. Safe to run repeatedly.
set -euo pipefail

REPO_URL="https://github.com/SunandanRoy/rea-test"
REA_DIR="${REA_DIR:-$HOME/.local/share/rea-test}"
# Reuse an existing checkout from an earlier session if present.
[ -f /home/user/sunandanroy/rea-test/scripts/rea.mjs ] && [ ! -d "$REA_DIR" ] && REA_DIR=/home/user/sunandanroy/rea-test

if [ ! -f "$REA_DIR/scripts/rea.mjs" ]; then
  echo "[rea] cloning $REPO_URL -> $REA_DIR"
  mkdir -p "$(dirname "$REA_DIR")"
  GIT_LFS_SKIP_SMUDGE=1 git clone --depth 1 "$REPO_URL" "$REA_DIR"
fi

if [ ! -d "$REA_DIR/dist" ]; then
  echo "[rea] installing dependencies and building (about a minute)"
  (cd "$REA_DIR" && npm ci --no-audit --no-fund >/dev/null && npm run build >/dev/null)
fi

BIN_DIR="$HOME/.local/bin"
mkdir -p "$BIN_DIR"
ln -sf "$REA_DIR/scripts/rea.mjs" "$BIN_DIR/rea"
if [ -w /usr/local/bin ]; then ln -sf "$REA_DIR/scripts/rea.mjs" /usr/local/bin/rea; fi

if command -v claude >/dev/null && ! claude mcp get rea >/dev/null 2>&1; then
  claude mcp add --scope user rea -- node "$REA_DIR/scripts/rea.mjs" mcp >/dev/null
  echo "[rea] registered MCP server 'rea' (loads in the next Claude Code session)"
fi

echo "[rea] ready: $("$REA_DIR/scripts/rea.mjs" --version) at $REA_DIR"
echo "[rea] full guide: $REA_DIR/skills/reverse-engineer-anything/SKILL.md"
