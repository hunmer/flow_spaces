// 监听在 spawn 后立即注册，避免 Chromium 初始化期间错过就绪通知。
export function waitForEmbeddedServer(child, timeoutMs = 30000) {
  return new Promise((resolve) => {
    const finish = (ready) => {
      clearTimeout(timer);
      child.off("message", onMessage);
      child.off("exit", onFailure);
      child.off("error", onFailure);
      resolve(ready);
    };
    const onMessage = (message) => {
      if (message?.type === "flow-spaces:ready") finish(true);
    };
    const onFailure = () => finish(false);
    const timer = setTimeout(onFailure, timeoutMs);
    child.on("message", onMessage);
    child.once("exit", onFailure);
    child.once("error", onFailure);
  });
}
