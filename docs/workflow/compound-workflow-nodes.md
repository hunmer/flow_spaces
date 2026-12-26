# 组合节点与调度边界

多个节点需要同时创建、保护内部连线或共享作用域时，使用 [CompoundNodeDefinition](../../packages/shared/src/types/workflow.ts)。参考 [loop 声明](../../apps/web/src/lib/workflow-nodes/definitions/flow-control.ts)与[创建工厂](../../packages/shared/src/types/workflow-node-factory.ts)。插件也能声明组合结构，内部节点用 `manualCreate: false` 排除手动入口。

若根节点决定怎样遍历、重复或中止子图，还需在 [ExecutionManager](../../packages/server/src/services/execution-manager.ts) 实现调度。插件 handler 只执行自己的节点。[共享工具](../../packages/shared/src/types/workflow-composite.ts)按最近作用域选取节点，[服务端](../../packages/server/src/services/execution-composite-helpers.ts)按直接父节点选取。扩展嵌套容器时要核对两处，避免把 `loop-next` 后续路径放进循环。无限循环应提供可达的 `loop_break`。

循环体执行时根节点的最终 `items` 尚未生成。变量选择器在体内应提供中间变量，例如 `{{ __loop__.vars.total }}` 与 `{{ __loop__.item }}`，并保留旧图使用的 `__data__` 路径。

- [创建、作用域、删除与重开测试](../../scripts/workflow-contracts.test.mjs)
- [多分支汇合测试](../../packages/server/test/workflow-scoped-join.test.ts)
- [画布交互](loop-loop-body-implementation.md)
