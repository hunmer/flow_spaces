# Mini App 打包指南

## 准备 React 入口

应用根目录需要有 `manifest.json`。将 `type` 设为 `react`，`mainFile` 填写相对于 `src/` 的入口路径，例如 `index.jsx` 或 `index.tsx`。入口默认导出 React 组件，由 Flow Spaces 宿主负责挂载和提供 React。应用入口应避免调用 `createRoot`。

HTML Mini App 继续发布原有入口和资源。以下构建命令适用于 React Mini App。

## 构建 dist

在 Flow Spaces 主仓库执行。首次使用时先安装工作区依赖。

```sh
pnpm install
pnpm mini-app:build "/absolute/path/to/mini-app"
```

命令将 `src/` 的前端入口及其依赖打包为应用根目录下的 `dist/index.cjs`。如果入口依赖 CSS，还会生成 `dist/index.css`。应用自身依赖的第三方 npm 包应在构建前安装。宿主提供的 React 和 UI 依赖由构建脚本自动排除。

需要单独请求的静态资源可放在 `src/assets/` 或 `src/vendor/`，通过宿主的 Mini App 静态文件接口访问。CSS 内的资源使用内联数据或可访问的绝对 URL。Agent 工具、后台入口 `src/background.js` 及 `src/services/` 下的服务文件仍随安装清单发布。

## 生成安装清单

| 应用位置 | 在对应仓库根目录执行 | 随发布提交 |
| --- | --- | --- |
| 商店仓库 `flow-spaces-mini-apps/<app-id>/` | `node generate-index.mjs` | 应用的 `dist/` 和 `files.json`，以及商店的 `index.json` 和 `checksums.json` |
| 独立仓库，例如 `game-asset-canvas` | `node pack.mjs` | 根目录 `dist/`、`files.json`、`checksums.json` |

独立仓库的打包脚本需要将根目录的 `dist/index.cjs` 和存在的 `dist/index.css` 写入 `files.json` 的 `files` 列表，并计算文件级 MD5 和整体校验值。新增运行文件或内嵌工具构建产物时，先将这些文件加入 Git，再生成清单。GitHub raw 安装要求清单中的路径可在发布分支直接下载。

修改源码后，重新构建再生成清单。源码也随发布保留，供「安装开发版」使用。

## 发布前验证

1. 检查 `files.json` 的 `files` 包含 `dist/index.cjs` 和实际生成的 `dist/index.css`。
2. 从待发布的商店源执行普通安装，打开应用并检查界面、静态资源和所需服务。
3. 在同一详情页执行「安装开发版」，确认源码可打开和编辑。
