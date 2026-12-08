# 我的个人规则 (Antigravity My Rules)

面向 **Antigravity** 的个人常驻工作规则可视化管理插件（带专属图标与侧边栏交互面板）。

## 主要功能

- **总开关与单条启停**：顶部一键暂停或恢复全部规则，每条规则也支持独立开关。
- **点击即改 / 新增 / 删除 / 排序**：点击任意规则卡片即可原位编辑，支持 `+ 新增规则`、二次确认防误删以及上下调序。
- **自动同步生效**：所有改动保存在插件独立数据目录，并自动同步写入 `rules/AGENTS.md`，从下一轮对话起自动生效。
- **原文实时预览**：底部可随时展开查看当前生效的 `AGENTS.md` 原文内容。

## 安装方式

> 运行环境仅需 Python `uv`（自动管理依赖）。界面已预编译打包为单文件 `ui/dist/app.html`，**不需要安装 Node.js**。

### 方式一：直接发给 Antigravity 自动安装（推荐）

把下面这段话直接发给你的 Antigravity：

> 请帮我安装这个 Antigravity 插件：https://github.com/yf323/antigravity-my-rules 。先阅读 README.md，确认本机已安装 uv（没有则安装），将插件部署到 `~/.gemini/config/plugins/my-rules`，在 `server/` 目录执行 `uv sync`，保留我已有的其他插件与个人规则数据，安装完成后提醒我重启 Antigravity。

### 方式二：命令行一键安装

下载仓库压缩包解压（或 `git clone https://github.com/yf323/antigravity-my-rules.git`）后，在项目根目录执行：

**Windows (PowerShell)：**
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

**macOS / Linux：**
```sh
sh ./install.sh
```

> 覆盖升级时若本机已存在个人规则数据（`plugin_data/my-rules/rules.json`），安装脚本会自动保留你原有的规则，不会覆盖。

## 使用方法

安装完成后重启 Antigravity（或在「自定义 / 插件」页面将 **我的个人规则** 禁用后再启用），即可在 **左侧边栏** 或 **右侧辅助栏 `+` 菜单** 中点击 **「个人规则」** 打开管理面板。
