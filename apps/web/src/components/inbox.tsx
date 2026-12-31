import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { create } from 'zustand';
import { RiInboxLine } from '@remixicon/react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ScrollFade, useScrollFade } from '@/components/foundations/scroll-fade/scroll-fade';
import { getToken } from '@/lib/auth';
import { isLoginPath } from '@/lib/routes';
import { getNotificationPermission, requestNotificationPermission, sendNativeNotification } from '@/lib/native-notification';
import { messages, userSocket } from '@/lib/user-messages';

type Notice = { id: number; sender: string; body: string; source?: string; href?: string };
type Letter = Notice & { createdAt: number; seen: number };
type Page = { unread: number; more?: boolean; messages: Letter[] };

const useInbox = create<{ unread: number; open: boolean; history: number[] }>(() => ({
  unread: 0, open: false, history: [],
}));

function openInbox(id?: number) {
  useInbox.setState({ open: true, history: id ? [id + 1] : [] });
}

export function Inbox() {
  const unread = useInbox(state => state.unread);
  if (!getToken()) return null;
  const label = unread ? '收件箱，' + unread + ' 条未读' : '收件箱';
  return (
    <span className="relative inline-flex shrink-0">
      <Button variant="ghost" size="icon" className="size-7" title={label} aria-label={label}
        onClick={() => openInbox()}>
        <RiInboxLine className="size-4" />
      </Button>
      {unread > 0 && <span aria-hidden="true"
        className="pointer-events-none absolute -end-2 -top-1.5 z-10 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-600 px-1 text-caption-2-bold text-text-white">
        {unread > 99 ? '99+' : unread}
      </span>}
    </span>
  );
}

// One listener and dialog per page, even when several headers expose an inbox.
export function InboxCenter() {
  const { pathname } = useLocation();
  const token = isLoginPath(pathname) ? null : getToken();
  const { open, history, unread } = useInbox();
  const before = history.at(-1);
  const setHistory = (history: number[]) => useInbox.setState({ history });
  const [page, setPage] = useState<Page>();
  const [failed, setFailed] = useState(false);
  const [revision, refresh] = useState(0);
  const [askPermission, setAskPermission] = useState(false);
  const fade = useScrollFade();
  const read = (id: number | 'all') => messages('read', { id })
    .then(() => refresh(n => n + 1)).catch(() => toast.error('标记已读失败'));

  useEffect(() => {
    if (!token) return;
    const socket = userSocket();
    let live = true;
    const update = () => refresh(n => n + 1);
    const off = socket.on('inbox', data => {
      if (getToken() !== token) return;
      update();
      if (!data) return; // Read receipts only refresh badges.
      const item = data as Notice;
      const title = item.source ? item.source + ' · ' + item.sender : item.sender + ' 发来消息';
      const body = item.body.slice(0, 200);
      const onClick = () => {
        if (!live || getToken() !== token) return;
        void read(item.id);
        if (item.href) window.open(item.href, '_blank', 'noopener,noreferrer');
        else openInbox(item.id);
      };
      const fallback = () => {
        if (live && getToken() === token) toast(title, {
          description: body, action: { label: item.href ? '打开应用' : '查看消息', onClick },
        });
      };
      void sendNativeNotification(title, body, { tag: 'inbox-' + item.id, onClick, onError: fallback }).catch(fallback);
    });
    const connected = socket.on('connected', update);
    return () => {
      live = false;
      off();
      connected();
      useInbox.setState({ unread: 0, open: false, history: [] });
      setPage(undefined);
    };
  }, [token]);
  useEffect(() => {
    if (open) void getNotificationPermission().then(status => setAskPermission(status === 'default'));
  }, [open]);
  useEffect(() => {
    if (!token) return;
    let live = true;
    const request = open ? messages<Page>(before ? 'inbox?before=' + before : 'inbox')
      : messages<Pick<Page, 'unread'>>('unread');
    request.then(next => {
      if (!live) return;
      useInbox.setState({ unread: next.unread });
      setPage('messages' in next ? next as Page : undefined);
      setFailed(false);
    })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [revision, before, token, open]);
  if (!token) return null;
  return (
    <Dialog open={open} onOpenChange={open => useInbox.setState({ open })}>
      <DialogContent className="flex max-h-[80dvh] flex-col">
        <DialogHeader><DialogTitle>收件箱</DialogTitle></DialogHeader>
        <div className="flex items-center justify-between gap-2">
          <Button size="sm" variant="secondary" disabled={!unread} onClick={() => read('all')}>全部标为已读</Button>
          {askPermission && <Button size="sm" variant="secondary" onClick={() => {
            void requestNotificationPermission().then(() => setAskPermission(false))
              .catch(() => toast.error('无法开启桌面通知'));
          }}>开启桌面通知</Button>}
        </div>
        <div className="relative flex min-h-0 flex-col">
          <div key={before ?? 'latest'} onScroll={fade.onScroll} className="min-h-0 divide-y divide-separator-border overflow-y-auto">
            {failed ? <Button onClick={() => refresh(n => n + 1)}>加载失败，重试</Button> :
              !page?.messages.length ? <p className="py-6 text-center text-text-secondary">{page ? '暂无消息' : '加载中…'}</p> :
              page.messages.map(item => <article key={item.id} className="grid gap-2 py-3">
                <div className="flex items-center gap-2 text-caption-1-regular text-text-secondary">
                  {!item.seen && <span className="size-2 shrink-0 rounded-full bg-accent-600" />}
                  <bdi className="truncate">{item.sender} · {item.source || '个人消息'}</bdi>
                  <time className="ms-auto shrink-0">{new Date(item.createdAt).toLocaleString()}</time>
                </div>
                <p className="whitespace-pre-wrap break-words text-body-regular">{item.body}</p>
                <div className="flex gap-2">
                  {item.href && <a className="text-accent-600 underline" target="_blank" rel="noreferrer" href={item.href}
                    onClick={() => { if (!item.seen) void read(item.id); }}>打开{item.source}</a>}
                  {!item.seen && <Button className="ms-auto" variant="ghost" size="sm" onClick={() => read(item.id)}>标为已读</Button>}
                </div>
              </article>)}
          </div>
          <ScrollFade progress={fade.progress} />
        </div>
        <div className="flex justify-end gap-2">
          {!!history.length && <Button size="sm" variant="secondary" onClick={() => setHistory(history.slice(0, -1))}>上一页</Button>}
          {page?.more && <Button size="sm" variant="secondary"
            onClick={() => setHistory([...history, page.messages.at(-1)!.id])}>下一页</Button>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
