const { readFileSync } = require("node:fs");
const path = require("node:path");

// 直接调用 electron-builder 也会复用 dist，旧服务无法解除主进程的启动等待。
module.exports = async () => {
  const entry = path.resolve(__dirname, "../../packages/server/dist/app.js");
  if (!readFileSync(entry, "utf8").includes("flow-spaces:ready")) {
    throw new Error("内嵌服务缺少启动就绪通知，请在项目根目录执行 pnpm build:electron 重新构建。");
  }
};
