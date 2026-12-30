import { useEffect, useMemo, useState, type ComponentProps } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslations } from 'next-intl';
import { ReactFlow, Background, Controls, type Node, type Edge } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { MiniAppRenderer } from '@/components/mini-apps/mini-app-renderer';
import { ButtonLink } from '@/components/base/buttons/button';
import { authHeaders, fetchWithAuth } from '@/lib/auth';
import { loginHrefWithRef } from '@/lib/routes';
import { resolveServerAssetUrl } from '@/lib/server';
import { createSharedApi } from '@/lib/shared-mini-app';
import { sdk } from '@/lib/sdk';

type Content = { name: string } & (
  | { kind: 'workflow'; nodes: Node[]; edges: Edge[] }
  | ({ kind: 'miniapp'; workspaceTicket?: string } & Omit<ComponentProps<typeof MiniAppRenderer>, 'onError'>)
);

export default function PublicShare({ shareKey }: { shareKey: string }) {
  const navigate = useNavigate();
  const disabledMessage = useTranslations('mini-apps')('preview.disabled');
  const componentProps = useMemo(() => ({
    async getSharedStats({ start, end }: { start: number; end: number }) {
      const range = new URLSearchParams({ start: String(start), end: String(end) });
      const response = await fetchWithAuth('/api/shares/' + encodeURIComponent(shareKey) + '/stats?' + range);
      if (!response.ok) throw Error('统计不可用，请检查登录账号和分享权限');
      return response.json();
    },
  }), [shareKey]);
  const [content, setContent] = useState<Content>();
  const ticket = content?.kind === 'miniapp' && content.workspaceTicket;
  const sharedApi = useMemo(() => ticket ? createSharedApi(shareKey, ticket) : undefined, [shareKey, ticket]);
  const [username, setUsername] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    sdk.auth.me().then(user => {
      if (!controller.signal.aborted) setUsername(user.displayName || user.username);
    }).catch(() => {});
    fetch(resolveServerAssetUrl('/api/shares/' + encodeURIComponent(shareKey)), {
      headers: authHeaders(), signal: controller.signal,
    }).then(async res => {
      if (res.status === 401 || res.status === 403) {
        const { minimum, requireLogin, disabled, restricted } = await res.json();
        if (controller.signal.aborted) return;
        if (disabled) return setError(disabledMessage);
        if (requireLogin) {
          navigate(loginHrefWithRef(), { replace: true });
          return;
        }
        if (restricted) return setError('此链接仅限指定用户查看，请切换到已获授权的账号。');
        const required = minimum === 'root' ? 'root 权限' : minimum + ' 或更高权限';
        return setError('此链接需要 ' + required + '，请登录符合条件的账号。');
      }
      if (!res.ok) throw Error();
      setContent(await res.json());
    }).catch(() => { if (!controller.signal.aborted) setError('链接不可用或已撤销'); });
    return () => controller.abort();
  }, [shareKey, navigate, disabledMessage]);
  return (
    <main className="flex h-full flex-col bg-background-primary-default text-text-primary">
      <header className="flex items-center gap-3 border-b border-separator-border px-4 py-2">
        <h1 className="me-auto truncate text-headline-medium">{content?.name ?? 'Flow Spaces'}</h1>
        <ButtonLink variant="ghost" size="small" href="/account"><bdi>{username ?? '账号'}</bdi></ButtonLink>
        <ButtonLink variant="secondary" size="small" href={loginHrefWithRef()}>{username ? '切换账号' : '登录 / 注册'}</ButtonLink>
      </header>
      {error && <p role="alert" className="p-6 text-center text-body-regular">{error}</p>}
      <div className="min-h-0 flex-1">
        {content?.kind === 'workflow' && <ReactFlow nodes={content.nodes} edges={content.edges} fitView
          nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} deleteKeyCode={null}>
          <Background /><Controls showInteractive={false} />
        </ReactFlow>}
        {content?.kind === 'miniapp' && <MiniAppRenderer {...content} sharedApi={sharedApi} componentProps={sharedApi ? undefined : componentProps} onError={setError} />}
      </div>
    </main>
  );
}
