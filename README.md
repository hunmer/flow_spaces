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

## 账号与分享

- 内置账号 `root` 使用环境变量 `FLOW_SPACES_PASSWORD` 登录，未设置或为空时默认密码为 `admin123`。对外开放前请设置强密码。旧密码文件和 `auth.json` 的 `secret` 不再用于网页登录。已配置的 API token 保留 root 权限。MCP 需要配置 token 或旧版 secret。
- 在 `/login` 注册成为 user。root 在侧栏头像菜单的「账号与权限」或 `/account` 调整角色。登录会话默认不过期，服务重启后仍有效。退出或切换账号会撤销当前会话。升级前的内存会话需重新登录一次。
- 查看等级从低到高为 guest（匿名）、user、admin、root。仅 root 可进入工作区、管理账号及分享。卡片菜单可创建、调整或撤销 `/share/:key` 链接。工作流须先发布，公开页只展示流程图。原 `/workflows/share` 执行页仅限 root。
- MiniApp 公开页运行受信任的前端代码，访问者可读取分发的源码和资源，请勿在其中包含密钥。分享不授予插件、数据库或工作区 API 权限。用 `await window.AgentSpacesAPI.getCurrentUser()` 读取 `{ id, username, displayName, role }`，对应 `GET /api/auth/me`。账号 ID 为不可变的规范化登录名。显示名称可在注册或账号页设置，留空返回 null。匿名时仅 role 为 guest，其余字段为 null。

### 收件箱与 MiniApp 协同

登录用户可在账号页、工作区和应用预览顶栏查看收件箱。收件箱只提供收信和已读操作，可开启桌面通知。在线收到新消息时，未授权桌面通知则显示站内提示。点击通知会标记该条已读，并打开对应协同项目、来源应用或收件箱中的原消息。服务通过 `POST /api/messages/send` 发送，参数为 `{ to, body, appId? }`。指定来源应用时，双方都需有访问权。MiniApp 调用 `window.AgentSpaces.sendInboxMessage(to, body)` 会自动指定本应用。收件箱和协同成员记录保存在数据目录的 `messages.sqlite`。

应用设置或 `manifest.json` 中的 `allowCollaboration: true` 开启协同 API。已有应用权限的用户可被邀请，协同名单限制在线状态、项目消息、鼠标和实时文档同步，不改变工作区或素材访问权限。应用可提供服务 `collaborationProject({ projectId, title }, ctx)` 核验创建者与项目，只有返回 true 才允许登记。

```js
const api = window.AgentSpaces.collaboration
// 创建时从 await api.users() 返回的账号中选择 userIds，先保存项目再登记
await api.create({ projectId, title, userIds })

// 打开时加入项目中的一个 group，切换前调用 leave()
if (await api.isMember(projectId)) {
  const channel = api.join(projectId, 'editor')
  const off = channel.onMessage(({ from, payload }) => console.log(from.name, payload))
  channel.setCursors(editorElement) // 默认关闭，传 null 同时停止发送和显示
  // 在成员上线后调用 channel.send(payload, 可选收件账号)，未就绪时返回 false
  // 退出编辑区时调用 off() 和 channel.leave()
}
```

用 `channel.sync({ documentId, fields, collections, initial, onChange })` 开启实时编辑。不同字段独立合并，同一字段默认以后提交的值覆盖。宿主支持托管文档及已有 SQLite 项目库。见 [MiniApp 实时协同开发指南](docs/miniapp/collaboration.md) 和 [协同清单示例](docs/miniapp/examples/collaboration/)。

全局实时通道为 `/ws/users?token=<登录令牌>`，与 root 工作区命令分离。发送 `{"event":"direct","data":{"to":"alice","payload":{"type":"ping"}}}` 可向该账号的在线设备转发 JSON，接收端从 `data.from` 读取服务端确定的身份。每帧最多 32 KiB，实时消息不入库。项目内消息按应用、项目、组隔离，在线头像按项目和账号去重。

## 本机 Docker 部署

首次安装、NAS 配置、备份和升级回退见 [Docker 部署指南](docs/docker-deployment.md)。

