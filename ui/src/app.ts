import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";

interface RuleItem {
  id: string;
  title: string;
  content: string;
  enabled: boolean;
}

interface RulesSnapshot {
  ok: boolean;
  enabled: boolean;
  rules: RuleItem[];
  activeCount: number;
  totalCount: number;
  agentsMarkdown: string;
  agentsPath: string;
  updatedAt: string;
  notice?: string;
  error?: string;
}

interface UiState {
  snapshot: RulesSnapshot | null;
  busy: boolean;
  error: string | null;
  editingId: string | null;
  editTitle: string;
  editContent: string;
  adding: boolean;
  addTitle: string;
  addContent: string;
  confirmDeleteId: string | null;
  previewOpen: boolean;
  toastText: string;
  toastTimer: number | null;
}

const state: UiState = {
  snapshot: null,
  busy: false,
  error: null,
  editingId: null,
  editTitle: "",
  editContent: "",
  adding: false,
  addTitle: "",
  addContent: "",
  confirmDeleteId: null,
  previewOpen: false,
  toastText: "",
  toastTimer: null,
};

const LOGO_SVG = `
<svg class="brand-icon" viewBox="0 0 128 128" fill="none" aria-hidden="true">
  <defs>
    <linearGradient id="mr-bg" x1="12" y1="12" x2="116" y2="116" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#2563EB" />
      <stop offset="100%" stop-color="#4F46E5" />
    </linearGradient>
    <linearGradient id="mr-shield" x1="64" y1="26" x2="64" y2="104" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.98" />
      <stop offset="100%" stop-color="#E0E7FF" stop-opacity="0.92" />
    </linearGradient>
  </defs>
  <rect x="12" y="12" width="104" height="104" rx="24" fill="url(#mr-bg)" />
  <path d="M64 26L94 37.5V60.5C94 79.8 81.2 95.8 64 103C46.8 95.8 34 79.8 34 60.5V37.5L64 26Z" fill="url(#mr-shield)" />
  <path d="M46 52.5L49.5 56L56.5 48.5" stroke="#059669" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" />
  <rect x="62" y="50" width="21" height="5" rx="2.5" fill="#1E3A8A" fill-opacity="0.85" />
  <path d="M46 66.5L49.5 70L56.5 62.5" stroke="#059669" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" />
  <rect x="62" y="64" width="18" height="5" rx="2.5" fill="#1E3A8A" fill-opacity="0.72" />
  <rect x="45.5" y="76" width="20" height="10" rx="5" fill="#2563EB" />
  <circle cx="60.5" cy="81" r="3.4" fill="#FFFFFF" />
  <rect x="69" y="78.5" width="13" height="5" rx="2.5" fill="#1E3A8A" fill-opacity="0.55" />
</svg>
`;

const app = new App({ name: "个人规则", version: "1.1.1" }, {});
let lastSilentRefreshAt = 0;
let silentRefreshing = false;

