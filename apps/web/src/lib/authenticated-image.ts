import { sdk } from './sdk';

type Listener = (url: string) => void;
type ImageEntry = {
  controller: AbortController;
  listeners: Set<Listener>;
  url?: string;
};

const images = new Map<string, ImageEntry>();

// 同一插件可能出现在多张卡片和多个节点上，最后一个使用者卸载时再释放图片。
export function loadAuthenticatedImage(path: string, onLoad: Listener) {
  if (!path.startsWith('/api/')) throw new Error('Expected a local API path');
  const http = sdk.http;
  const key = http.baseUrl + path;
  let entry = images.get(key);
  if (!entry) {
    const controller = new AbortController();
    const image: ImageEntry = { controller, listeners: new Set() };
    images.set(key, image);
    entry = image;
    http.request(path, { signal: controller.signal })
      .then(response => response.blob())
      .then(blob => {
        if (controller.signal.aborted) return;
        image.url = URL.createObjectURL(blob);
        for (const notify of image.listeners) notify(image.url);
      })
      .catch(() => {
        // 保留默认图标或背景，允许后续挂载的组件重试。
        if (images.get(key) === image) images.delete(key);
      });
  }

  entry.listeners.add(onLoad);
  if (entry.url) onLoad(entry.url);
  return () => {
    if (!entry.listeners.delete(onLoad) || entry.listeners.size) return;
    if (images.get(key) === entry) images.delete(key);
    entry.controller.abort();
    if (entry.url) URL.revokeObjectURL(entry.url);
  };
}
