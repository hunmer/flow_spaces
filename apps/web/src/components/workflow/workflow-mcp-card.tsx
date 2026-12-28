'use client';

import { useEffect, useRef } from 'react';
import type { InteractionRequest } from '@flow-spaces/shared';
import { useResolvedWorkspaceId } from '@/hooks/use-resolved-workspace-id';
import { getWS } from '@/lib/ws';

const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src https: data: blob:; media-src https: blob:; base-uri 'none'; form-action 'none'">`;

export function WorkflowMcpCard({ request, onDone }: {
  request: InteractionRequest;
  onDone: (request: InteractionRequest, data: unknown) => void;
}) {
  const workspaceId = useResolvedWorkspaceId();
  const ref = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const frame = ref.current;
    if (!frame || !workspaceId) return;
    const ws = getWS(workspaceId);
    const schema = request.schema as { html: string; result: unknown };
    const calls = new Map<string, string | number>();
    const send = (message: object) => frame.contentWindow?.postMessage({ jsonrpc: '2.0', ...message }, '*');
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow || event.data?.jsonrpc !== '2.0') return;
      const { id, method, params } = event.data;
      if (method === 'ui/initialize') {
        send({ id, result: {
          protocolVersion: '2026-01-26',
          hostInfo: { name: 'Flow Spaces', version: '1.0.0' },
          hostCapabilities: { serverTools: {} },
          hostContext: { theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light', displayMode: 'inline' },
        } });
      } else if (method === 'ui/notifications/initialized') {
        send({ method: 'ui/notifications/tool-result', params: schema.result });
      } else if (method === 'tools/call' && typeof params?.name === 'string') {
        const callId = String(id);
        if (calls.has(callId)) return;
        calls.set(callId, id);
        ws.send('workflow:interaction', {
          id: request.id, channel: request.channel, type: 'interaction_response',
          executionId: request.executionId, workflowId: request.workflowId, nodeId: request.nodeId,
          data: { callId, name: params.name, args: params.arguments ?? {} },
        });
      } else if (id != null) {
        send({ id, error: { code: -32601, message: 'Unsupported card method' } });
      }
    };
    const off = ws.on('workflow:card-result', payload => {
      const reply = payload as { id: string; callId: string; result?: unknown; error?: string; done?: boolean };
      if (reply.id !== request.id || !calls.has(reply.callId)) return;
      const id = calls.get(reply.callId);
      calls.delete(reply.callId);
      if (reply.error) send({ id, error: { code: -32000, message: reply.error } });
      else send({ id, result: reply.result });
      if (reply.done) onDone(request, reply.result);
    });
    window.addEventListener('message', receive);
    frame.srcdoc = policy + schema.html;
    return () => {
      window.removeEventListener('message', receive);
      off();
    };
  }, [request, workspaceId, onDone]);

  return <iframe ref={ref} title="MCP App" sandbox="allow-scripts" referrerPolicy="no-referrer" className="h-[70vh] w-full border-0" />;
}
