# Mini App 快速加载

在「设置 → 通用」控制当前浏览器的默认值。生产环境默认开启，开发环境默认关闭。预览右上角的开关按应用保存并覆盖全局设置，详见[偏好测试](../../apps/web/src/stores/mini-app-loading.test.ts)。

React 应用在快速模式下读取[预构建产物](mini-app-packaging.md)。编辑页额外读取源码入口供 Agent 使用。没有可用产物时[回退源码](../../apps/web/src/lib/mini-app-dist.test.ts)，HTML 沿用原入口。

实时编辑时关闭本应用的快速加载或选择「安装开发版」。查看发布效果时重新构建，点击预览右上角的刷新按钮。
