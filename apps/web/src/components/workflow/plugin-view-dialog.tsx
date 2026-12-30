'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { pluginApi, type WorkflowPlugin } from '@/lib/workflow-plugin-api';

// The sandbox receives a private port, never the host token or an arbitrary fetch API.
const bootstrap = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; base-uri 'none'; form-action 'none'">
<script>
const flowPlugin = window.flowPlugin = (() => {
  const pending = new Map();
  let id = 0;
  const channel = new MessageChannel();
  channel.port1.onmessage = ({ data }) => {
    const task = pending.get(data.id);
    if (!task) return;
    pending.delete(data.id);
    if (data.error) task.reject(new Error(data.error));
    else task.resolve(data.result);
  };
  parent.postMessage('flow-plugin:ready', '*', [channel.port2]);
  return { call(action, params) {
    return new Promise((resolve, reject) => {
      channel.port1.postMessage({ id: ++id, action, params });
      pending.set(id, { resolve, reject });
    });
  } };
})();
</script>`;

export function PluginViewDialog({ plugin, onOpenChange }: {
  plugin: WorkflowPlugin;
  onOpenChange: (open: boolean) => void;
}) {
  return <SandboxViewDialog id={plugin.id} name={plugin.name} request={pluginApi.view} onOpenChange={onOpenChange} />;
}

export function SandboxViewDialog({ id: viewId, name, request, onOpenChange }: {
  id: string;
  name: string;
  request: (id: string, action?: string, params?: unknown) => Promise<{ html?: string; result?: unknown }>;
  onOpenChange: (open: boolean) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const t = useTranslations('workflows.pluginCard');
  useEffect(() => {
    let disposed = false;
    let port: MessagePort | undefined;
    const connect = (event: MessageEvent) => {
      if (port || event.source !== frame.current?.contentWindow || event.data !== 'flow-plugin:ready' || !event.ports[0]) return;
      const connection = event.ports[0];
      port = connection;
      setLoading(false);
      connection.onmessage = async ({ data }) => {
        const { id, action, params } = data ?? {};
        if (!Number.isInteger(id)) return;
        try {
          if (typeof action !== 'string' || !/^[a-zA-Z][\w-]*$/.test(action)) throw new Error('Invalid action');
          const { result } = await request(viewId, action, params);
          connection.postMessage({ id, result });
        } catch (err) {
          connection.postMessage({ id, error: String(err) });
        }
      };
    };
    window.addEventListener('message', connect);
    request(viewId).then(({ html }) => {
      if (!disposed && frame.current) frame.current.srcdoc = bootstrap + (html ?? '');
    }).catch(err => { if (!disposed) setError(String(err)); });
    return () => {
      disposed = true;
      window.removeEventListener('message', connect);
      port?.close();
    };
  }, [viewId, request]);

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader><DialogTitle>{name}</DialogTitle></DialogHeader>
        {error ? <p role="alert">{error}</p> : loading && <p role="status">{t('viewLoading')}</p>}
        <iframe ref={frame} hidden={loading} sandbox="allow-scripts" title={name}
          referrerPolicy="no-referrer" className="h-[min(60vh,24rem)] w-full border-0" />
      </DialogContent>
    </Dialog>
  );
}
