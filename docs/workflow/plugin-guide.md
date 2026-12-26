# 工作流插件开发

## 从可运行的 Server 插件开始

HTTP、文件处理和 AI 调用等共享逻辑优先放在服务端。商店模板维护在 [flow-spaces-plugins](https://github.com/hunmer/flow-spaces-plugins)。本地插件位于数据目录下的 `plugins/<plugin-id>`，可用 `FLOW_SPACES_PLUGINS_DIR` 单独指定目录。

[文本示例](../../packages/server/test/fixtures/text-plugin/)无需密钥或外部依赖。从仓库根目录运行下面的[契约测试](../../packages/server/test/plugin-contracts.test.ts)，它会将示例复制到临时目录，通过真实加载器执行工作流节点和 Agent 工具。

```sh
pnpm --filter @flow-spaces/server exec tsx --tsconfig ../../apps/web/tsconfig.web.json --test test/plugin-contracts.test.ts
```

- [info.json](../../packages/server/test/fixtures/text-plugin/info.json) 声明稳定的插件 ID、工作流支持和配置。已保存的工作流按节点类型查找处理函数，发布后改名需要迁移。
- [main.js](../../packages/server/test/fixtures/text-plugin/main.js) 在激活时调用 `context.registerActions`。把工作流节点和工具共用的字段、输出、处理函数放在[同一个动作](../../packages/server/test/fixtures/text-plugin/actions.js)中。仅供工作流的动作使用 `tool: false`，它不会列入工具清单。
- [lang.json](../../packages/server/test/fixtures/text-plugin/lang.json) 存放界面文案。把接收 `t` 的工厂函数传入注册器，才能按请求语言切换。使用稳定的键与英文兜底，调试日志保持英文以便检索。

只需调试单个动作时可用[本地测试工具](plugin-local-testing.md)注入模拟 API。测试插件装载、翻译与工具元数据时使用上面的完整示例。

## 输入与执行

`type` 选择表单控件，显式声明 [dataType](../../packages/shared/src/types/workflow.ts) 供[服务端](../../packages/server/src/services/plugin.ts)转换输入、生成工具 schema。文本框接收 URL 列表时用 `type: 'textarea', dataType: 'string[]'` 并传 JSON 数组。逗号分隔文本会被当成一个元素，见[转换测试](../../packages/server/test/workflow-controls.test.ts)。对象数组需要自定义元素结构时补充 `items`。

工作流与工具参数不同时用 `toolProperties`，仅在工作流必填的字段可设置 `toolRequired: false`。两者都需要的附加字段放入 `configProperties`。老插件可通过 `workflow.js` 导出带 `handler` 的 `nodes`。新工具使用 `registerActions`，当前服务端的 `getPluginTools` 只从注册动作生成工具清单。

从 `run(ctx, args)` 的 `ctx.config` 读取本插件的生效配置，包含工作流方案与本次覆盖值。密钥字段标记 `sensitive: true`，避免在界面和序列化执行上下文中展示。配置仍以明文保存，不要把密钥写进节点参数、日志或输出。

## 依赖与入口

在插件根目录的 `package.json` 声明运行时 `dependencies`。启用时若缺少已声明的包，宿主按配置的 registry 和代理执行 `npm install --omit=dev`。只启用可信插件。

服务端入口由 VM 加载，其 `require` 对第三方裸包名返回占位对象，可能到调用时才出错。让 `main.js` 用相对路径加载 `./actions`，再在 `actions.js` 或 `shared.js` 内通过 Node 加载第三方依赖。示例的 [package.json](../../packages/server/test/fixtures/text-plugin/package.json) 显式选择 CommonJS，便于在 ESM 工程中独立调试。

## 节点视图与客户端

只需替换画布中的节点内容时，使用 [customView](../../apps/web/src/components/workflow/plugin-workflow-custom-view.tsx)。React 源码默认导出组件，接收 `nodeId`、`data`、`isRunning`、`isPreview`。轻量静态视图可选 HTML。需要等待用户提交时见[交互节点](interactive-nodes.md)。

[示例中的 `join_lines`](../../packages/server/test/fixtures/text-plugin/actions.js) 同时提供 React 视图和最小尺寸。测试验证视图元数据只传给编辑器，实际渲染需在画布检查。

依赖窗口控制等宿主功能时选 `client`。兼容 Electron 宿主的插件可由 `api.js` 扩展窗口能力、`view.js` 提供设置面板。面向支持 CDN 的 Web 宿主时，在商店条目声明 `runtimeTargets` 和 `manifestUrl`，清单的 `entries.client.url` 指向可动态导入的模块，`entries.view.url` 指向视图文本。部署前需在目标宿主检查这些入口。