function escapeHtml(text: string): string {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function showToast(msg: string): void {
  if (!msg) return;
  state.toastText = msg;
  if (state.toastTimer !== null) {
    window.clearTimeout(state.toastTimer);
  }
  const el = document.getElementById("toast");
  if (el) {
    el.textContent = msg;
    el.classList.add("visible");
  }
  state.toastTimer = window.setTimeout(() => {
    state.toastText = "";
    const toastEl = document.getElementById("toast");
    toastEl?.classList.remove("visible");
  }, 2400);
}

function applyHostContext(ctx: any): void {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.setAttribute("data-theme", ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

function applyResult(res: any): void {
  const sc = res?.structuredContent as RulesSnapshot | undefined;
  if (res?.isError || sc?.ok === false) {
    state.error = sc?.error || "操作失败，请重试";
    return;
  }
  if (sc && Array.isArray(sc.rules)) {
    state.snapshot = sc;
    state.error = null;
    if (sc.notice) {
      showToast(sc.notice);
    }
  }
}

async function callTool(name: string, args: Record<string, unknown> = {}): Promise<boolean> {
  if (state.busy) return false;
  state.busy = true;
  state.error = null;
  render();
  try {
    const res = await app.callServerTool({ name, arguments: args });
    applyResult(res);
    return !res?.isError && (res?.structuredContent as any)?.ok !== false;
  } catch (err: any) {
    state.error = `请求失败：${err?.message || String(err)}`;
    return false;
  } finally {
    state.busy = false;
    render();
  }
}

function hasSnapshotChanged(prev: RulesSnapshot | null, next: RulesSnapshot): boolean {
  if (!prev) return true;
  return (
    prev.updatedAt !== next.updatedAt ||
    prev.enabled !== next.enabled ||
    prev.activeCount !== next.activeCount ||
    prev.totalCount !== next.totalCount ||
    prev.agentsMarkdown !== next.agentsMarkdown
  );
}

async function silentRefresh(): Promise<void> {
  if (
    state.busy ||
    silentRefreshing ||
    state.editingId !== null ||
    state.adding ||
    state.confirmDeleteId !== null
  ) {
    return;
  }
  const now = Date.now();
  if (now - lastSilentRefreshAt < 1500) return;

  silentRefreshing = true;
  lastSilentRefreshAt = now;
  try {
    const res = await app.callServerTool({ name: "app_get_rules", arguments: {} });
    const sc = res?.structuredContent as RulesSnapshot | undefined;
    if (!res?.isError && sc && sc.ok !== false && Array.isArray(sc.rules)) {
      if (hasSnapshotChanged(state.snapshot, sc)) {
        state.snapshot = sc;
        state.error = null;
        render();
      }
    }
  } catch {
    // Ignore background silent refresh errors to avoid interrupting the user.
  } finally {
    silentRefreshing = false;
  }
}

async function handleManualRefresh(): Promise<void> {
  const ok = await callTool("app_get_rules", {});
  if (ok) {
    showToast("已刷新规则列表");
  }
}

function startAddRule(): void {
  state.editingId = null;
  state.confirmDeleteId = null;
  state.adding = true;
  state.addTitle = "";
  state.addContent = "";
  render();
  document.getElementById("add-title-input")?.focus();
}

function cancelAddRule(): void {
  state.adding = false;
  state.addTitle = "";
  state.addContent = "";
  render();
}

async function submitAddRule(): Promise<void> {
  const titleEl = document.getElementById("add-title-input") as HTMLInputElement | null;
  const contentEl = document.getElementById("add-content-input") as HTMLTextAreaElement | null;
  const title = (titleEl?.value ?? state.addTitle).trim();
  const content = (contentEl?.value ?? state.addContent).trim();
  if (!title && !content) {
    state.error = "请填写规则标题或具体内容";
    render();
    return;
  }
  const ok = await callTool("app_add_rule", { title, content, enabled: true });
  if (ok) {
    state.adding = false;
    state.addTitle = "";
    state.addContent = "";
    render();
  }
}

function startEditRule(rule: RuleItem): void {
  state.adding = false;
  state.confirmDeleteId = null;
  state.editingId = rule.id;
  state.editTitle = rule.title;
  state.editContent = rule.content;
  render();
  const input = document.getElementById("edit-title-input") as HTMLInputElement | null;
  input?.focus();
}

function cancelEditRule(): void {
  state.editingId = null;
  state.editTitle = "";
  state.editContent = "";
  render();
}

async function submitEditRule(ruleId: string): Promise<void> {
  const titleEl = document.getElementById("edit-title-input") as HTMLInputElement | null;
  const contentEl = document.getElementById("edit-content-input") as HTMLTextAreaElement | null;
  const title = (titleEl?.value ?? state.editTitle).trim();
  const content = (contentEl?.value ?? state.editContent).trim();
  if (!title && !content) {
    state.error = "规则标题和内容不能同时为空";
    render();
    return;
  }
  const ok = await callTool("app_update_rule", { rule_id: ruleId, title, content });
  if (ok) {
    state.editingId = null;
    state.editTitle = "";
    state.editContent = "";
    render();
  }
}

function renderRuleCard(rule: RuleItem, index: number, total: number): string {
  const isEditing = state.editingId === rule.id;
  const isConfirmDelete = state.confirmDeleteId === rule.id;

  if (isEditing) {
    return `
      <div class="editor-card" data-rule-id="${escapeHtml(rule.id)}">
        <div class="editor-heading">编辑规则 #${index + 1}</div>
        <label class="field-label" for="edit-title-input">规则标题（简短概括）</label>
        <input
          id="edit-title-input"
          class="text-input"
          type="text"
          value="${escapeHtml(state.editTitle)}"
          placeholder="例如：先给方案，确认后再动手"
        />
        <label class="field-label" for="edit-content-input">规则详细要求</label>
        <textarea
          id="edit-content-input"
          class="text-area"
          placeholder="描述具体要遵守或禁止的行为..."
        >${escapeHtml(state.editContent)}</textarea>
        <div class="editor-actions">
          <span class="shortcut-tip">提示：按 Ctrl + Enter 保存，Esc 取消</span>
          <div class="rule-controls">
            <button id="btn-cancel-edit" class="btn btn-sm" ${state.busy ? "disabled" : ""}>取消</button>
            <button id="btn-save-edit" class="btn btn-primary btn-sm" data-rule-id="${escapeHtml(rule.id)}" ${state.busy ? "disabled" : ""}>
              ${state.busy ? "保存中..." : "保存修改"}
            </button>
          </div>
        </div>
      </div>
    `;
  }

  return `
    <article class="rule-card clickable ${rule.enabled ? "" : "disabled-rule"}" data-rule-id="${escapeHtml(rule.id)}">
      <div class="rule-header">
        <div class="rule-body-click" data-action="edit-rule" data-rule-id="${escapeHtml(rule.id)}" title="点击修改此规则">
          <div class="rule-index-row">
            <span class="rule-index">#${index + 1}</span>
            <span class="rule-title">${escapeHtml(rule.title || "未命名规则")}</span>
            <span class="rule-edit-hint">点击编辑</span>
          </div>
          ${rule.content ? `<p class="rule-content">${escapeHtml(rule.content)}</p>` : ""}
        </div>
        <div class="rule-controls">
          <label class="switch" title="${rule.enabled ? "点击停用该规则" : "点击启用该规则"}">
            <input
              type="checkbox"
              data-action="toggle-rule"
              data-rule-id="${escapeHtml(rule.id)}"
              ${rule.enabled ? "checked" : ""}
              ${state.busy ? "disabled" : ""}
            />
            <span class="slider"></span>
          </label>
        </div>
      </div>
      <div class="rule-footer-actions">
        <button
          class="btn btn-sm btn-icon"
          data-action="move-up"
          data-rule-id="${escapeHtml(rule.id)}"
          title="上移"
          ${state.busy || index === 0 ? "disabled" : ""}
        >↑</button>
        <button
          class="btn btn-sm btn-icon"
          data-action="move-down"
          data-rule-id="${escapeHtml(rule.id)}"
          title="下移"
          ${state.busy || index === total - 1 ? "disabled" : ""}
        >↓</button>
        <button
          class="btn btn-sm"
          data-action="edit-rule"
          data-rule-id="${escapeHtml(rule.id)}"
          ${state.busy ? "disabled" : ""}
        >修改</button>
        ${
          isConfirmDelete
            ? `
              <button
                class="btn btn-danger btn-sm"
                data-action="confirm-delete"
                data-rule-id="${escapeHtml(rule.id)}"
                ${state.busy ? "disabled" : ""}
              >确认删除</button>
              <button
                class="btn btn-sm"
                data-action="cancel-delete"
                ${state.busy ? "disabled" : ""}
              >取消</button>
            `
            : `
              <button
                class="btn btn-danger btn-sm"
                data-action="ask-delete"
                data-rule-id="${escapeHtml(rule.id)}"
                ${state.busy ? "disabled" : ""}
              >删除</button>
            `
        }
      </div>
    </article>
  `;
}

function render(): void {
  const root = document.getElementById("app");
  if (!root) return;

  const snap = state.snapshot;
  if (!snap) {
    root.innerHTML = `
      <div class="shell">
        <div class="topbar">
          <div class="brand">
            ${LOGO_SVG}
            <div>
              <div class="brand-title">个人规则</div>
              <div class="brand-sub">正在加载规则配置...</div>
            </div>
          </div>
        </div>
        ${state.error ? `<div class="inline-error">${escapeHtml(state.error)}</div>` : ""}
      </div>
    `;
    return;
  }

  const rules = snap.rules || [];
  const globalOn = Boolean(snap.enabled);

  root.innerHTML = `
    <div class="shell">
      <header class="topbar">
        <div class="brand">
          ${LOGO_SVG}
          <div>
            <div class="brand-title-row">
              <span class="brand-title">个人规则</span>
              <span class="status-pill ${globalOn ? "active" : "paused"}">
                ${globalOn ? `生效中 (${snap.activeCount}/${snap.totalCount})` : "已暂停"}
              </span>
            </div>
            <div class="brand-sub">点击任意规则即可直接修改，改动自动同步并在下一轮对话生效</div>
          </div>
        </div>

        <div class="topbar-actions">
          <button id="btn-refresh" class="btn" title="重新读取最新规则" ${state.busy ? "disabled" : ""}>
            刷新
          </button>
          <div class="global-switch-wrap">
            <span>总开关</span>
            <label class="switch" title="${globalOn ? "暂停全部规则" : "开启全部规则"}">
              <input
                id="global-toggle"
                type="checkbox"
                ${globalOn ? "checked" : ""}
                ${state.busy ? "disabled" : ""}
              />
              <span class="slider"></span>
            </label>
          </div>
          <button id="btn-open-add" class="btn btn-primary" ${state.busy ? "disabled" : ""}>
            + 新增规则
          </button>
        </div>
      </header>

      ${state.error ? `<div class="inline-error">${escapeHtml(state.error)}</div>` : ""}

      ${
        !globalOn
          ? `<div class="banner-paused">当前已关闭总开关：所有个人规则已临时暂停注入（规则条目仍完整保留，随时可再开启）。</div>`
          : ""
      }

      ${
        state.adding
          ? `
            <section class="editor-card">
              <div class="editor-heading">新增个人规则</div>
              <label class="field-label" for="add-title-input">规则标题（简短概括）</label>
              <input
                id="add-title-input"
                class="text-input"
                type="text"
                value="${escapeHtml(state.addTitle)}"
                placeholder="例如：修改配置前先备份"
              />
              <label class="field-label" for="add-content-input">规则详细要求</label>
              <textarea
                id="add-content-input"
                class="text-area"
                placeholder="写清楚具体要求或禁止事项..."
              >${escapeHtml(state.addContent)}</textarea>
              <div class="editor-actions">
                <span class="shortcut-tip">提示：按 Ctrl + Enter 添加，Esc 取消</span>
                <div class="rule-controls">
                  <button id="btn-cancel-add" class="btn btn-sm" ${state.busy ? "disabled" : ""}>取消</button>
                  <button id="btn-save-add" class="btn btn-primary btn-sm" ${state.busy ? "disabled" : ""}>
                    ${state.busy ? "添加中..." : "确认添加"}
                  </button>
                </div>
              </div>
            </section>
          `
          : ""
      }

      <main class="rules-list">
        ${
          rules.length > 0
            ? rules.map((r, idx) => renderRuleCard(r, idx, rules.length)).join("")
            : `<div class="empty-state">暂无规则，点击右上角「+ 新增规则」开始添加。</div>`
        }
      </main>

      <details class="preview-box" id="preview-details" ${state.previewOpen ? "open" : ""}>
        <summary>查看当前实际生效的规则原文 (AGENTS.md)</summary>
        <div class="preview-path">同步文件：${escapeHtml(snap.agentsPath)}</div>
        <pre class="preview-code">${escapeHtml(
          snap.agentsMarkdown || "（当前无已启用规则，AGENTS.md 为空）"
        )}</pre>
      </details>

      <div id="toast" class="toast ${state.toastText ? "visible" : ""}">${escapeHtml(state.toastText)}</div>
    </div>
  `;

  bindEvents();
}

function bindEvents(): void {
  document.getElementById("btn-refresh")?.addEventListener("click", () => {
    void handleManualRefresh();
  });

  const globalToggle = document.getElementById("global-toggle") as HTMLInputElement | null;
  globalToggle?.addEventListener("change", () => {
    void callTool("app_set_global_enabled", { enabled: Boolean(globalToggle.checked) });
  });

  document.getElementById("btn-open-add")?.addEventListener("click", () => {
    startAddRule();
  });

  document.getElementById("btn-cancel-add")?.addEventListener("click", () => {
    cancelAddRule();
  });

  document.getElementById("btn-save-add")?.addEventListener("click", () => {
    void submitAddRule();
  });

  const addTitleInput = document.getElementById("add-title-input") as HTMLInputElement | null;
  const addContentInput = document.getElementById("add-content-input") as HTMLTextAreaElement | null;
  addTitleInput?.addEventListener("input", () => {
    state.addTitle = addTitleInput.value;
  });
  addContentInput?.addEventListener("input", () => {
    state.addContent = addContentInput.value;
  });
  const onAddKeydown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      cancelAddRule();
    } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void submitAddRule();
    }
  };
  addTitleInput?.addEventListener("keydown", onAddKeydown);
  addContentInput?.addEventListener("keydown", onAddKeydown);

  document.getElementById("btn-cancel-edit")?.addEventListener("click", () => {
    cancelEditRule();
  });

  const saveEditBtn = document.getElementById("btn-save-edit");
  saveEditBtn?.addEventListener("click", () => {
    const id = saveEditBtn.getAttribute("data-rule-id") || "";
    if (id) void submitEditRule(id);
  });

  const editTitleInput = document.getElementById("edit-title-input") as HTMLInputElement | null;
  const editContentInput = document.getElementById("edit-content-input") as HTMLTextAreaElement | null;
  editTitleInput?.addEventListener("input", () => {
    state.editTitle = editTitleInput.value;
  });
  editContentInput?.addEventListener("input", () => {
    state.editContent = editContentInput.value;
  });
  const onEditKeydown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      cancelEditRule();
    } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && state.editingId) {
      e.preventDefault();
      void submitEditRule(state.editingId);
    }
  };
  editTitleInput?.addEventListener("keydown", onEditKeydown);
  editContentInput?.addEventListener("keydown", onEditKeydown);

  document.querySelectorAll<HTMLInputElement>('input[data-action="toggle-rule"]').forEach((el) => {
    el.addEventListener("click", (e) => e.stopPropagation());
    el.addEventListener("change", () => {
      const ruleId = el.getAttribute("data-rule-id") || "";
      if (ruleId) {
        void callTool("app_toggle_rule", { rule_id: ruleId, enabled: Boolean(el.checked) });
      }
    });
  });

  document.querySelectorAll<HTMLElement>('[data-action="edit-rule"]').forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      const ruleId = el.getAttribute("data-rule-id") || "";
      const target = state.snapshot?.rules.find((r) => r.id === ruleId);
      if (target) startEditRule(target);
    });
  });

  document.querySelectorAll<HTMLElement>('[data-action="move-up"], [data-action="move-down"]').forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      const ruleId = el.getAttribute("data-rule-id") || "";
      const direction = el.getAttribute("data-action") === "move-up" ? "up" : "down";
      if (ruleId) {
        void callTool("app_move_rule", { rule_id: ruleId, direction });
      }
    });
  });

  document.querySelectorAll<HTMLElement>('[data-action="ask-delete"]').forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      state.confirmDeleteId = el.getAttribute("data-rule-id") || null;
      render();
    });
  });

  document.querySelectorAll<HTMLElement>('[data-action="cancel-delete"]').forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      state.confirmDeleteId = null;
      render();
    });
  });

  document.querySelectorAll<HTMLElement>('[data-action="confirm-delete"]').forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      const ruleId = el.getAttribute("data-rule-id") || "";
      state.confirmDeleteId = null;
      if (ruleId) {
        void callTool("app_delete_rule", { rule_id: ruleId });
      }
    });
  });

  const detailsEl = document.getElementById("preview-details") as HTMLDetailsElement | null;
  detailsEl?.addEventListener("toggle", () => {
    state.previewOpen = Boolean(detailsEl.open);
  });
}

async function init(): Promise<void> {
  app.ontoolresult = (result: any) => {
    applyResult(result);
    render();
  };

  app.onhostcontextchanged = (ctx: any) => {
    applyHostContext(ctx);
  };

  window.addEventListener("focus", () => {
    void silentRefresh();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      void silentRefresh();
    }
  });

  render();
  await app.connect();
  applyHostContext(app.getHostContext());

  if (!state.snapshot) {
    await callTool("app_get_rules", {});
  }
}

void init();
