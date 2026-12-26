# 本地测试 Server 插件

[测试工具](../../packages/server/src/dev/plugin-test-harness.ts)直接加载插件目录中的 `actions.js`，无需安装插件或启动 Web、Electron。仅测试可信代码。

在仓库根目录执行以下命令，将第一个路径替换为本机 [fetch 插件](https://github.com/hunmer/flow-spaces-plugins) 的绝对路径。其余相对路径以 `packages/server` 为准。

```sh
pnpm --filter @flow-spaces/server dev:plugin -- --plugin "/absolute/path/to/fetch" --test src/dev/plugin-tests/fetch-mock.test.ts --config "@src/dev/plugin-tests/fetch-config.json" --mock-api src/dev/plugin-tests/fetch-mock-api.ts
```

按[示例](../../packages/server/src/dev/plugin-tests/fetch-mock.test.ts)编写独立的 `default(plugin)` 或 `run(plugin)` 测试。用 `--mock-api` 覆盖[宿主方法](../../packages/server/src/dev/plugin-tests/fetch-mock-api.ts)，避免真实外部请求。配置支持 JSON 对象或 `@文件`，调用参数优先于配置。快速查看可用动作时把 `--test 文件` 换成 `--code "return plugin.listActions()"`。
