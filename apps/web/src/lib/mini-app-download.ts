export function normalizeRelativePath(filePath: string, fallback: string) {
  const normalized = (filePath || fallback).trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0') || normalized.split('/').includes('..')) {
    throw new Error(`Invalid file path: ${filePath}`);
  }
  return normalized;
}

export function inferDownloadFileName(url: string) {
  try {
    const parsed = new URL(url, window.location.href);
    const lastSegment = parsed.pathname.split('/').filter(Boolean).pop();
    return lastSegment ? decodeURIComponent(lastSegment) : 'download.bin';
  } catch {
    return 'download.bin';
  }
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'download.bin';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export const downloadZip = async (
  files: Array<{ url: string; filename?: string; init?: RequestInit }>,
  zipFilename = 'download.zip',
) => {
  const validFiles = Array.isArray(files) ? files.filter((file) => file?.url) : [];
  if (!validFiles.length) throw new Error('No files to zip');

  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  for (let i = 0; i < validFiles.length; i++) {
    const file = validFiles[i]!;
    const response = await fetch(file.url, file.init);
    if (!response.ok) throw new Error(`Download failed: ${response.status} ${response.statusText}`);
    const filename = normalizeRelativePath(
      file.filename || inferDownloadFileName(file.url),
      `${String(i + 1).padStart(2, '0')}.bin`,
    );
    zip.file(filename, await response.blob());
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  triggerDownload(blob, zipFilename || 'download.zip');
  return { ok: true, count: validFiles.length, filename: zipFilename || 'download.zip' };
};

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
