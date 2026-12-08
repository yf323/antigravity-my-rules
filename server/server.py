"""Personal Rules MCP Server & App backend for Antigravity."""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import re
import sys
import tempfile
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from mcp import types
from mcp.server.mcpserver import MCPServer

logging.basicConfig(
    level=logging.INFO,
    stream=sys.stderr,
    format="%(asctime)s [my-rules] %(levelname)s %(message)s",
)
logger = logging.getLogger("my-rules")

PLUGIN_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_HTML_PATH = PLUGIN_ROOT / "ui" / "dist" / "app.html"
DEFAULT_AGENTS_PATH = PLUGIN_ROOT / "rules" / "AGENTS.md"
DEFAULT_DATA_DIR = Path.home() / ".gemini" / "antigravity" / "plugin_data" / "my-rules"
APP_URI = "ui://my-rules/app.html"

PANE_META = {
    "ui": {"resourceUri": APP_URI},
    "com.google.antigravity/ui": {
        "entrypoints": [
            {"type": "aux_pane", "title": "个人规则"},
            {"type": "global", "title": "个人规则"},
        ]
    },
}

APP_ONLY_META = {"ui": {"visibility": ["app"]}}

DEFAULT_RULES = [
    {
        "id": "rule-plan-first",
        "title": "先给方案，确认后再动手",
        "content": "每次执行实际修改、安装、写入或运行会改变状态的操作前，必须先给出清晰的执行方案并与用户讨论清楚；等待用户明确说出“开始干活”（或明确确认同意执行）之后，才能开始动手。",
        "enabled": True,
    },
    {
        "id": "rule-system-confirm",
        "title": "修改或删除系统文件前必须征得同意",
        "content": "凡涉及修改或删除操作系统文件、系统级配置或系统目录中的文件时，必须先向用户说明具体文件路径、改动内容与影响，获得明确同意后才能执行。",
        "enabled": True,
    },
    {
        "id": "rule-code-style",
        "title": "遵循原有代码风格与注释规范",
        "content": "编写或修改代码时，必须先阅读周边原有代码，保持命名习惯、缩进格式、架构风格以及注释语言/风格与现有代码库一致，不做无关的大范围格式化改动。",
        "enabled": True,
    },
]

