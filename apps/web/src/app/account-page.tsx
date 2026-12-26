import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { updateProfile } from '@/lib/account-api';
import { useAccountStore } from '@/stores/account';
import { ScrollFade, useScrollFade } from '@/components/foundations/scroll-fade/scroll-fade';
import { sdk } from '@/lib/sdk';
import { removeToken } from '@/lib/auth';

type Account = Awaited<ReturnType<typeof sdk.auth.me>>;

export default function AccountPage() {
  const navigate = useNavigate();
  const [me, setMe] = useState<Account>();
  const [users, setUsers] = useState<Account[]>([]);
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fade = useScrollFade();
  async function load() {
    const user = await sdk.auth.me();
    setMe(user);
    setDisplayName(user.displayName ?? '');
    setUsers(user.role === 'root' ? await sdk.auth.users() : []);
  }
  useEffect(() => { void load().catch(() => setError('账号读取失败')); }, []);
  async function saveName() {
    setBusy(true);
    setError('');
    try {
      const profile = await updateProfile(displayName.trim());
      useAccountStore.getState().applyProfile(profile);
      await load();
    } catch { setError('保存显示名称失败'); }
    finally { setBusy(false); }
  }
  async function update(username: string, role: 'user' | 'admin' | 'root') {
    if (role === 'root' && !window.confirm('授予 ' + username + ' 全部工作区和账号管理权限？')) return;
    setBusy(true);
    setError('');
    try { await sdk.auth.setRole(username, role); await load(); }
    catch { setError('权限更新失败'); }
    finally { setBusy(false); }
  }
  function signOut() {
    void sdk.auth.logout().catch(() => {});
    removeToken();
    navigate('/login', { replace: true });
  }
  return (
    <main className="mx-auto flex h-full max-w-2xl flex-col gap-5 p-6 text-text-primary">
      <h1 className="text-title-2-medium">账号与权限</h1>
      {me && <>
        <div className="flex flex-wrap items-center gap-3">
          <strong className="me-auto"><bdi>{me.displayName || me.username || '访客'}</bdi> · {me.role}</strong>
          {me.role === 'root' && <Button onClick={() => navigate('/home')}>工作区</Button>}
          <Button variant="secondary" onClick={() => load().catch(() => setError('刷新失败'))}>刷新权限</Button>
          <Button variant="ghost" onClick={signOut}>{me.role === 'guest' ? '登录 / 注册' : '退出登录'}</Button>
        </div>
        {me.id && <div className="flex flex-wrap items-end gap-3">
          <Input label="显示名称（可选）" maxLength={32} value={displayName} onChange={setDisplayName}
            placeholder={me.id} hint={'账号 ID · ' + me.id} />
          <Button disabled={busy || displayName.trim() === (me.displayName ?? '')} onClick={saveName}>保存名称</Button>
        </div>}
        <p className="text-body-regular text-text-secondary">通过分享链接访问已授权的应用和工作流。等级从低到高为 guest、user、admin、root。</p>
      </>}
      {error && <p role="alert" className="text-text-error-primary">{error}</p>}
      <div className="relative min-h-0 flex-1">
        <div className="h-full overflow-y-auto" onScroll={fade.onScroll}>
          {users.map(({ username, displayName, role }) => username && (
            <div key={username} className="flex flex-wrap items-center gap-2 border-b border-separator-border py-3">
              <bdi className="me-auto">{displayName ? displayName + ' (' + username + ')' : username}</bdi>
              {username === 'root' || username === me?.username ? role :
                (['user','admin','root'] as const).map(value =>
                  <Button key={value} size="small" disabled={busy || role === value} aria-pressed={role === value}
                    variant={role === value ? 'primary' : 'secondary'} onClick={() => update(username, value)}>{value}</Button>)}
            </div>
          ))}
        </div>
        <ScrollFade progress={fade.progress} />
      </div>
    </main>
  );
}
