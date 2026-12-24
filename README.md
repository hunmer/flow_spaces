<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="icon_light.png" />
    <img src="icon_dark.png" width="160" alt="Flow Spaces" />
  </picture>
</p>

# Flow Spaces

Workflow 可视化编辑器 + Mini-Apps 平台。自 flow-spaces（Next.js 16 monorepo）迁移而来，现为 pnpm workspace 独立项目（迁移笔记已不随仓分发）。

## 技术栈

Vite 7 + React 19 + TypeScript (strict) + Tailwind CSS v4；pnpm workspace：`apps/web`（@flow-spaces/web）+ `packages/{server,sdk,shared,templates}`（自 flow-spaces 原样复制）。

## 快速开始

```bash
cd flow_spaces
pnpm install
pnpm build          # 可选：shared→sdk→web 全量构建

pnpm dev:server     # 终端1：server http://0.0.0.0:3110（数据目录 ~/.flow-spaces-data）
pnpm dev            # 终端2：web   http://localhost:5173（/api /ws /public 代理到 3110）
```

主要路由：`/workflows`（列表/编辑器）、`/workflows/share`（分享执行页）、`/mini-apps`、`/mini-apps-preview`、`/login`。

## 本机 Docker 部署

首次安装、NAS 配置、备份和升级回退见 [Docker 部署指南](docs/docker-deployment.md)。

在项目根目录执行，先生成前后端产物，再构建 Linux 镜像。

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @flow-spaces/server build
docker compose up --build -d --wait
docker image save -o flow-spaces-0.1.2.tar flow-spaces:0.1.2
```

访问 http://127.0.0.1:3110 。默认空数据卷免登录，仅限本机使用。应用数据和上传文件保存在 Docker 卷中，镜像不含这些数据及本机 `.env`。

离线部署时将镜像文件与 `compose.yaml` 放在同一目录，执行以下命令。

```bash
docker image load -i flow-spaces-0.1.2.tar
docker compose up -d --no-build --pull never --wait
```

### NAS 上的插件图片地址

局域网部署时，先配置登录密码和 API 令牌。在 NAS 的 `compose.yaml` 中给 `flow-spaces` 服务的 `environment` 添加 `HTTP_HOST`，值为客户端可访问的 NAS IP 或域名，不含协议和端口。例如 `HTTP_HOST: "192.168.1.200"`。插件保存图片时会用它和 `PORT`（默认 3110）生成完整链接。仅修改端口映射或 `CORS_ORIGIN` 时，插件仍可能返回 localhost。

在原部署目录执行 `docker compose up -d --no-build --pull never --wait` 使配置生效。已有生成历史保存的是完整链接，不会自动更新。

## 更多

- [Mini App 打包指南](docs/miniapp/mini-app-packaging.md)
- AI 上下文索引（模块导航/约定/FAQ）：[CLAUDE.md](CLAUDE.md)
- 商店内容仓库（插件/工作流/Mini App 模板，2026-11 自 `packages/templates` 拆出）：
  - 插件模板：[hunmer/flow-spaces-plugins](https://github.com/hunmer/flow-spaces-plugins)
  - 工作流模板：[hunmer/flow-spaces-workflows](https://github.com/hunmer/flow-spaces-workflows)
  - Mini App 商店源：[hunmer/flow-spaces-mini-apps](https://github.com/hunmer/flow-spaces-mini-apps)
  - 独立 Mini App 示例：[hunmer/game-asset-canvas](https://github.com/hunmer/game-asset-canvas)
