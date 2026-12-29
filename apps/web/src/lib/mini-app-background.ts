import type { MiniAppProject } from '@flow-spaces/sdk';
import { sdk } from './sdk';
import { loadAuthenticatedImage } from './authenticated-image';

// <img> 无法携带 Bearer 凭证，卡片和编辑弹窗共用同一个临时地址。
export function loadMiniAppBackground(
  project: Pick<MiniAppProject, 'id' | 'dirName' | 'backgroundUrl'>,
  setUrl: (url: string | undefined) => void,
) {
  setUrl(undefined);
  if (!project.backgroundUrl) return;

  const path = sdk.miniApp.getBackgroundUrl(project.id, project.dirName);
  return loadAuthenticatedImage(path, setUrl);
}
