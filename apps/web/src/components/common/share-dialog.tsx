import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { CopyButton } from '@/components/ui/copy-button';
import { Button } from '@/components/base/buttons/button';
import { Checkbox } from '@/components/base/checkbox/checkbox';
import { Input } from '@/components/base/input/input';
import { ScrollFade, useScrollFade } from '@/components/foundations/scroll-fade/scroll-fade';
import { fetchWithAuth } from '@/lib/auth';
import { sdk } from '@/lib/sdk';
import { getActiveServerUrl, loadActiveId } from '@/lib/server';

interface ShareDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  kind: 'workflow' | 'miniapp';
  id: string;
  requireLogin?: boolean;
  enableAgents?: boolean;
}

export function ShareDialog({ open, onOpenChange, title, kind, id, requireLogin, enableAgents }: ShareDialogProps) {
  const path = '/api/shares/manage/' + kind + '/' + encodeURIComponent(id);
  const [link, setLink] = useState<{ role: string; key: string; userIds?: string[]; allowAssistant?: boolean } | null>(null);
  const [allowAssistant, setAllowAssistant] = useState(false);
  const [role, setRole] = useState('user');
  const [specific, setSpecific] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [accounts, setAccounts] = useState<Awaited<ReturnType<typeof sdk.auth.users>>>();
  const [query, setQuery] = useState('');
  const fade = useScrollFade();
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    let active = true;
    setBusy(true);
    setError('');
    setLink(null);
    setAllowAssistant(false);
    setLoaded(false);
    setSpecific(false);
    setAccounts(undefined);
    setQuery('');
    fetchWithAuth(path).then(async res => {
      if (!res.ok) throw Error();
      const data = await res.json();
      if (!active) return;
      setLink(data);
      setAllowAssistant(!!enableAgents && data?.allowAssistant === true);
      setRole(data?.role ?? 'user');
      setSpecific(!!data?.userIds);
      setSelected(data?.userIds ?? []);
      setLoaded(true);
    }).catch(() => { if (active) setError('无法读取分享设置'); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [open, path, enableAgents]);

  useEffect(() => {
    if (!open || !specific || accounts) return;
    let active = true;
    sdk.auth.users().then(users => {
      if (active) setAccounts(users);
    }).catch(() => { if (active) setError('无法读取账号列表，请重新打开分享设置'); });
    return () => { active = false; };
  }, [open, specific, accounts]);

  async function save(method: 'PUT' | 'DELETE') {
    setBusy(true);
    setError('');
    try {
      const res = await fetchWithAuth(path, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
          ...(specific ? { userIds: selected } : { role }),
          ...(kind === 'miniapp' && enableAgents && { allowAssistant }),
        }),
      });
      if (res.status === 409) return setError(kind === 'workflow' ? '请先在工作流信息中开启发布' : '请先在应用中启用 AI 助手');
      if (res.status === 400 && specific) return setError('所选账号已变更，请重新打开分享设置');
      if (!res.ok) throw Error();
      if (method === 'DELETE') setAllowAssistant(false);
      setLink(method === 'DELETE' ? null : await res.json());
    } catch { setError('无法更新分享设置'); }
    finally { setBusy(false); }
  }
  const base = loadActiveId() === 'default' ? window.location.origin : getActiveServerUrl();
  const url = link ? base + '/share/' + link.key : '';
  const unchanged = !!link?.allowAssistant === allowAssistant && (specific
    ? link?.userIds?.length === selected.length && selected.every(id => link.userIds?.includes(id))
    : !link?.userIds && link?.role === role);
  const keyword = query.trim().toLowerCase();
  const matches = accounts?.filter(user => user.id && [user.username, user.displayName].some(v => v?.toLowerCase().includes(keyword)));
  const removed = accounts ? selected.filter(id => !accounts.some(user => user.id === id)) : [];
  const disabled = busy || !loaded;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-5 overflow-y-auto sm:max-w-lg sm:p-8">
        <DialogHeader className="pb-0"><DialogTitle>分享「{title}」</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3" role="group" aria-label="查看范围">
          {[false, true].map(mode => <Button key={String(mode)} variant={specific === mode ? 'primary' : 'secondary'}
            aria-pressed={specific === mode} disabled={disabled}
            onClick={() => { setSpecific(mode); setError(''); fade.reset(); }}>{mode ? '指定用户' : '按等级'}</Button>)}
        </div>
        {specific ? <>
          <p className="text-body-regular text-text-secondary">仅选中的账号登录后可查看 · 已选 {selected.length} 人</p>
          <Input aria-label="搜索账号或昵称" placeholder="搜索账号或昵称" value={query}
            onChange={value => { setQuery(value); fade.reset(); }} />
          <div className="relative shrink-0">
            <div key={query} onScroll={fade.onScroll} className="grid max-h-[30vh] gap-3 overflow-y-auto p-1">
              {!accounts && !error && <p role="status">正在读取账号…</p>}
              {matches?.length === 0 && <p className="text-body-regular text-text-secondary">没有匹配的账号</p>}
              {matches?.map(({ id, displayName, role: level }) => id && (
                <Checkbox key={id} className="min-w-0 py-2" isDisabled={busy} isSelected={selected.includes(id)}
                  onChange={checked => setSelected(previous => checked ? [...previous, id] : previous.filter(v => v !== id))}>
                  <bdi className="break-all">{displayName ? displayName + ' @' + id : id}</bdi>
                  <span className="ms-2 text-caption-1-regular text-text-tertiary">{level}</span>
                </Checkbox>
              ))}
              {removed.map(id => <Checkbox key={id} isSelected isDisabled={busy}
                onChange={() => setSelected(previous => previous.filter(v => v !== id))}>{id}（已删除，请取消勾选）</Checkbox>)}
            </div>
            <ScrollFade progress={fade.progress} />
          </div>
        </> : <>
          <p className="text-body-regular text-text-secondary">最低查看等级 · {requireLogin ? "本应用需要登录认证，guest 链接也需登录" : "guest 无需登录"}</p>
          <div className="flex flex-wrap gap-3">
            {['guest', 'user', 'admin', 'root'].map(value =>
              <Button key={value} variant={role === value ? 'primary' : 'secondary'} aria-pressed={role === value}
                disabled={disabled} onClick={() => setRole(value)}>{value}</Button>)}
          </div>
        </>}
        {kind === 'miniapp' && enableAgents && (
          <div className="grid gap-2">
            <Checkbox isDisabled={disabled} isSelected={allowAssistant} onChange={setAllowAssistant}>
              开放 AI 助手
            </Checkbox>
            <p className="text-caption-1-regular text-text-tertiary">仅已登录的授权用户可用。助手可操作当前应用，调用模型可能产生费用。</p>
          </div>
        )}
        <p className="text-caption-1-regular text-text-tertiary">{kind === 'workflow'
          ? '仅展示节点和连线，取消发布后链接失效。'
          : id === 'video_storyboard' ? '授权用户可编辑共享项目、使用素材和生成队列。生成会产生费用。'
          : '访问者可获取前端代码和资源。仅分享可信且不含密钥的应用。'}</p>
        {link && !unchanged && <p className="text-body-regular">保存后，原链接将按新范围生效。</p>}
        {link && unchanged && <CopyButton value={url} />}
        {error && <p role="alert" className="text-text-error-primary">{error}</p>}
        <div className="flex flex-wrap justify-end gap-3 border-t border-separator-border pt-5">
          {link && <Button variant="danger" disabled={busy} onClick={() => save('DELETE')}>撤销链接</Button>}
          <Button disabled={disabled || unchanged || (specific && (!accounts || !selected.length || !!removed.length))}
            onClick={() => save('PUT')}>{link ? '保存设置' : '创建链接'}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
