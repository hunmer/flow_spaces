# 发布 Mini App

React 应用在 `manifest.json` 中指定 `type: "react"` 及相对 `src/` 的 `mainFile`，例如 `index.tsx`。入口默认导出组件，宿主提供 React 并负责挂载。HTML 应用保留原入口，跳过构建。

安装应用依赖后，在已安装依赖的 Flow Spaces 根目录执行以下命令。

```sh
pnpm mini-app:build "/absolute/path/to/mini-app"
```

[构建脚本](../../scripts/build-mini-app.mjs)与[宿主加载测试](../../apps/web/src/lib/mini-app-dist.test.ts)定义 CommonJS 产物、CSS 和共享依赖。CSS 资源需内联或使用绝对 URL。静态文件可放在 `src/assets/`、`src/vendor/`。安装清单需保留后台入口、服务、Agent 工具及其依赖。

| 发布位置 | 在发布仓库根目录执行 | 随发布提交 |
| --- | --- | --- |
| 商店 `flow-spaces-mini-apps/<app-id>/` | `node generate-index.mjs` | 应用的 `dist/`、`files.json` 与商店的 `index.json`、`checksums.json` |
| 独立仓库，如 `game-asset-canvas` | `node pack.mjs` | 根目录 `dist/`、`files.json`、`checksums.json` |

先将新增文件加入 Git，再生成清单。将 `dist/index.cjs` 与构建生成的 `dist/index.css` 列入 `files`，保留开发源码。检查发布分支上每个文件的 raw 链接可下载，并分别试装普通版和开发版，确认前者能访问资源与服务、后者能编辑源码。

[安装测试](../../packages/server/test/mini-app-store-install.test.ts)覆盖文件选择、增量更新和模式切换。另见[更新检查](mini-app-updates.md)和[快速加载](mini-app-fast-loading.md)。
