# Mini App 更新检查

「检查更新」比较安装来源的 `checksums.json` 与已安装校验值，点击更新才下载完整的 `files.json`。版本号相同也可更新。

[发布时](mini-app-packaging.md)按 `{ "<app-id>": "<32 位 MD5>" }` 生成校验清单，商店放在各应用目录的父目录，独立仓库与 `manifest.json` 同级。整体校验包含运行文件及开发文件的路径、内容校验值，排除生成的清单自身。

[客户端测试](../../apps/web/src/lib/mini-app-updates.test.ts)覆盖代理、分支、旧版来源与清单不一致。[服务端测试](../../packages/server/test/mini-app-store-install.test.ts)覆盖失败重试和开发版偏好持久化。
