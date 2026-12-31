import { Inbox } from '@/components/inbox';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Tabs, TabList, Tab, TabPanel } from '@/components/base/tabs/tabs';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ImageCropper } from '@/components/ui/image-cropper';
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
      className="flex flex-col items-start gap-4"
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

export default function AccountPage({
  initialUser,
  children,
}: {
  initialUser?: Account;
  children?: ReactNode;
}) {
  const [params] = useSearchParams();
  const [revision, setRevision] = useState(0);
  const t = useTranslations('settings');
  const [copying, setCopying] = useState(false);
  const [cropSrc, setCropSrc] = useState<string>();
  useEffect(
    () => () => {
      if (cropSrc) URL.revokeObjectURL(cropSrc);
    },
    [cropSrc],
  );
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
  async function load(initial?: Account) {
    const user = initial ?? (await sdk.auth.me());
    setError('');
    setMe(user);
    if (!initial) setRevision((value) => value + 1);
    setDisplayName(user.displayName ?? '');
    setUsers([]);
    if (!user.id) return;
    await Promise.all([
      getProfile().then(applyProfile),
      user.role === 'root' && sdk.auth.users().then(setUsers),
    ]);
  }
  useEffect(() => {
    void load(initialUser).catch(() => setError('账号读取失败'));
  }, [initialUser]);
  async function changeAvatar(canvas?: HTMLCanvasElement) {
    if (!me?.id) return;
    setCropSrc(undefined);
    setBusy(true);
    setError('');
    try {
      let url = null;
      if (canvas) {
        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (result) => (result ? resolve(result) : reject(new Error('头像压缩失败'))),
            'image/webp',
            0.85,
          );
        });
        const file = new File([blob], blob.type === 'image/webp' ? 'avatar.webp' : 'avatar.png', {
          type: blob.type,
        });
        url = (await uploadAvatar(file)).url;
      } else {
        await removeAvatar();
      }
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
    if (
      !window.confirm(
        '确认删除账号「' + username + '」？该账号将立即退出所有设备，用户名不可重新注册。此操作无法撤销。',
      )
    )
      return;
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

  const section = params.get('tab');
  const tab = children
    ? 'apps'
    : section === 'security' || (section === 'users' && me?.role === 'root')
      ? section
      : 'profile';
  useEffect(() => fade.reset(), [tab, fade.reset]);

  return (
    <main className="mx-auto flex h-full w-full max-w-5xl flex-col gap-5 px-4 py-6 text-text-primary sm:px-8 sm:py-10">
      <h1 className="text-title-2-medium">账号与权限</h1>
      {me && (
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
          {me.id && <Inbox />}
          {me.role === 'root' && <Button onClick={() => navigate('/home')}>工作区</Button>}
          <Button variant="secondary" onClick={() => load().catch(() => setError('刷新失败'))}>
            刷新权限
          </Button>
          <Button variant="ghost" onClick={signOut}>
            {me.role === 'guest' ? '登录 / 注册' : '退出登录'}
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-text-error-primary">
          {error}
        </p>
      )}
      {!me && !error && <p role="status">加载中…</p>}
      {me?.id && (
        <Tabs
          className="min-h-0 flex-1 gap-5"
          selectedKey={tab}
          keyboardActivation="manual"
          onSelectionChange={(key) => {
            if (key === 'apps') navigate('/mini-apps?view=account');
            else navigate(key === 'profile' ? '/account' : '/account?tab=' + key);
          }}
        >
          <div className="shrink-0 overflow-x-auto">
            <TabList aria-label="账号与权限" className="min-w-max">
              <Tab id="profile">个人资料</Tab>
              <Tab id="security">账号安全</Tab>
              <Tab id="apps">MiniApp</Tab>
              {me.role === 'root' && (
                <Tab id="users" count={users.length}>
                  用户权限
                </Tab>
              )}
            </TabList>
          </div>
          <div className="relative min-h-0 flex-1">
            <div key={tab} className="h-full overflow-y-auto p-1 pb-6" onScroll={fade.onScroll}>
              <TabPanel
                id="profile"
                className="flex flex-col gap-6 rounded-3xl border border-border-button-default p-5 sm:p-6"
              >
                <section className="flex flex-col gap-3">
                  <h2 className="text-body-medium">{t('userAvatar')}</h2>

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      hidden
                      ref={fileInput}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) {
                          setError('');
                          setCropSrc(URL.createObjectURL(file));
                        }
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
                      PNG、JPG、WebP、GIF · 裁切为 1:1，最大 512 × 512 像素
                    </span>
                  </div>
                </section>
                <div className="flex flex-wrap items-end gap-3 border-t border-separator-border pt-5">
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
              </TabPanel>
              <TabPanel
                id="security"
                className="flex flex-col gap-6 rounded-3xl border border-border-button-default p-5 sm:p-6"
              >
                <PasswordForm />
                {me.role === 'root' && (
                  <section className="flex flex-col items-start gap-3 border-t border-separator-border pt-5">
                    <h2 className="text-body-medium">{t('apiToken')}</h2>
                    <p className="text-body-regular text-text-secondary">{t('apiTokenHint')}</p>
                    <Button variant="secondary" disabled={copying} onClick={handleCopyToken}>
                      {t('copyApiToken')}
                    </Button>
                  </section>
                )}
              </TabPanel>
              <TabPanel id="apps" key={revision}>
                {children}
              </TabPanel>
              {me.role === 'root' && (
                <TabPanel id="users" className="rounded-3xl border border-border-button-default px-5 py-2">
                  <p className="border-b border-separator-border py-3 text-body-regular text-text-secondary">
                    权限从低到高为 guest、user、admin、root。仅 root 可管理账号。
                  </p>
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
                </TabPanel>
              )}
            </div>
            <ScrollFade progress={fade.progress} />
          </div>
        </Tabs>
      )}
      {cropSrc && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setCropSrc(undefined);
          }}
        >
          <DialogContent className="sm:max-w-md" showCloseButton>
            <DialogHeader>
              <DialogTitle>{t('cropAvatar')} · 1:1</DialogTitle>
            </DialogHeader>
            <ImageCropper
              src={cropSrc}
              aspect={1}
              circularCrop={false}
              maxSize={512}
              onCropCanvas={changeAvatar}
              onCancel={() => setCropSrc(undefined)}
              onError={() => {
                setCropSrc(undefined);
                setError('无法处理这张图片，请重新选择');
              }}
            />
          </DialogContent>
        </Dialog>
      )}
    </main>
  );
}
