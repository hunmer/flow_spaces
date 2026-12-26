#!/usr/bin/env python3
"""用 Git 跟踪的工作树文件重建功能索引及 HTML 内嵌数据。新增文件先 git add。"""
import argparse
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # scripts/ -> repo root
DOCS = os.path.join(ROOT, "docs")
PROJECT = "flow-spaces"

# ---------- type 映射 ----------
def ftype(path: str) -> str:
    ext = path.rsplit(".", 1)[-1].lower() if "." in path else ""
    if ext in {"ts"}: return "ts"
    if ext in {"tsx"}: return "tsx"
    if ext in {"js", "cjs"}: return "js"
    if ext in {"jsx"}: return "jsx"
    if ext in {"mjs"}: return "mjs"
    if ext in {"sh"}: return "sh"
    if ext in {"py"}: return "py"
    if ext in {"md"}: return "md"
    if ext in {"css"}: return "css"
    if ext in {"html"}: return "html"
    if ext in {"json", "yaml", "yml", "toml", "lock", "npmignore", "example", "tsbuildinfo"}: return "config"
    return "data"  # svg png webp zip wasm sqlite txt 等

TEXT_TYPES = {"ts", "tsx", "js", "jsx", "mjs", "sh", "py", "md", "css", "html", "config"}

# ---------- 测试文件识别 ----------
TEST_PAT = re.compile(r"(\.test\.|\.spec\.|(^|/)tests?/|_test\.)", re.I)

def is_test(path: str) -> bool:
    return bool(TEST_PAT.search(path))

# ---------- 功能归属规则（顺序敏感，先命中先归属）----------
# 每条: (feature_id, path 前缀或正则)
PFX_RULES = [
    # --- docs / 工程基建（先于模块规则，处理跨模块文档）---
    ("infra.docs",  re.compile(r"^(docs/|\.agents/|(?:packages/[^/]+/|apps/web/)?CLAUDE\.md$|AGENTS\.md$|README\.md$)")),
    ("infra.scripts", re.compile(r"^(scripts/|\.github/|\.codegraph/\.gitignore$|[^/]+$)")),
    # --- sdk / shared ---
    ("sdk.api",     re.compile(r"^packages/sdk/")),
    ("shared.types", re.compile(r"^packages/shared/")),
    # --- templates ---
    ("templates.build", re.compile(r"^packages/templates/")),
    # --- server 源码 ---
    ("server.entry", re.compile(r"^packages/server/(src/[^/]+\.ts$|src/middleware/|src/types/|package\.json$|tsconfig[^/]*\.json$|\.env|\.npmignore$|test/)")),
    ("server.routes", re.compile(r"^packages/server/src/routes/")),
    ("server.services", re.compile(r"^packages/server/src/services/")),
    ("server.storage", re.compile(r"^packages/server/src/storage/")),
    ("server.adapters", re.compile(r"^packages/server/(src/adapters/|src/agents/)")),
    ("server.ws",    re.compile(r"^packages/server/src/ws/")),
    ("server.dev",   re.compile(r"^packages/server/src/dev/")),
    ("server.public", re.compile(r"^packages/server/public/")),
    # --- apps/web ---
    ("web.entry",   re.compile(r"^apps/web/(src/main\.tsx$|src/vite-env\.d\.ts$|src/app/|index\.html$|vite\.config\.ts$|tsconfig|package\.json$|AGENTS\.md$|boardui\.json$|inspector-babel-plugin\.)")),
    ("web.workflow", re.compile(r"^apps/web/(src/components/workflow/|src/components/workflows/|src/lib/workflow-|src/stores/workflow|src/app/workflows/)")),
    ("web.mini-apps", re.compile(r"^apps/web/(src/components/mini-apps/|src/app/mini-apps|src/lib/mini-app-workflow-config\.ts$|src/lib/layout-templates\.ts$)")),
    ("web.chat",    re.compile(r"^apps/web/src/components/(chat|composer)/")),
    ("web.boardui", re.compile(r"^apps/web/(src/components/(base|application|foundations|reui)/|\.cursor/)")),
    ("web.ui",      re.compile(r"^apps/web/src/components/(ui|common|decorations|table|viewers)/")),
    ("web.ui",      re.compile(r"^apps/web/src/components/[^/]+\.(tsx|ts)$")),
    ("web.shell",   re.compile(r"^apps/web/src/components/(layout|sidebar|sidebar-rail|home|command-palette|metrics-dashboard|settings)/")),
    ("web.editor",  re.compile(r"^apps/web/src/components/editor/")),
    ("web.git-plugins", re.compile(r"^apps/web/src/components/(git|plugins)/")),
    ("web.stores",  re.compile(r"^apps/web/src/stores/")),
    ("web.lib",     re.compile(r"^apps/web/src/lib/")),
    ("web.hooks",   re.compile(r"^apps/web/src/hooks/")),
    ("web.i18n",    re.compile(r"^apps/web/src/locales/")),
    ("web.shims",   re.compile(r"^apps/web/src/shims/")),
    ("web.styles",  re.compile(r"^apps/web/src/(styles|utils)/")),
    ("web.electron", re.compile(r"^apps/web/(electron/|build/|electron-builder\.yml$|check-embedded-server\.cjs$)")),
    ("web.assets",  re.compile(r"^apps/web/public/")),
]

