import { fetchWithAuth } from './auth';
import { resolveServerAssetUrl } from './server';
import { blobToBase64, downloadZip } from './mini-app-download';
import { createPublicFileUploader } from './mini-app-upload';

export function createSharedApi(key: string, ticket: string) {
  async function invokeService(action: string, params?: unknown) {
    const response = await fetchWithAuth('/api/shares/' + encodeURIComponent(key) + '/workspace', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Share-Ticket': ticket },
      body: JSON.stringify({ action, params }),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw Error(body?.error || '分享不可用，请检查登录账号和分享权限');
    }
    return (await response.json()).result;
  }
  const dataFileUrl = (path: string) =>
    resolveServerAssetUrl('/api/shares/media/' + ticket + '?path=' + encodeURIComponent(path));
  return {
    shared: true, invokeService, dataFileUrl, localFileUrl: dataFileUrl, downloadZip,
    copyText: (text: string) => navigator.clipboard.writeText(text),
    readConfigJson: (path: string) => invokeService('readConfig', { path }),
    writeConfigJson: (path: string, value: unknown) => invokeService('writeConfig', { path, value }),
    getWorkflowParameterOptions: (workflowId: string, key: string) => invokeService('options', { workflowId, key }),
    uploadFilesToPublic: createPublicFileUploader((_, __, args) => invokeService('publish', args.input)),
    saveDataFile: async (path: string, blob: Blob) => invokeService('savePreview', { path, data: await blobToBase64(blob) }),
    deleteDataFile: (path: string) => invokeService('discardUpload', { path }),
    async uploadFile(file: File) {
      if (!file.size) throw Error('请选择非空文件');
      const uploadId = crypto.randomUUID();
      const ext = file.name.split('.').pop()?.toLowerCase();
      const chunk = 8 * 1024 * 1024;
      let result;
      for (let offset = 0; offset < file.size; offset += chunk) {
        const data = await blobToBase64(file.slice(offset, offset + chunk));
        result = await invokeService('upload', { uploadId, offset, size: file.size, ext, data });
      }
      return { path: result.url, httpPath: result.url };
    },
  };
}
