#!/usr/bin/env sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
DEST_ROOT="$HOME/.gemini/config/plugins/my-rules"
DATA_RULES="$HOME/.gemini/antigravity/plugin_data/my-rules/rules.json"
EXISTING_AGENTS="$DEST_ROOT/rules/AGENTS.md"

find_uv() {
  if command -v uv >/dev/null 2>&1; then
    command -v uv
    return 0
  fi
  for p in "$HOME/.local/bin/uv" "$HOME/.cargo/bin/uv" "/opt/homebrew/bin/uv" "/usr/local/bin/uv"; do
    if [ -x "$p" ]; then
      printf '%s\n' "$p"
      return 0
    fi
  done
  return 1
}

UV_BIN=""
if ! UV_BIN=$(find_uv); then
  if command -v python3 >/dev/null 2>&1; then
    echo "未检测到 uv，正在尝试通过 python3 -m pip install --user uv 安装..."
    python3 -m pip install --user uv || true
    UV_BIN=$(find_uv || true)
  fi
fi

if [ -z "$UV_BIN" ]; then
  echo "未找到 uv，请先参考 https://docs.astral.sh/uv/ 安装 uv 后重试。" >&2
  exit 1
fi

TMP_AGENTS=""
if [ -f "$DATA_RULES" ] && [ -f "$EXISTING_AGENTS" ]; then
  TMP_AGENTS=$(mktemp)
  cp "$EXISTING_AGENTS" "$TMP_AGENTS"
fi

mkdir -p "$DEST_ROOT/assets" "$DEST_ROOT/rules" "$DEST_ROOT/server" "$DEST_ROOT/ui/dist"
cp "$SCRIPT_DIR/plugin.json" "$DEST_ROOT/plugin.json"
cp "$SCRIPT_DIR/mcp_config.json" "$DEST_ROOT/mcp_config.json"
[ -f "$SCRIPT_DIR/README.md" ] && cp "$SCRIPT_DIR/README.md" "$DEST_ROOT/README.md"
[ -f "$SCRIPT_DIR/LICENSE" ] && cp "$SCRIPT_DIR/LICENSE" "$DEST_ROOT/LICENSE"
cp "$SCRIPT_DIR/assets/logo.svg" "$DEST_ROOT/assets/logo.svg"
cp "$SCRIPT_DIR/rules/AGENTS.md" "$DEST_ROOT/rules/AGENTS.md"
cp "$SCRIPT_DIR/server/pyproject.toml" "$DEST_ROOT/server/pyproject.toml"
cp "$SCRIPT_DIR/server/uv.lock" "$DEST_ROOT/server/uv.lock"
cp "$SCRIPT_DIR/server/server.py" "$DEST_ROOT/server/server.py"
cp "$SCRIPT_DIR/ui/dist/app.html" "$DEST_ROOT/ui/dist/app.html"

if [ -n "$TMP_AGENTS" ]; then
  cp "$TMP_AGENTS" "$EXISTING_AGENTS"
  rm -f "$TMP_AGENTS"
  echo "已检测到已有个人规则数据，保留原有 rules/AGENTS.md。"
fi

echo "正在同步 Python 依赖..."
"$UV_BIN" --directory "$DEST_ROOT/server" sync

echo ""
echo "安装完成！插件目录：$DEST_ROOT"
echo "请重启 Antigravity（或在「自定义」页面禁用后再启用「我的个人规则」）使其生效。"
