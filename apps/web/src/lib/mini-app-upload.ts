const UPLOAD_WORKFLOW_ID = 'c6730a9e-4ca1-43c7-a46d-121c7b55df7d';

type ExecuteTool = (
  pluginId: string, toolName: string, args: Record<string, unknown>,
  options: { meta: Record<string, unknown> },
) => Promise<unknown>;

interface WorkflowResult {
  error?: string | { message?: string };
  message?: string;
  success?: boolean;
  status?: string;
  timedOut?: boolean;
  steps?: Array<WorkflowResult & { nodeId?: string; nodeType?: string; nodeLabel?: string; output?: WorkflowResult }>;
  urls?: unknown;
  result?: WorkflowResult;
  data?: WorkflowResult;
}

function uploadError(value?: WorkflowResult) {
  const message = typeof value?.error === 'string' ? value.error : value?.error?.message;
  return new Error(message || value?.message || '文件上传失败');
}

// 校验上传结果的地址格式，拒绝本地文件和常见内网地址。
function isPublicUrl(value: string) {
  try {
    const { protocol, hostname } = new URL(value);
    const host = hostname.replace(/\.$/, '');
    return ['https:', 'http:'].includes(protocol) && host.includes('.')
      && !/(?:^|\.)(localhost|local|internal)$/.test(host)
      && !/^(?:0|10|127|169\.254|172\.(?:1[6-9]|2\d|3[01])|192\.168)\./.test(host);
  } catch {
    return false;
  }
}

function extractUrls(response: unknown, count: number): string[] {
  let payload = response as WorkflowResult | undefined;
  for (let i = 0; i < 5; i++) {
    if (!payload || payload.error || payload.success === false || payload.timedOut
      || (payload.status && !['completed', 'success'].includes(payload.status))) {
      throw uploadError(payload);
    }
    if (payload.steps || payload.urls || Array.isArray(payload)) break;
    payload = payload.result ?? payload.data;
  }
  // 循环内的结束节点只返回一项，必须取最外层的 urls。
  const steps = payload?.steps?.filter(step => step.status !== 'skipped') ?? [];
  const failed = steps.find(step => step.error || step.status === 'failed' || step.output?.success === false);
  if (failed) throw uploadError(failed);
  const end = steps.findLast(step => step.nodeId === 'node_1783937424474_end')
    ?? steps.findLast(step => step.nodeType === 'end' || step.nodeId?.endsWith('_end') || step.nodeLabel === '结束');
  const out = end?.output ?? payload;
  if (out?.error || out?.success === false) throw uploadError(out);
  const result = out?.urls ?? out?.result?.urls ?? out?.data?.urls ?? out?.result ?? out;
  const urls = Array.isArray(result) ? Array.from(result, url => typeof url === 'string' ? url.trim() : '') : [];
  if (urls.length !== count || !urls.every(isPublicUrl)) {
    throw new Error('文件上传未返回完整的公网地址，请重试');
  }
  return urls;
}

export function createPublicFileUploader(executeTool: ExecuteTool) {
  return async function uploadFilesToPublic(urls: string[]): Promise<string[]> {
    if (!Array.isArray(urls) || !urls.length || Array.from(urls).some(url =>
      typeof url !== 'string' || !url.trim() || /^(blob|data):/i.test(url.trim()))) {
      throw new Error('文件地址不可用，请提供服务器文件路径或 HTTP 地址');
    }
    const result = await executeTool(
      '@flow-spaces/builtin', 'execute_workflow_sync',
      { workflow_id: UPLOAD_WORKFLOW_ID, input: { urls }, max_wait_ms: 600000, fault_tolerance: 'stop' },
      { meta: { workflowId: UPLOAD_WORKFLOW_ID, kind: 'publicUpload', label: '批量上传文件' } },
    );
    return extractUrls(result, urls.length);
  };
}
