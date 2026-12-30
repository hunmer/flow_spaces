import { useEffect } from 'react';
import { Spinner } from '@/components/base/spinner/spinner';

function previewReadySignal() {
  return (window as Window & {
    electronAPI?: { windowControls?: { previewReady?: () => void } };
  }).electronAPI?.windowControls?.previewReady;
}

export function usePreviewReady(ready: boolean) {
  useEffect(() => {
    if (ready) previewReadySignal()?.();
  }, [ready]);
}

export function PreviewLoading() {
  // 桌面窗口由原生全局加载层覆盖，浏览器和嵌入页共用一个提示。
  if (previewReadySignal()) return null;
  return (
    <div className="flex size-full items-center justify-center">
      <Spinner size="lg" />
    </div>
  );
}
