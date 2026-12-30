import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Avatar } from '@/components/sidebar-rail/Avatar';
import { resolveServerAssetUrl } from '@/lib/server';
import { copyToClipboard } from '@/lib/utils';
import { getProfile, removeAvatar, uploadAvatar, updateProfile } from '@/lib/account-api';
import { useAccountStore } from '@/stores/account';
import { ScrollFade, useScrollFade } from '@/components/foundations/scroll-fade/scroll-fade';
import { sdk } from '@/lib/sdk';
import { fetchWithAuth, removeToken } from '@/lib/auth';

type Account = Awaited<ReturnType<typeof sdk.auth.me>>;

function PasswordForm() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <form
      className="flex flex-col items-start gap-3 border-t border-separator-border pt-5"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const newPassword = data.get('newPassword');
        if (newPassword !== data.get('confirm')) return setError('两次输入的新密码不一致');
        setBusy(true);
        setError('');
        try {
          const response = await fetchWithAuth('/api/auth/password', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ currentPassword: data.get('currentPassword'), newPassword }),
          });
          if (!response.ok) {
            setError((await response.json()).error || '修改密码失败');
            return;
          }
          form.reset();
          toast.success('密码已修改');
        } catch {
          setError('修改密码失败');
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2 className="text-body-medium">修改密码</h2>
      <div className="grid w-full gap-3 sm:grid-cols-3">
        <Input
          label="当前密码"
          name="currentPassword"
          type="password"
          autoComplete="current-password"
          isRequired
          maxLength={1024}
        />
        <Input
          label="新密码"
          name="newPassword"
          type="password"
          autoComplete="new-password"
          isRequired
          minLength={8}
          maxLength={1024}
          hint="至少 8 位"
        />
        <Input
          label="确认新密码"
          name="confirm"
          type="password"
          autoComplete="new-password"
          isRequired
          maxLength={1024}
        />
      </div>
      {error && (
        <p role="alert" className="text-text-error-primary">
          {error}
        </p>
      )}
      <Button type="submit" disabled={busy}>
        保存新密码
      </Button>
    </form>
  );
}

