import { useEffect, useState } from 'react';
import { RiInboxLine } from '@remixicon/react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/base/input/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ScrollFade, useScrollFade } from '@/components/foundations/scroll-fade/scroll-fade';
import { fetchWithAuth, getToken } from '@/lib/auth';
import { messages, userSocket } from '@/lib/user-messages';

type Letter = { id: number; sender: string; body: string; source?: string; href?: string; createdAt: number; seen: number };
type Page = { unread: number; more?: boolean; messages: Letter[] };

function Compose({ close }: { close: () => void }) {
  const [apps, setApps] = useState<{ id: string; name: string }[]>([]);
  const [source, setSource] = useState('personal');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetchWithAuth('/api/shares/mini-apps').then(r => r.ok ? r.json() : []).then(setApps)
      .catch(() => toast.error('来源应用加载失败'));
  }, []);
  return (
    <form className="grid gap-4" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      const data = new FormData(event.currentTarget);
      setBusy(true);
      try {
        await messages('send', { to: String(data.get('to')).trim(), body: data.get('body'),
          appId: source === 'personal' ? undefined : source.slice(4) });
        toast.success('消息已发送');
        close();
      } catch (error) {
        toast.error((error as Error).message);
        setBusy(false);
      }
    }}>
      <Input name="to" label="收件人账号" isRequired autoFocus />
      <Select value={source} onValueChange={setSource}>
        <SelectTrigger aria-label="消息来源"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="personal">个人消息</SelectItem>
          {apps.map(app => <SelectItem key={app.id} value={'app:' + app.id}>{app.name}</SelectItem>)}
        </SelectContent>
      </Select>
      <Textarea name="body" aria-label="消息正文" placeholder="写消息…" required rows={5} maxLength={4000} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={close}>取消</Button>
        <Button type="submit" disabled={busy}>发送</Button>
      </div>
    </form>
  );
}

export function Inbox() {
  const [open, setOpen] = useState(false);
  const [compose, setCompose] = useState(false);
  const [page, setPage] = useState<Page>();
  const [unread, setUnread] = useState(0);
  const [failed, setFailed] = useState(false);
  const [history, setHistory] = useState<number[]>([]);
  const [revision, refresh] = useState(0);
  const fade = useScrollFade();
  const token = getToken();
  useEffect(() => {
    if (!token) return;
    const socket = userSocket();
    const update = () => refresh(n => n + 1);
    const off = [socket.on('inbox', update), socket.on('connected', update)];
    return () => off.forEach(fn => fn());
  }, [token]);
  useEffect(() => {
    if (!token) return;
    let live = true;
    const before = history.at(-1);
    const request = open ? messages<Page>(before ? 'inbox?before=' + before : 'inbox')
      : messages<Pick<Page, 'unread'>>('unread');
    request.then(next => {
      if (!live) return;
      setUnread(next.unread);
      setPage('messages' in next ? next as Page : undefined);
      setFailed(false);
    })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [revision, history, token, open]);
  if (!token) return null;
  const label = unread ? '收件箱，' + unread + ' 条未读' : '收件箱';
  const read = (id: number | 'all') => messages('read', { id })
    .then(() => refresh(n => n + 1)).catch(() => toast.error('标记已读失败'));
  return <>
    <Button variant="ghost" size="icon" className="relative size-7" title={label} aria-label={label}
      onClick={() => { setHistory([]); setCompose(false); setOpen(true); }}>
      <RiInboxLine className="size-4" />
      {unread > 0 && <span className="absolute -end-1 -top-1 rounded-full bg-accent-600 px-1 text-caption-2-bold text-text-white">
        {unread > 99 ? '99+' : unread}
      </span>}
    </Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex max-h-[80dvh] flex-col">
        <DialogHeader><DialogTitle>{compose ? '写消息' : '收件箱'}</DialogTitle></DialogHeader>
        {compose ? <Compose close={() => setCompose(false)} /> : <>
          <div className="flex items-center justify-between gap-2">
            <Button size="sm" variant="secondary" disabled={!unread} onClick={() => read('all')}>全部标为已读</Button>
            <Button size="sm" onClick={() => setCompose(true)}>写消息</Button>
          </div>
          <div className="relative flex min-h-0 flex-col">
            <div key={history.length} onScroll={fade.onScroll} className="min-h-0 divide-y divide-separator-border overflow-y-auto">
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
        </>}
      </DialogContent>
    </Dialog>
  </>;
}
