import { fileURLToPath, URL } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import inspectorPlugin from "./inspector-babel-plugin";
import { inspectorServer } from "@react-dev-inspector/vite-plugin";

/**
 * Dev proxy target: flow-spaces server.
 * Override with SERVER_URL env var if needed.
 */
const SERVER_TARGET = process.env.SERVER_URL || "http://127.0.0.1:3110";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig(({ command }) => {
  const isDev = command === "serve";
  return {
  plugins: [
    react({
      // dev-inspector（组件源码定位）：babel 阶段往 JSX 注入
      // data-inspector-relative-path/-line/-column；仅开发态启用，
      // 生产构建保持原 babel 流程不受影响。
      ...(isDev
        ? { babel: { plugins: [[inspectorPlugin, { excludes: [/[\\/]node_modules[\\/]/] }]] } }
        : {}),
    }),
    tailwindcss(),
    // dev-inspector 服务端：dev server 挂载 launchEditorMiddleware，
    // 前端 gotoServerEditor 通过 /__launch-editor 打开 IDE。configureServer
    // 仅 dev server 生效，无需再判环境。
    inspectorServer(),
  ],
  resolve: {
    alias: [
      // 开发时直接加载工作区源码，修改 SDK / shared 后无需预编译。
      ...(isDev ? [
        { find: "@flow-spaces/sdk", replacement: r("../../packages/sdk/src/index.ts") },
        { find: "@flow-spaces/shared", replacement: r("../../packages/shared/src/index.ts") },
      ] : []),
      // `@` → src (same convention as the original project)
      { find: "@", replacement: r("./src") },
      // `next/*` → compatibility shims (see MIGRATION-NOTES.md)
      // resolver appends the extension (.ts) automatically.
      { find: /^next\/(.*)$/, replacement: r("./src/shims/next") + "/$1" },
      // `next-intl` → pure React provider shim (locale fixed via provider)
      { find: /^next-intl$/, replacement: r("./src/shims/next-intl.tsx") },
    ],
  },
  define: {
    // The only NEXT_PUBLIC_* var used by the original codebase
    // (src/lib/server.ts, src/proxy.ts). Empty string → fall back to
    // 页面 origin（生产）或 hostname + 开发后端端口（开发）。
    "process.env.NEXT_PUBLIC_SERVER_URL": JSON.stringify(
      process.env.NEXT_PUBLIC_SERVER_URL ?? "",
    ),
  },
  // 保留 Rollup 的动态导入边界，避免首页预加载编辑器依赖。
  server: {
    // 与 Electron 的 DEV_URL 保持一致，避免 localhost 仅监听 IPv6 ::1。
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": { target: SERVER_TARGET, changeOrigin: true },
      "/ws": { target: SERVER_TARGET, changeOrigin: true, ws: true },
      "/public": { target: SERVER_TARGET, changeOrigin: true },
      "/static": { target: SERVER_TARGET, changeOrigin: true },
      // 本地模板商店静态路由（serve packages/templates；workflows/plugins/mini-app 已拆分走仓库路由）
      "/agents-store": { target: SERVER_TARGET, changeOrigin: true },
    },
  },
  };
});