# 测试文件归属：按关键词路由到被测功能
def test_owner(path: str, feature: str) -> str:
    p = path.lower()
    if p.startswith("packages/server/test/"):
        if any(k in p for k in ("runtime", "codex", "hermes", "agent-tools", "skill-template",
                                "function-tool", "harness", "adapters/", "/agents/")):
            return "server.adapters"
        if "/ws/" in p or "chat-handler" in p or "message-parts" in p:
            return "server.ws"
        if "storage" in p or "store" in p:
            return "server.storage"
        return "server.services"
    if feature == "web.lib" and "mini-app" in p:
        return "web.mini-apps"
    return feature

# ---------- role 提取 ----------
def head_role(path: str) -> str:
    t = ftype(path)
    if t not in {"ts", "tsx", "js", "jsx", "mjs", "sh", "py", "css"}:
        return ""
    try:
        with open(os.path.join(ROOT, path), "rb") as f:
            head_bytes = f.read(1500)
        text = head_bytes.decode("utf-8", errors="replace")
    except OSError:
        return ""
    lines = [l.rstrip() for l in text.splitlines() if l.strip()]
    for line in lines[:6]:
        s = line.strip()
        if s.startswith("/*"):
            s = s.lstrip("/*").strip()
        elif s.startswith("*"):
            s = s.lstrip("*").strip()
        elif s.startswith("//"):
            s = s[2:].strip()
        elif s.startswith("#") and not s.startswith("#!"):
            s = s[1:].strip()
        elif s.startswith("<!--"):
            s = s.lstrip("<!--").strip()
        else:
            break
        s = s.strip("*/").strip()
        if not s or s in {"*", "*/"} or s.startswith("@"):
            continue
        if len(s) < 3:
            continue
        return s[:200]
    return ""

# ---------- 描述表 ----------
FEATURES = [
    # (id, name, desc, icon)
    ("infra.docs", "文档与上下文", "项目指南、代理规则与本地技能", "📚"),
    ("infra.scripts", "工程与脚本", "工作区配置、构建、部署与质量检查", "🛠️"),
    ("sdk.api", "前端 SDK", "@flow-spaces/sdk HTTP 客户端与 API 模块", "🧩"),
    ("shared.types", "共享类型", "@flow-spaces/shared 共享类型与工作流工具", "🔤"),
    ("templates.build", "商店模板", "Agent、MCP、技能、提示词与索引生成器", "⚙️"),
    ("server.entry", "服务入口", "Express 5 app.ts、中间件、类型注册", "🚪"),
    ("server.routes", "REST 路由", "HTTP 接口与路由处理器", "🛣️"),
    ("server.services", "业务服务", "工作流执行、Mini App、聊天与插件服务", "🔧"),
    ("server.storage", "存储层", "SQLite/JSON 持久化与 SQL 校验", "🗄️"),
    ("server.adapters", "AI 运行时适配", "运行时工厂、LangChain 适配器与 Agent", "🤖"),
    ("server.ws", "WebSocket", "聊天/终端/语音/执行通道实时通信", "🔌"),
    ("server.dev", "开发工具", "插件测试运行器等 dev 辅助", "🧪"),
    ("server.public", "服务端静态资源", "provider-icons/cli-icons 等静态文件", "🖼️"),
    ("web.entry", "入口与路由", "main.tsx SPA 入口、react-router 路由表、Vite 配置", "🌐"),
    ("web.workflow", "工作流编辑器", "xyflow 画布、节点视图、自动布局、执行态", "🌀"),
    ("web.mini-apps", "Mini App 页面", "列表/编辑器/预览页与工作流配置", "🪄"),
    ("web.chat", "聊天与输入", "chat 会话流、composer 输入区、消息渲染", "💬"),
    ("web.boardui", "BoardUI 组件库", "base/application/foundations/reui 源码级组件", "🎨"),
    ("web.ui", "通用 UI", "ui/common/table/viewers/decorations 组件", "🧱"),
    ("web.shell", "壳与导航", "SidebarRail、首页、命令面板、设置、仪表盘", "🏠"),
    ("web.editor", "CodeMirror 编辑器", "CodeMirror 6 组件、语言映射、模型动作", "📝"),
    ("web.git-plugins", "Git 与插件 UI", "git 面板、workflow 插件面板", "🌿"),
    ("web.stores", "状态管理", "工作区、聊天、工作流与编辑器状态", "🧠"),
    ("web.lib", "基础库", "SDK 客户端、WS、主题与商店工具", "📚"),
    ("web.hooks", "Hooks", "通用 React Hooks", "🪝"),
    ("web.i18n", "国际化", "en/zh 双语消息（next-intl shim）", "🌍"),
    ("web.shims", "Next 兼容层", "SPA 图片、导航与国际化兼容接口", "🌉"),
    ("web.styles", "样式与工具", "globals.css/typography.css、cx 等工具", "🖌️"),
    ("web.electron", "Electron 桌面", "主进程、预加载与打包配置", "🖥️"),
    ("web.assets", "静态资源", "图标、插图与浏览器脚本", "🖼️"),
]

