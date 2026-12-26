# 工作流开发

- 新增[内置节点](builtin-workflow-node-registration.md)、[输出字段](workflow-output-field-types.md)或[交互视图](interactive-nodes.md)
- 设计[组合节点](compound-workflow-nodes.md)，维护[循环画布](loop-loop-body-implementation.md)和[断点](workflow-node-state-breakpoint.md)
- 编写[插件](plugin-guide.md)并[本地测试](plugin-local-testing.md)
- 在 [Mini App](../miniapp/workflow-parameter-options.md) 中读取工作流参数

在仓库根目录运行对应测试。

```sh
node --test scripts/workflow-contracts.test.mjs
pnpm --filter @flow-spaces/server exec tsx --tsconfig tsconfig.dev.json --test test/workflow-controls.test.ts
```
