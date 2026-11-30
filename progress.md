# 进度
- 本地页增加检查更新按钮和逐项更新入口；商店状态优先比较 MD5。
- 独立 GitHub 仓库从已保存 app.json 来源检查 checksums.json；商店按来源共享一次请求。
- 更新保留开发版模式；安装成功后提交 MD5，重启重建索引保留来源和 MD5。
- game-asset-canvas pack.mjs 已生成 app.json、checksums.json；商店 generate-index.mjs 已生成 checksums.json（12 项），通过临时目录生成，保留原有本地 index.json。
- SDK 构建、web/server 类型检查、8 项定向测试、源码与路径改动的生成器测试均通过。
- 发布时需要同步提交远端 checksum 与安装清单；使用说明见 docs/mini-app-updates.md。

## 安装更新按钮进度
- 服务端通过同一安装接口按 Accept 协商 SSE，发送真实文件处理进度；旧 JSON 调用保持兼容。
- SDK 增加可选进度回调，详情页普通安装、开发版安装及本地更新按钮显示百分比和完成数。
- SDK 构建、前后端类型检查、3 项定向测试通过，覆盖实时到达、增量跳过、开发版文件数、流分片、断流及错误恢复。

## 外部 Mini App 注册列表
- 在 flow-spaces-mini-apps/external-apps.json 登记固定 GitHub 地址，已加入 game-asset-canvas。
- 商店并行加载两份列表，拉取外部 app.json 后按 ID 合并，外部配置优先；外部注册表的镜像选择不会改变内部安装源。
- 外部条目保留独立安装来源及插件、入口、开发版文件；README 和图标从独立仓库加载。
- 12 项合并/更新测试、前端类型检查通过；实际本地 game-asset-canvas 清单适配验证通过。

## 添加本地应用
- 导入菜单在桌面和移动端增加本地目录选择对话框，复用 FolderPicker。
- 注册 localPath 并直接在原目录预览、读写源码和数据库；注册不会改写 manifest 或复制文件，重启保留关联。
- 本地应用移除只解除关联；自动检查更新跳过本地应用，商店与 ZIP 覆盖安装会拒绝写入本地目录。
- SDK 构建、web/server 类型检查、15 项定向测试通过（数据库测试使用与原生模块 ABI 一致的 Homebrew Node 25）。

## Mini App 快速加载（2026-11-28）
- 开始接入快速加载偏好和实际运行链路；保留工作区已有 Electron 与 popover 改动。
- 已完成总开关、单应用覆盖、跨窗口同步，以及预览/编辑页 dist 分流与重新加载。
- 已添加固定 dist 读取接口、CommonJS 执行分支和构建脚本；开始定向验证。
- 完成：5 项定向测试通过；SDK 构建、web/server 类型检查与差异空白检查通过。增加使用说明 docs/mini-app-fast-loading.md。

## Mini App 商店安装版本（2026-11-30）
- 已确认普通安装会下载 files 中同时列出的源码和 dist。开始修改服务端文件选择及商店入口。
- 安装按已发布的 React 产物选择文件。商店详情可切换安装类型，独立预览和编辑器根据安装类型选取入口。
- Git 将 CRLF 误判为行尾空白，差异检查使用 `core.whitespace=cr-at-eol` 保留原换行格式。
- 商店、流式安装、dist 和 Agent 定向测试共 16 项通过。Agent 目录用例依赖本地样本，验证时在临时目录补齐。
- Web 快速加载与构建产物 5 项测试、Web 和 Server 类型检查通过。当前本地商店清单中 AI 音乐已列出根目录构建产物。

## Mini App 全量构建与打包指南（2026-11-30）
- 11 个商店应用和画布根 bundle 已构建。AI 图片与视频的现有 JSX 有一处重复 className 构建告警。
- 更新两仓清单。商店索引生成跳过无 manifest 的目录，避免把 node_modules 识别为应用。
- 画布提交清单补入 48 个此前未跟踪的内嵌产物，排除了本地缓存和子模块内容。
- 13 个 bundle 通过宿主加载器的模块求值检查。首次检查缺少宿主 UI 全局对象，补齐运行环境后通过。
- 逐文件比对 219 个商店路径、1766 个画布路径的 MD5 和暂存 Git 对象，均一致。安装和 dist 定向测试及 Server 类型检查通过。
- 指南已添加至 docs/miniapp，并从主 README 链接。文档目录中原有两份文档的移动保留为用户工作区改动。