CATEGORIES = {
    "web": ("Web 前端", "🌐"), "server": ("服务端", "⚙️"), "packages": ("共享包", "📦"),
    "templates": ("模板包", "🏗️"), "infra": ("工程与文档", "📚"),
}

def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="检查索引是否过时，不写文件")
    args = parser.parse_args()
    paths = subprocess.check_output(["git", "-C", ROOT, "ls-files", "-z"]).decode().split("\0")
    exclude = {"docs/feature_map.json", "docs/feature_map.html"}
    files = [p for p in paths if p and p not in exclude and os.path.isfile(os.path.join(ROOT, p))]
    nodes = {fid: {"id": fid, "name": name, "desc": desc, "files": [], "tests": []}
             for fid, name, desc, _ in FEATURES}
    for path in files:
        fid = next((key for key, pat in PFX_RULES if pat.match(path)), None)
        if not fid:
            raise SystemExit(f"未匹配功能分类：{path}")
        t = ftype(path)
        entry = {"path": path, "type": t}
        if t in TEXT_TYPES or path.endswith((".svg", ".txt")):
            with open(os.path.join(ROOT, path), "rb") as f:
                entry["lines"] = sum(1 for _ in f)
        role = head_role(path)
        if role:
            entry["role"] = role
        if is_test(path) and not path.startswith("docs/"):
            owner = test_owner(path, fid)
            nodes[owner]["tests"].append({**entry, "note": role or "自动化测试"})
        else:
            nodes[fid]["files"].append(entry)

    tree = []
    for cat, (name, icon) in CATEGORIES.items():
        children = []
        for fid, node in nodes.items():
            category = "packages" if fid.startswith(("sdk.", "shared.")) else fid.split(".")[0]
            entries = node["files"] + node["tests"]
            if category == cat and entries:
                lines = sum(e.get("lines", 0) for e in entries)
                node["desc"] += f"（{len(entries)} 文件 / {lines:,} 行）"
                children.append(node)
        if children:
            tree.append({"id": cat, "name": name, "icon": icon, "children": children})

    data = {
        "project": PROJECT,
        "description": "flow-spaces 功能 → 文件映射、行数排行、覆盖率报告",
        "legend": {"types": "ts/tsx/js/jsx/mjs=代码 sh/py=脚本 md=文档 config=配置 data=资源 css/html=样式页面",
                   "note": "每个文件只归属一个功能，测试列入 tests。"},
        "tree": tree,
        "vendored": [],
        "unmapped": [],
    }
    mapped = [entry["path"] for cat in tree for node in cat["children"]
              for entry in node["files"] + node["tests"]]
    if sorted(mapped) != sorted(files) or len(set(mapped)) != len(mapped):
        raise SystemExit("功能索引存在重复或遗漏路径")

    out_json = os.path.join(DOCS, "feature_map.json")
    out_html = os.path.join(DOCS, "feature_map.html")
    with open(out_html, encoding="utf-8") as f:
        template = f.read()
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")
    seed = re.compile(r'(<script type="application/json" id="seed">)(.*?)(</script>)', re.S)
    html, count = seed.subn(lambda m: m[1] + "\n" + payload + "\n" + m[3], template)
    if count != 1 or json.loads(seed.search(html)[2]) != data:
        raise SystemExit("HTML 需要唯一的 seed 标签且内容须与 JSON 一致")
    scripts = re.findall(r"<script>(.*?)</script>", html, re.S)
    if not scripts:
        raise SystemExit("HTML 主脚本未找到")
    subprocess.run(["node", "--check"], input=scripts[-1].encode("utf-8"), check=True)

    for path, content in [(out_json, json.dumps(data, ensure_ascii=False, indent=2) + "\n"), (out_html, html)]:
        if args.check:
            with open(path, encoding="utf-8") as f:
                if f.read() != content:
                    raise SystemExit(f"{path} 已过时，请运行 python scripts/gen-feature-map.py")
        else:
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(content)
    print(f"[ok] {len(mapped)}/{len(files)} 个文件，{sum(len(cat['children']) for cat in tree)} 个功能；HTML 与 JSON 一致")
    return 0

if __name__ == "__main__":
    # Windows 的管道默认使用本地代码页，PowerShell 7 按 UTF-8 解码。
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    sys.exit(main())
