# 输出字段

[OUTPUT_FIELD_TYPES](../../packages/shared/src/types/workflow.ts) 同时定义 `OutputField.type` 和[编辑器选项](../../apps/web/src/components/workflow/workflow-properties-utils.ts)。[测试](../../scripts/workflow-contracts.test.mjs)逐项检查列表解析与变量表达式保留。

`outputs` 供下游变量选择器读取，执行器或插件需返回同名字段。动态代码变更后同步更新实例的 `data.outputs`。嵌套媒体用 `children` 描述，预览器才能找到资源。

```js
const outputs = [{ key: 'data', type: 'object', children: [
  { key: 'images', type: 'image[]' },
  { key: 'audioUrl', type: 'audio' },
] }]
// 对应的执行结果
const result = { data: { images: ['https://example.com/a.png'], audioUrl: 'https://example.com/a.mp3' } }
```
