# 循环画布

[测试](../../scripts/workflow-contracts.test.mjs)把真实的 [loop 定义](../../apps/web/src/lib/workflow-nodes/definitions/flow-control.ts)交给节点工厂和[画布工具](../../apps/web/src/components/workflow/workflow-canvas-utils.ts)，覆盖边界保护、重开时保留用户插入路径、布局和级联删除。

修改渲染或交互后还要在画布确认三点。

- 选中或拖动 `loop_body` 时，内部节点和连线口仍能收到指针事件。容器应保持在子节点下层，隐藏边不渲染。
- 在内部连线上插入节点后不能留下原直连边。旧图的 handle 可能为 `null` 或 `undefined`，按端点匹配时需视为等价。
- ReactFlow 可能把受保护节点与关联边的删除事件一起发出。拒绝删除节点时也要保留关联边。