export default function AccountPage() {
  const t = useTranslations('settings');
  const [copying, setCopying] = useState(false);
  const [apps, setApps] = useState<{ name: string; href: string }[]>();
  const fileInput = useRef<HTMLInputElement>(null);
  const avatarUrl = useAccountStore((s) => s.avatarUrl);
  const applyProfile = useAccountStore((s) => s.applyProfile);
  const handleCopyToken = async () => {
    setCopying(true);
    try {
      const response = await fetchWithAuth('/api/auth/access-token', { method: 'POST' });
      if (!response.ok) throw new Error(String(response.status));
      const { token } = await response.json();
      if (!token) {
        toast.message(t('apiTokenMissing'));
        return;
      }
      await copyToClipboard(token);
      toast.success(t('apiTokenCopied'));
    } catch {
      toast.error(t('apiTokenCopyFailed'));
    } finally {
      setCopying(false);
    }
  };

  const navigate = useNavigate();
  const [me, setMe] = useState<Account>();
  const [users, setUsers] = useState<Account[]>([]);
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fade = useScrollFade();
  async function load() {
    const user = await sdk.auth.me();
    setError('');
    setMe(user);
    setApps(undefined);
    setDisplayName(user.displayName ?? '');
    setUsers([]);
    if (!user.id) return;
    await Promise.all([
      getProfile().then(applyProfile),
      fetchWithAuth('/api/shares/mini-apps').then(async (response) => {
        if (!response.ok) throw new Error();
        setApps(await response.json());
      }),
      user.role === 'root' && sdk.auth.users().then(setUsers),
    ]);
  }
  useEffect(() => {
    void load().catch(() => setError('账号读取失败'));
  }, []);
  async function changeAvatar(file?: File) {
    if (!me?.id) return;
    if (file && file.size >= 5 * 1024 * 1024) return setError('头像需小于 5 MB');
    setBusy(true);
    setError('');
    try {
      let url = null;
      if (file) url = (await uploadAvatar(file)).url;
      else await removeAvatar();
      applyProfile({ name: me.displayName || me.id, avatarUrl: url });
    } catch {
      setError('头像更新失败，请检查图片格式和大小');
    } finally {
      setBusy(false);
    }
  }
  async function saveName() {
    setBusy(true);
    setError('');
    try {
      const profile = await updateProfile(displayName.trim());
      applyProfile(profile);
      setDisplayName(displayName.trim());
      setMe((user) => user && { ...user, displayName: displayName.trim() || null });
    } catch {
      setError('保存显示名称失败');
    } finally {
      setBusy(false);
    }
  }
  async function update(username: string, role: 'user' | 'admin' | 'root') {
    if (role === 'root' && !window.confirm('授予 ' + username + ' 全部工作区和账号管理权限？')) return;
    setBusy(true);
    setError('');
    try {
      await sdk.auth.setRole(username, role);
      await load();
    } catch {
      setError('权限更新失败');
    } finally {
      setBusy(false);
    }
  }
  async function deleteUser(username: string) {
    if (!window.confirm('确认删除账号「' + username + '」？该账号将立即退出所有设备，用户名不可重新注册。此操作无法撤销。')) return;
    setBusy(true);
    try {
      await sdk.auth.deleteUser(username);
      setUsers((rows) => rows.filter((row) => row.username !== username));
      toast.success('账号已删除');
    } catch {
      toast.error('删除账号失败，请刷新权限后重试');
    } finally {
      setBusy(false);
    }
  }
  function signOut() {
    void sdk.auth.logout().catch(() => {});
    removeToken();
    navigate('/login', { replace: true });
  }
  return (
    <main className="mx-auto flex h-full max-w-2xl flex-col gap-5 p-6 text-text-primary">
      <h1 className="text-title-2-medium">账号与权限</h1>
      <div className="relative min-h-0 flex-1">
        <div className="flex h-full flex-col gap-5 overflow-y-auto pb-6 [&>*]:shrink-0" onScroll={fade.onScroll}>
          {me && (
            <>
              <div className="flex flex-wrap items-center gap-3">
                {me.id && (
                  <Avatar
                    size="xl"
                    name={me.displayName || me.id}
                    src={avatarUrl ? resolveServerAssetUrl(avatarUrl) : undefined}
                  />
                )}
                <strong className="me-auto">
                  <bdi>{me.displayName || me.username || '访客'}</bdi> · {me.role}
                </strong>
                {me.role === 'root' && <Button onClick={() => navigate('/home')}>工作区</Button>}
                <Button variant="secondary" onClick={() => load().catch(() => setError('刷新失败'))}>
                  刷新权限
                </Button>
                <Button variant="ghost" onClick={signOut}>
                  {me.role === 'guest' ? '登录 / 注册' : '退出登录'}
                </Button>
              </div>
              {me.id && (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    hidden
                    ref={fileInput}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) void changeAvatar(file);
                      event.target.value = '';
                    }}
                  />
                  <Button variant="secondary" disabled={busy} onClick={() => fileInput.current?.click()}>
                    {t('uploadAvatar')}
                  </Button>
                  {avatarUrl && (
                    <Button variant="ghost" disabled={busy} onClick={() => changeAvatar()}>
                      {t('removeAvatar')}
                    </Button>
                  )}
                  <span className="text-body-regular text-text-secondary">
                    PNG、JPG、WebP、GIF · 小于 5 MB
                  </span>
                </div>
              )}
              {me.id && (
                <div className="flex flex-wrap items-end gap-3">
                  <Input
                    label="显示名称（可选）"
                    maxLength={32}
                    value={displayName}
                    onChange={setDisplayName}
                    placeholder={me.id}
                    hint={'账号 ID · ' + me.id}
                  />
                  <Button disabled={busy || displayName.trim() === (me.displayName ?? '')} onClick={saveName}>
                    保存名称
                  </Button>
                </div>
              )}
              <p className="text-body-regular text-text-secondary">
                通过分享链接访问已授权的应用和工作流。等级从低到高为 guest、user、admin、root。
              </p>
            </>
          )}
          {error && (
            <p role="alert" className="text-text-error-primary">
              {error}
            </p>
          )}
          {me?.id && (
            <>
              <section className="flex flex-col gap-3 border-t border-separator-border pt-5">
                <h2 className="text-body-medium">可查看的 MiniApp</h2>
                {apps ? (
                  apps.length ? (
                    apps.map((app) => (
                      <div key={app.href} className="flex items-center justify-between gap-3">
                        <bdi className="truncate">{app.name}</bdi>
                        <Button size="small" variant="secondary" onClick={() => navigate(app.href)}>
                          打开
                        </Button>
                      </div>
                    ))
                  ) : (
                    <p>暂无可查看的应用</p>
                  )
                ) : (
                  !error && <p>加载中…</p>
                )}
              </section>
              <PasswordForm />
            </>
          )}
          {me?.role === 'root' && (
            <>
              <section className="flex flex-col items-start gap-3 border-t border-separator-border pt-5">
                <h2 className="text-body-medium">{t('apiToken')}</h2>
                <p className="text-body-regular text-text-secondary">{t('apiTokenHint')}</p>
                <Button variant="secondary" disabled={copying} onClick={handleCopyToken}>
                  {t('copyApiToken')}
                </Button>
              </section>
              <section>
                <h2 className="text-body-medium">用户权限</h2>
                {users.map(
                  ({ username, displayName, role }) =>
                    username && (
                      <div
                        key={username}
                        className="flex flex-wrap items-center gap-2 border-b border-separator-border py-3"
                      >
                        <bdi className="me-auto">
                          {displayName ? displayName + ' (' + username + ')' : username}
                        </bdi>
                        {username === 'root' || username === me?.username
                          ? role
                          : (['user', 'admin', 'root'] as const).map((value) => (
                              <Button
                                key={value}
                                size="small"
                                disabled={busy || role === value}
                                aria-pressed={role === value}
                                variant={role === value ? 'primary' : 'secondary'}
                                onClick={() => update(username, value)}
                              >
                                {value}
                              </Button>
                            ))}
                        {username !== 'root' && username !== me.username && (
                          <Button
                            size="small"
                            variant="danger"
                            disabled={busy}
                            aria-label={'删除账号 ' + username}
                            onClick={() => deleteUser(username)}
                          >
                            删除
                          </Button>
                        )}
                      </div>
                    ),
                )}
              </section>
            </>
          )}
        </div>
        <ScrollFade progress={fade.progress} />
      </div>
    </main>
  );
}
