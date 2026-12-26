改前运行 `pnpm preflight` 确认暂存区干净。重大歧义先问，查源后最小改动，多次失败补日志。只提交本次改动，完成后自动提交。

用 CodeGraph、fff、rg 或 grep 搜索。Windows 用 PowerShell 7 和 UTF-8。长期进程交给 procm-mcp。
优先跑相关代码测试，跨包改动跑 `pnpm check:contracts`，非必要不跑全量。前端遵循 `apps/web/AGENTS.md`。

中文简答。开工给【意图】【假设】【验收标准】，交付给【总结】【验收步骤】【后续优化】。
