import { useEffect, useState, type ComponentProps } from 'react';
import { ReactFlow, Background, Controls, type Node, type Edge } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { MiniAppRenderer } from '@/components/mini-apps/mini-app-renderer';
import { ButtonLink } from '@/components/base/buttons/button';
import { authHeaders } from '@/lib/auth';
import { loginHrefWithRef } from '@/lib/routes';
import { resolveServerAssetUrl } from '@/lib/server';

type Content = { name: string } & (
  | { kind: 'workflow'; nodes: Node[]; edges: Edge[] }
  | ({ kind: 'miniapp' } & Omit<ComponentProps<typeof MiniAppRenderer>, 'onError'>)
);

export default function PublicShare({ shareKey }: { shareKey: string }) {
  const [content, setContent] = useState<Content>();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch(resolveServerAssetUrl('/api/shares/' + encodeURIComponent(shareKey)), {
      headers: authHeaders(), signal: controller.signal,
    }).then(async res => {
      if (res.status === 401 || res.status === 403) {
        const { minimum } = await res.json();
        return setError('此链接需要 ' + minimum + ' 或更高权限，请登录符合条件的账号。');
      }
      if (!res.ok) throw Error();
      setContent(await res.json());
    }).catch(() => { if (!controller.signal.aborted) setError('链接不可用或已撤销'); });
    return () => controller.abort();
  }, [shareKey]);
  return (
    <main className="flex h-full flex-col bg-background-primary-default text-text-primary">
      <header className="flex items-center gap-3 border-b border-separator-border px-4 py-2">
        <h1 className="me-auto truncate text-headline-medium">{content?.name ?? 'Flow Spaces'}</h1>
        <ButtonLink variant="ghost" size="small" href="/account">账号</ButtonLink>
        <ButtonLink variant="secondary" size="small" href={loginHrefWithRef()}>登录 / 注册</ButtonLink>
      </header>
      {error && <p role="alert" className="p-6 text-center text-body-regular">{error}</p>}
      <div className="min-h-0 flex-1">
        {content?.kind === 'workflow' && <ReactFlow nodes={content.nodes} edges={content.edges} fitView
          nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} deleteKeyCode={null}>
          <Background /><Controls showInteractive={false} />
        </ReactFlow>}
        {content?.kind === 'miniapp' && <MiniAppRenderer {...content} onError={setError} />}
      </div>
    </main>
  );
}
