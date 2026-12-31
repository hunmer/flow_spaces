import { createMiniAppMessaging } from '@/lib/user-messages';
import { lazy, Suspense, useEffect, useMemo, useState, type ComponentProps } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslations } from 'next-intl';
import { ReactFlow, Background, Controls, type Node, type Edge } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { MiniAppPreviewHeader } from '@/components/mini-apps/mini-app-preview/header';
import { useMiniAppTheme } from '@/stores/mini-app-theme';
import { MiniAppRenderer } from '@/components/mini-apps/mini-app-renderer';
import { createSharedAgent } from '@/lib/shared-mini-app-agent';
import { ButtonLink } from '@/components/base/buttons/button';
import { authHeaders, fetchWithAuth } from '@/lib/auth';
import { loginHrefWithRef } from '@/lib/routes';
import { resolveServerAssetUrl } from '@/lib/server';
import { createSharedApi } from '@/lib/shared-mini-app';
import { sdk } from '@/lib/sdk';

const AgentControls = lazy(() => import('@/components/mini-apps/mini-app-preview/agent-chat-ui')
  .then(module => ({ default: module.MiniAppAgentControls })));
const AgentDock = lazy(() => import('@/components/mini-apps/mini-app-preview/agent-chat-ui')
  .then(module => ({ default: module.MiniAppAgentDock })));

type Content = { name: string } & (
  | { kind: 'workflow'; nodes: Node[]; edges: Edge[] }
  | ({ kind: 'miniapp'; workspaceTicket?: string; allowAssistant?: boolean; messagingAppId?: string; allowCollaboration?: boolean } & Omit<ComponentProps<typeof MiniAppRenderer>, 'onError'>)
);

export default function PublicShare({ shareKey }: { shareKey: string }) {
  const navigate = useNavigate();
  const t = useTranslations('mini-apps');
  const disabledMessage = t('preview.disabled');
  const componentProps = useMemo(() => ({
    async getSharedStats({ start, end }: { start: number; end: number }) {
      const range = new URLSearchParams({ start: String(start), end: String(end) });
      const response = await fetchWithAuth('/api/shares/' + encodeURIComponent(shareKey) + '/stats?' + range);
      if (!response.ok) throw Error('统计不可用，请检查登录账号和分享权限');
      return response.json();
    },
  }), [shareKey]);
  const [content, setContent] = useState<Content>();
  const [revision, setRevision] = useState(0);
  const theme = useMiniAppTheme('share:' + shareKey);
  const ticket = content?.kind === 'miniapp' && content.workspaceTicket;
  const [assistantOpen, setAssistantOpen] = useState(false);
  const enabled = content?.kind === 'miniapp' && content.allowAssistant;
  const assistant = useMemo(() => enabled ? createSharedAgent(shareKey) : undefined, [enabled, shareKey]);
  const messaging = useMemo(() => content?.kind === 'miniapp' && content.messagingAppId
    ? createMiniAppMessaging(content.messagingAppId, content.allowCollaboration === true) : undefined, [content]);
  useEffect(() => () => messaging?.dispose(), [messaging]);
  const sharedApi = useMemo(() => ticket || assistant || messaging ? {
    ...messaging?.api,
    ...(ticket && createSharedApi(shareKey, ticket)), ...assistant?.host,
  } : undefined, [shareKey, ticket, assistant, messaging]);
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
      const next = await res.json();
      if (!controller.signal.aborted) setContent(next);
    }).catch(() => { if (!controller.signal.aborted) setError('链接不可用或已撤销'); });
    return () => controller.abort();
  }, [shareKey, navigate, disabledMessage, revision]);
  return (
    <main className="flex h-full flex-col bg-background-primary-default text-text-primary">
      <MiniAppPreviewHeader
        showInbox={!!username}
        title={content?.name ?? 'Flow Spaces'}
        theme={content?.kind === 'miniapp' ? theme : undefined}
        reloading={!content && !error}
        onReload={() => {
          setError(null);
          setContent(undefined);
          setAssistantOpen(false);
          setRevision(value => value + 1);
        }}
        start={
          <ButtonLink variant="ghost" size="small" className="min-w-0 max-w-full" href="/account">
            <bdi className="truncate">{username ?? '账号'}</bdi>
          </ButtonLink>
        }
      >
        {assistant && (
          <Suspense fallback={null}>
            <AgentControls projectId={'share:' + shareKey} shared={assistant}
              dockOpen={assistantOpen} onToggleDock={() => setAssistantOpen(open => !open)} />
          </Suspense>
        )}
        <ButtonLink variant="secondary" size="small" href={loginHrefWithRef()}>{username ? '切换账号' : '登录 / 注册'}</ButtonLink>
      </MiniAppPreviewHeader>
      {error && <p role="alert" className="p-6 text-center text-body-regular">{error}</p>}
      <div className="relative flex min-h-0 flex-1">
        <div className="min-w-0 flex-1">
          {content?.kind === 'workflow' && <ReactFlow nodes={content.nodes} edges={content.edges} fitView
            nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} deleteKeyCode={null}>
            <Background /><Controls showInteractive={false} />
          </ReactFlow>}
          {content?.kind === 'miniapp' && <MiniAppRenderer {...content}
            themeOverride={theme.mode === 'follow' ? undefined : theme.mode}
            sharedApi={sharedApi} componentProps={ticket ? undefined : componentProps} onError={setError} />}
        </div>
        {assistant && assistantOpen && (
          <aside className="w-96 max-w-full shrink-0 max-md:absolute max-md:inset-y-0 max-md:end-0 max-md:z-30">
            <Suspense fallback={<p role="status" className="p-4">{t('agent.loading')}</p>}>
              <AgentDock projectId={'share:' + shareKey} shared={assistant} onClose={() => setAssistantOpen(false)} />
            </Suspense>
          </aside>
        )}
      </div>
    </main>
  );
}
