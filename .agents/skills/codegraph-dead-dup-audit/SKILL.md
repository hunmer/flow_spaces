---
name: codegraph-dead-dup-audit
description: 删除疑似死函数或合并同名实现前，核对调用方、动态引用与行为等价性。
---

从仓库根运行 `node scripts/symbol-audit.mjs <符号> [目录]`。加 `--definitions=N` 断言 JS/TS 实现数，删除后加 `--absent` 断言无文本命中。导出符号先查全仓，避免遗漏跨包调用。

`mentions` 含字符串、注释与文档。零命中仍需用 CodeGraph 或源码核对别名、动态拼接和仓外消费者。保留对外导出名。

合并前用测试锁定递归条件、顺序、返回值、短路、异步和环处理。只有语义一致的同步访问器才共享遍历。报告保留差异的文件位置、原因及验证结果。