在项目根目录执行，先生成前后端产物，再构建 Linux 镜像。

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @flow-spaces/server build
docker compose up --build -d --wait
docker image save -o flow-spaces-0.1.3.tar flow-spaces:0.1.3
```

访问 http://127.0.0.1:3110 。默认空数据卷免登录，仅限本机使用。应用数据和上传文件保存在 Docker 卷中，镜像不含这些数据及本机 `.env`。

离线部署时将镜像文件与 `compose.yaml` 放在同一目录，执行以下命令。

```bash
docker image load -i flow-spaces-0.1.3.tar
docker compose up -d --no-build --pull never --wait
```

### NAS 上的插件图片地址

局域网部署时，先配置登录密码和 API 令牌。在 NAS 的 `compose.yaml` 中给 `flow-spaces` 服务的 `environment` 添加 `HTTP_HOST`，值为客户端可访问的 NAS IP 或域名，不含协议和端口。例如 `HTTP_HOST: "192.168.1.200"`。插件保存图片时会用它和 `PORT`（默认 3110）生成完整链接。仅修改端口映射或 `CORS_ORIGIN` 时，插件仍可能返回 localhost。

在原部署目录执行 `docker compose up -d --no-build --pull never --wait` 使配置生效。已有生成历史保存的是完整链接，不会自动更新。

## 开发检查与上下文实验

用 Node 24 在根目录运行 `pnpm check:contracts`。传入基准提交可检查该提交以来的新增 UI 问题。新增文件暂存后可用 `python scripts/gen-feature-map.py` 重建[功能导航](docs/feature_map.html)。

- `pnpm context:audit --base e6140d3 --files` 按文件列出增减量，并用[实际加载器](packages/server/src/services/persistent-agent-context.ts)回放各目录的默认指令。按 LF 和 `o200k_base` 计数，隔离全局指令，统一路径标签。商店内容、按需技能和规格单列。
- `pnpm context:score` 复评[原始回答](scripts/fixtures/context-runs.json)和[卡片代码](scripts/fixtures/context-cards.json)。需保留基准提交的 Git 历史。复评分数不会重新调用模型。
- 重新采样时，把 `node scripts/context-eval.mjs prompt lean` 的完整输出给独立、无仓库访问的代理，按题序保存答案。可将 `lean` 换成 `none`（只给相同源码片段）、`old`（旧版六份说明）、`short`（省略渐隐组件名）或 `focused`（省略技能和 SDK 说明）。用 `patch` 代替 `prompt` 可生成卡片任务。

同模型独立会话结果如下。每轮 14 题，固定源码片段和题目，按字符串精确计分。token 列只计补充说明。

| 材料 | token | 首轮答对 | 复测答对 |
| --- | ---: | ---: | ---: |
| none | 0 | 7 | 7 |
| old | 6583 | 14 | 14 |
| short | 812 | 13 | 未测 |
| lean | 823 | 14 | 14 |
| focused | 549 | 11 | 14 |

`short` 漏答 ScrollFade。卡片任务中，`none` 圆角不符，`old` 通过，`lean` 叠加了字重。针对这次遗漏补充检查后，代理按报错改一行通过。卡片各生成一次，仅检查语法和静态规则。这些样本用于定位需要明说的约定，不能推断整体开发成功率。

## 更多

- [Mini App 打包指南](docs/miniapp/mini-app-packaging.md)
- [工作流开发](docs/workflow/README.md) · [外部代理接入](docs/agent-tools-mcp.md) · [仓库指令](AGENTS.md)
- 商店内容仓库（插件/工作流/Mini App 模板，2026-11 自 `packages/templates` 拆出）：
  - 插件模板：[hunmer/flow-spaces-plugins](https://github.com/hunmer/flow-spaces-plugins)
  - 工作流模板：[hunmer/flow-spaces-workflows](https://github.com/hunmer/flow-spaces-workflows)
  - Mini App 商店源：[hunmer/flow-spaces-mini-apps](https://github.com/hunmer/flow-spaces-mini-apps)
  - 独立 Mini App 示例：[hunmer/game-asset-canvas](https://github.com/hunmer/game-asset-canvas)