_RULE_BOLD_RE = re.compile(r"^\s*\d+\.\s+\*\*(.+?)\*\*\s*[：:]\s*(.+)$")
_RULE_PLAIN_RE = re.compile(r"^\s*\d+\.\s+(.+)$")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _atomic_write_text(path: Path, text: str) -> None:
    """Atomically write UTF-8 text with LF newlines to target path."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
        os.replace(tmp_path, path)
    finally:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass


def _parse_agents_markdown(md: str) -> list[dict[str, Any]]:
    """Parse numbered rules from an existing AGENTS.md file."""
    rules: list[dict[str, Any]] = []
    current: Optional[dict[str, Any]] = None

    for raw_line in md.splitlines():
        line = raw_line.rstrip()
        bold_match = _RULE_BOLD_RE.match(line)
        if bold_match:
            if current is not None:
                rules.append(current)
            current = {
                "id": f"rule-{uuid.uuid4().hex[:8]}",
                "title": bold_match.group(1).strip(),
                "content": bold_match.group(2).strip(),
                "enabled": True,
            }
            continue

        plain_match = _RULE_PLAIN_RE.match(line)
        if plain_match:
            if current is not None:
                rules.append(current)
            current = {
                "id": f"rule-{uuid.uuid4().hex[:8]}",
                "title": "",
                "content": plain_match.group(1).strip(),
                "enabled": True,
            }
            continue

        if current is not None and line.strip():
            current["content"] = f"{current['content']}\n{line.strip()}"

    if current is not None:
        rules.append(current)

    return rules


def render_agents_markdown(state: dict[str, Any]) -> str:
    """Render currently enabled rules into AGENTS.md format."""
    if not state.get("enabled", True):
        return ""

    active_rules = [r for r in state.get("rules", []) if r.get("enabled", True)]
    if not active_rules:
        return ""

    lines = [
        "# 个人工作规则",
        "",
        "在执行任何任务时，必须优先遵守以下规则：",
        "",
    ]
    for idx, rule in enumerate(active_rules, start=1):
        title = str(rule.get("title") or "").strip()
        raw_content = str(rule.get("content") or "").strip()
        content_lines = [part.strip() for part in raw_content.splitlines() if part.strip()]
        normalized_content = "\n   ".join(content_lines) if content_lines else ""

        if title and normalized_content:
            lines.append(f"{idx}. **{title}**：{normalized_content}")
        elif title:
            lines.append(f"{idx}. **{title}**")
        else:
            lines.append(f"{idx}. {normalized_content}")

    return "\n".join(lines) + "\n"


class RulesStore:
    """Thread-safe persistence store for rules.json and synced AGENTS.md."""

    def __init__(self, data_dir: Path, agents_path: Path) -> None:
        self.data_dir = data_dir
        self.rules_file = data_dir / "rules.json"
        self.agents_path = agents_path
        self._lock = threading.Lock()

    def _normalize_rule(self, item: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": str(item.get("id") or f"rule-{uuid.uuid4().hex[:8]}"),
            "title": str(item.get("title") or "").strip(),
            "content": str(item.get("content") or "").strip(),
            "enabled": bool(item.get("enabled", True)),
        }

    def _load_state_unlocked(self) -> dict[str, Any]:
        if self.rules_file.exists():
            try:
                raw = json.loads(self.rules_file.read_text(encoding="utf-8"))
                if isinstance(raw, dict) and isinstance(raw.get("rules"), list):
                    return {
                        "enabled": bool(raw.get("enabled", True)),
                        "rules": [
                            self._normalize_rule(item)
                            for item in raw["rules"]
                            if isinstance(item, dict)
                        ],
                        "updatedAt": str(raw.get("updatedAt") or _now_iso()),
                    }
            except (OSError, json.JSONDecodeError) as exc:
                logger.warning("Failed reading rules.json, falling back to AGENTS.md: %s", exc)

        initial_rules: list[dict[str, Any]] = []
        if self.agents_path.exists():
            try:
                parsed = _parse_agents_markdown(self.agents_path.read_text(encoding="utf-8"))
                if parsed:
                    initial_rules = parsed
            except OSError as exc:
                logger.warning("Failed reading AGENTS.md during bootstrap: %s", exc)

        if not initial_rules:
            initial_rules = [dict(r) for r in DEFAULT_RULES]

        state = {
            "enabled": True,
            "rules": initial_rules,
            "updatedAt": _now_iso(),
        }
        self._save_and_sync_unlocked(state)
        return state

    def _save_and_sync_unlocked(self, state: dict[str, Any]) -> None:
        state["updatedAt"] = _now_iso()
        _atomic_write_text(
            self.rules_file,
            json.dumps(state, ensure_ascii=False, indent=2) + "\n",
        )
        _atomic_write_text(self.agents_path, render_agents_markdown(state))

    def _build_snapshot(self, state: dict[str, Any], notice: str = "") -> dict[str, Any]:
        rules = state.get("rules", [])
        global_enabled = bool(state.get("enabled", True))
        active_count = sum(1 for r in rules if r.get("enabled", True)) if global_enabled else 0
        return {
            "ok": True,
            "enabled": global_enabled,
            "rules": rules,
            "activeCount": active_count,
            "totalCount": len(rules),
            "agentsMarkdown": render_agents_markdown(state),
            "agentsPath": str(self.agents_path),
            "updatedAt": state.get("updatedAt") or _now_iso(),
            "notice": notice,
        }

    def get_snapshot(self, notice: str = "") -> dict[str, Any]:
        with self._lock:
            state = self._load_state_unlocked()
            return self._build_snapshot(state, notice=notice)

    def set_global_enabled(self, enabled: bool) -> dict[str, Any]:
        with self._lock:
            state = self._load_state_unlocked()
            state["enabled"] = bool(enabled)
            self._save_and_sync_unlocked(state)
            msg = "已开启全部个人规则（下一轮对话生效）" if state["enabled"] else "已暂停全部个人规则（下一轮对话生效）"
            return self._build_snapshot(state, notice=msg)

    def add_rule(self, title: str, content: str, enabled: bool = True) -> dict[str, Any]:
        clean_title = (title or "").strip()
        clean_content = (content or "").strip()
        if not clean_title and not clean_content:
            raise ValueError("规则标题和内容不能同时为空")

        with self._lock:
            state = self._load_state_unlocked()
            state["rules"].append(
                {
                    "id": f"rule-{uuid.uuid4().hex[:8]}",
                    "title": clean_title,
                    "content": clean_content,
                    "enabled": bool(enabled),
                }
            )
            self._save_and_sync_unlocked(state)
            return self._build_snapshot(state, notice="已新增规则并同步生效")

    def update_rule(
        self,
        rule_id: str,
        title: str,
        content: str,
        enabled: Optional[bool] = None,
    ) -> dict[str, Any]:
        clean_title = (title or "").strip()
        clean_content = (content or "").strip()
        if not clean_title and not clean_content:
            raise ValueError("规则标题和内容不能同时为空")

        with self._lock:
            state = self._load_state_unlocked()
            target = next((r for r in state["rules"] if r["id"] == rule_id), None)
            if target is None:
                raise ValueError(f"未找到规则：{rule_id}")
            target["title"] = clean_title
            target["content"] = clean_content
            if enabled is not None:
                target["enabled"] = bool(enabled)
            self._save_and_sync_unlocked(state)
            return self._build_snapshot(state, notice="已保存规则修改并同步生效")

    def toggle_rule(self, rule_id: str, enabled: bool) -> dict[str, Any]:
        with self._lock:
            state = self._load_state_unlocked()
            target = next((r for r in state["rules"] if r["id"] == rule_id), None)
            if target is None:
                raise ValueError(f"未找到规则：{rule_id}")
            target["enabled"] = bool(enabled)
            self._save_and_sync_unlocked(state)
            label = target.get("title") or "该规则"
            msg = f"已启用「{label}」" if target["enabled"] else f"已停用「{label}」"
            return self._build_snapshot(state, notice=msg)

    def delete_rule(self, rule_id: str) -> dict[str, Any]:
        with self._lock:
            state = self._load_state_unlocked()
            idx = next((i for i, r in enumerate(state["rules"]) if r["id"] == rule_id), -1)
            if idx < 0:
                raise ValueError(f"未找到规则：{rule_id}")
            removed = state["rules"].pop(idx)
            self._save_and_sync_unlocked(state)
            label = removed.get("title") or "该规则"
            return self._build_snapshot(state, notice=f"已删除「{label}」")

    def move_rule(self, rule_id: str, direction: str) -> dict[str, Any]:
        if direction not in ("up", "down"):
            raise ValueError("排序方向仅支持 up 或 down")

        with self._lock:
            state = self._load_state_unlocked()
            rules = state["rules"]
            idx = next((i for i, r in enumerate(rules) if r["id"] == rule_id), -1)
            if idx < 0:
                raise ValueError(f"未找到规则：{rule_id}")

            swap_idx = idx - 1 if direction == "up" else idx + 1
            if 0 <= swap_idx < len(rules):
                rules[idx], rules[swap_idx] = rules[swap_idx], rules[idx]
                self._save_and_sync_unlocked(state)
                return self._build_snapshot(state, notice="已更新规则顺序")
            return self._build_snapshot(state)


mcp = MCPServer("my-rules")
_store: Optional[RulesStore] = None


def get_store() -> RulesStore:
    global _store
    if _store is None:
        data_dir = Path(os.environ.get("MY_RULES_DATA_DIR") or str(DEFAULT_DATA_DIR))
        agents_path = Path(os.environ.get("MY_RULES_AGENTS_PATH") or str(DEFAULT_AGENTS_PATH))
        _store = RulesStore(data_dir=data_dir, agents_path=agents_path)
    return _store


def _format_summary(snapshot: dict[str, Any]) -> str:
    status = "已开启" if snapshot.get("enabled") else "已暂停"
    return (
        f"个人规则状态：{status}（已启用 {snapshot.get('activeCount', 0)} / 共 {snapshot.get('totalCount', 0)} 条）。"
        f"规则文件：{snapshot.get('agentsPath')}"
    )


def _ok_result(snapshot: dict[str, Any]) -> types.CallToolResult:
    return types.CallToolResult(
        content=[types.TextContent(type="text", text=_format_summary(snapshot))],
        structuredContent=snapshot,
    )


def _error_result(message: str) -> types.CallToolResult:
    return types.CallToolResult(
        content=[types.TextContent(type="text", text=message)],
        structuredContent={"ok": False, "error": message},
        isError=True,
    )


@mcp.resource(
    APP_URI,
    name="个人规则管理面板",
    mime_type="text/html;profile=mcp-app",
    meta={"ui": {"prefersBorder": False}},
)
def app_html() -> str:
    html_path = Path(os.environ.get("MY_RULES_APP_HTML", str(DEFAULT_HTML_PATH)))
    if not html_path.exists():
        return "<html><body><p>Personal Rules UI bundle not found.</p></body></html>"
    return html_path.read_text(encoding="utf-8")


@mcp.tool(
    name="open_my_rules",
    title="个人规则",
    description="打开个人工作规则可视化管理面板，支持规则总开关、单条启停、点击修改、新增、删除与排序。",
    meta=PANE_META,
)
async def open_my_rules() -> types.CallToolResult:
    try:
        snapshot = await asyncio.to_thread(get_store().get_snapshot)
        return _ok_result(snapshot)
    except Exception as exc:
        return _error_result(f"读取规则失败：{exc}")


@mcp.tool(
    name="app_get_rules",
    title="Get Personal Rules",
    description="App-only tool to fetch current personal rules snapshot.",
    meta=APP_ONLY_META,
)
async def app_get_rules() -> types.CallToolResult:
    try:
        snapshot = await asyncio.to_thread(get_store().get_snapshot)
        return _ok_result(snapshot)
    except Exception as exc:
        return _error_result(f"读取规则失败：{exc}")


@mcp.tool(
    name="app_set_global_enabled",
    title="Set Global Rules Enabled",
    description="App-only tool to toggle all personal rules on or off.",
    meta=APP_ONLY_META,
)
async def app_set_global_enabled(enabled: bool) -> types.CallToolResult:
    try:
        snapshot = await asyncio.to_thread(get_store().set_global_enabled, enabled)
        return _ok_result(snapshot)
    except Exception as exc:
        return _error_result(f"切换总开关失败：{exc}")


@mcp.tool(
    name="app_add_rule",
    title="Add Personal Rule",
    description="App-only tool to add a new personal rule.",
    meta=APP_ONLY_META,
)
async def app_add_rule(title: str = "", content: str = "", enabled: bool = True) -> types.CallToolResult:
    try:
        snapshot = await asyncio.to_thread(get_store().add_rule, title, content, enabled)
        return _ok_result(snapshot)
    except Exception as exc:
        return _error_result(f"新增规则失败：{exc}")


@mcp.tool(
    name="app_update_rule",
    title="Update Personal Rule",
    description="App-only tool to edit an existing personal rule.",
    meta=APP_ONLY_META,
)
async def app_update_rule(
    rule_id: str,
    title: str = "",
    content: str = "",
    enabled: Optional[bool] = None,
) -> types.CallToolResult:
    try:
        snapshot = await asyncio.to_thread(get_store().update_rule, rule_id, title, content, enabled)
        return _ok_result(snapshot)
    except Exception as exc:
        return _error_result(f"保存规则失败：{exc}")


@mcp.tool(
    name="app_toggle_rule",
    title="Toggle Personal Rule",
    description="App-only tool to enable or disable a single personal rule.",
    meta=APP_ONLY_META,
)
async def app_toggle_rule(rule_id: str, enabled: bool) -> types.CallToolResult:
    try:
        snapshot = await asyncio.to_thread(get_store().toggle_rule, rule_id, enabled)
        return _ok_result(snapshot)
    except Exception as exc:
        return _error_result(f"切换规则状态失败：{exc}")


@mcp.tool(
    name="app_delete_rule",
    title="Delete Personal Rule",
    description="App-only tool to delete a personal rule.",
    meta=APP_ONLY_META,
)
async def app_delete_rule(rule_id: str) -> types.CallToolResult:
    try:
        snapshot = await asyncio.to_thread(get_store().delete_rule, rule_id)
        return _ok_result(snapshot)
    except Exception as exc:
        return _error_result(f"删除规则失败：{exc}")


@mcp.tool(
    name="app_move_rule",
    title="Move Personal Rule",
    description="App-only tool to reorder a personal rule up or down.",
    meta=APP_ONLY_META,
)
async def app_move_rule(rule_id: str, direction: str) -> types.CallToolResult:
    try:
        snapshot = await asyncio.to_thread(get_store().move_rule, rule_id, direction)
        return _ok_result(snapshot)
    except Exception as exc:
        return _error_result(f"调整顺序失败：{exc}")


def main() -> None:
    global _store
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--data-dir", dest="data_dir", default=None)
    parser.add_argument("--agents-path", dest="agents_path", default=None)
    args, _ = parser.parse_known_args()

    data_dir = Path(args.data_dir or os.environ.get("MY_RULES_DATA_DIR") or str(DEFAULT_DATA_DIR))
    agents_path = Path(args.agents_path or os.environ.get("MY_RULES_AGENTS_PATH") or str(DEFAULT_AGENTS_PATH))
    _store = RulesStore(data_dir=data_dir, agents_path=agents_path)
    mcp.run(transport="stdio")


if __name__ == "__main__":
    main()
