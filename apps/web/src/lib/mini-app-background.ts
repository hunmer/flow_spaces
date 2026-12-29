import type { MiniAppProject } from '@flow-spaces/sdk';
import { sdk } from './sdk';

// <img> 无法携带 Bearer 凭证，卡片和编辑弹窗共用同一个临时地址。
export function loadMiniAppBackground(
  project: Pick<MiniAppProject, 'id' | 'dirName' | 'backgroundUrl'>,
  setUrl: (url: string | undefined) => void,
) {
  setUrl(undefined);
  if (!project.backgroundUrl) return;

  const controller = new AbortController();
  const path = sdk.miniApp.getBackgroundUrl(project.id, project.dirName);
  let url: string | undefined;
  sdk.http.request(path, { signal: controller.signal })
    .then(response => response.blob())
    .then(blob => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setUrl(url);
    })
    .catch(() => { /* 图片不可用时保留默认背景 */ });

  return () => {
    controller.abort();
    if (url) URL.revokeObjectURL(url);
  };
}
