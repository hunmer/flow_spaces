import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { CopyButton } from '@/components/ui/copy-button';
import { Button } from '@/components/base/buttons/button';
import { fetchWithAuth } from '@/lib/auth';
import { getActiveServerUrl, loadActiveId } from '@/lib/server';

interface ShareDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  kind: 'workflow' | 'miniapp';
  id: string;
  requireLogin?: boolean;
}

export function ShareDialog({ open, onOpenChange, title, kind, id, requireLogin }: ShareDialogProps) {
  const path = '/api/shares/manage/' + kind + '/' + encodeURIComponent(id);
  const [link, setLink] = useState<{ role: string; key: string } | null>(null);
  const [role, setRole] = useState('user');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    let active = true;
    setBusy(true);
    setError('');
    setLink(null);
    fetchWithAuth(path).then(async res => {
      if (!res.ok) throw Error();
      const data = await res.json();
      if (active) { setLink(data); setRole(data?.role ?? 'user'); }
    }).catch(() => { if (active) setError('无法读取分享设置'); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [open, path]);

  async function save(method: 'PUT' | 'DELETE') {
    setBusy(true);
    setError('');
    try {
      const res = await fetchWithAuth(path, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role }),
      });
      if (res.status === 409) return setError('请先在工作流信息中开启发布');
      if (!res.ok) throw Error();
      setLink(method === 'DELETE' ? null : await res.json());
    } catch { setError('无法更新分享设置'); }
    finally { setBusy(false); }
  }
  const base = loadActiveId() === 'default' ? window.location.origin : getActiveServerUrl();
  const url = link ? base + '/share/' + link.key : '';
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>分享「{title}」</DialogTitle></DialogHeader>
        <p className="text-body-regular text-text-secondary">最低查看等级 · {requireLogin ? "本应用需要登录认证，guest 链接也需登录" : "guest 无需登录"}</p>
        <div className="flex flex-wrap gap-2">
          {['guest', 'user', 'admin', 'root'].map(value =>
            <Button key={value} variant={role === value ? 'primary' : 'secondary'} aria-pressed={role === value}
              disabled={busy} onClick={() => setRole(value)}>{value}</Button>)}
        </div>
        <p className="text-caption-1-regular text-text-tertiary">{kind === 'workflow'
          ? '仅展示节点和连线，取消发布后链接失效。'
          : '访问者可获取前端代码和资源。仅分享可信且不含密钥的应用。'}</p>
        {link && <p className="text-body-regular">当前最低等级为 {requireLogin && link.role === 'guest' ? 'user' : link.role}</p>}
        {link && link.role === role && <CopyButton value={url} />}
        {error && <p role="alert" className="text-text-error-primary">{error}</p>}
        <div className="flex justify-end gap-2">
          {link && <Button variant="danger" disabled={busy} onClick={() => save('DELETE')}>撤销链接</Button>}
          <Button disabled={busy || link?.role === role} onClick={() => save('PUT')}>{link ? '保存等级' : '创建链接'}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
