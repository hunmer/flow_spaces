# 浏览器 SDK 演示

在仓库根目录执行 `pnpm build:packages`，再从 `packages/sdk/` 启动静态 HTTP 服务，例如 `python -m http.server 8080`。打开 [演示首页](http://localhost:8080/demo/)，填入后端地址，测试连通后登录。演示页会将令牌写入当前站点的 localStorage。

首页链接到各模块。打开控制台查看请求日志。修改 SDK 后重新构建并刷新页面。

演示直接导入 `dist/index.js`。[浏览器导入检查](../../../scripts/architecture.test.mjs)验证依赖，[SDK 测试](../../../scripts/sdk.test.mjs)验证入口、参数编码和登录失效处理。
