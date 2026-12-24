'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { Radio, RadioGroup } from '@/components/base/radio/radio';
import { fetchWithAuth } from '@/lib/auth';

type NpmSettings = { registry: string; proxy: string };
const endpoint = '/api/user/npm-settings';
const official = 'https://registry.npmjs.org';
const mirror = 'https://registry.npmmirror.com';

export function PluginDownloadSettings() {
  const t = useTranslations('settings');
  const [draft, setDraft] = useState<NpmSettings | null>(null);
  const [status, setStatus] = useState<'loading' | 'idle' | 'saving' | 'saved' | 'invalid' | 'failed'>('loading');

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const res = await fetchWithAuth(endpoint, { signal: controller.signal });
        if (!res.ok) throw new Error();
        const data: NpmSettings = await res.json();
        if (controller.signal.aborted) return;
        setDraft({ registry: data.registry.replace(/\/+$/, ''), proxy: data.proxy ?? '' });
        setStatus('idle');
      } catch {
        if (!controller.signal.aborted) setStatus('failed');
      }
    })();
    return () => controller.abort();
  }, []);

  if (!draft) {
    return <p role="status" className="text-body-2-regular text-text-secondary">
      {status === 'failed' ? t('npmLoadFailed') : t('loading')}
    </p>;
  }

  const saving = status === 'saving';
  const knownRegistry = draft.registry === official || draft.registry === mirror;
  const update = (patch: Partial<NpmSettings>) => {
    setDraft({ ...draft, ...patch });
    setStatus('idle');
  };

  async function save() {
    setStatus('saving');
    try {
      const res = await fetchWithAuth(endpoint, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      if (res.status === 400) return setStatus('invalid');
      if (!res.ok) throw new Error();
      setDraft(await res.json());
      setStatus('saved');
    } catch {
      setStatus('failed');
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-3xl border border-border-button-default p-4">
      <h3 className="text-body-medium text-text-primary">{t('npmTitle')}</h3>
      <RadioGroup aria-label={t('npmTitle')} value={draft.registry} isDisabled={saving}
        onChange={(registry) => update({ registry })}>
        <Radio size="sm" value={official}>{t('npmOfficial')} <bdi dir="ltr">registry.npmjs.org</bdi></Radio>
        <Radio size="sm" value={mirror}>{t('npmMirror')} <bdi dir="ltr">registry.npmmirror.com</bdi></Radio>
      </RadioGroup>
      {!knownRegistry && <p className="text-body-2-regular text-text-secondary">{t('npmSelectRegistry')}</p>}
      <Input size="small" inputDir="ltr" label={t('npmProxy')} placeholder="http://192.168.1.10:7890"
        autoComplete="off" type={draft.proxy.includes('@') ? 'password' : 'text'}
        value={draft.proxy} onChange={(proxy) => update({ proxy })} isDisabled={saving}
        isInvalid={status === 'invalid'} hint={status === 'invalid' ? t('npmInvalidProxy') : t('npmProxyHint')} />
      <div className="flex items-center gap-3">
        <Button variant="secondary" disabled={saving || !knownRegistry} onClick={save}>
          {saving ? t('saving') : t('save')}
        </Button>
        <span role="status" className="text-body-2-regular text-text-secondary">
          {status === 'saved' && t('saved')}
          {status === 'failed' && t('saveFailed')}
        </span>
      </div>
    </section>
  );
}
