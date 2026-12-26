<!-- boardui:rules:start -->
# BoardUI

- 优先复用 `@/components/{base,application}`，表单扩展 React Aria 组件。缺组件用 BoardUI MCP 或 `npx boardui@latest add <name>`。
- 颜色、组合字号查 `src/styles/boardui/{theme,typography}.css`。用 `@/utils/cx` 合并类，图标传 `@remixicon/react` 组件引用。根目录运行 `node scripts/boardui.mjs` 检查增量。
- 间距优先用标准 gap，卡片用 `rounded-3xl border-border-button-default`，保留键盘焦点环。内部滚动区复用 `foundations/scroll-fade` 的 `ScrollFade` 和 `useScrollFade`，标题和遮罩放在滚动区外。
- RTL 用 `foundations/direction` 的 DirectionProvider 指定 locale，同步 html 的 lang/dir 和自定义 portal 的方向。逻辑边距与导航图标随方向镜像，画布和测量坐标保持物理方向，代码、邮箱和网址保持 LTR，混排用 bdi。
<!-- boardui:rules:end -->
