import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (commaIdx !== -1) {
        resolve(result.slice(commaIdx + 1));
      } else if (result) {
        resolve(result);
      } else {
        reject(new Error('Failed to encode PDF as base64'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('FileReader error'));
    reader.readAsDataURL(blob);
  });
}

function isUserCanceledShareError(error: unknown): boolean {
  const msg = String((error as any)?.message || error || '').toLowerCase();
  return msg.includes('cancel') || msg.includes('dismiss') || msg.includes('abort');
}

/**
 * Cross-platform PDF saver:
 * - On Capacitor native Android/iOS: writes Base64 PDF via @capacitor/filesystem
 *   (Documents with Cache fallback) and opens the native @capacitor/share sheet.
 * - On standard web browsers: triggers a clean Blob download link.
 */
export async function saveOrSharePdfBlob(
  pdfBlob: Blob,
  fileName: string
): Promise<'native-shared' | 'web-downloaded'> {
  const safeName = fileName.replace(/[\\/:*?"<>|]+/g, '_');

  if (Capacitor.isNativePlatform()) {
    const base64Data = await blobToBase64(pdfBlob);

    let fileUri: string;
    try {
      const res = await Filesystem.writeFile({
        path: safeName,
        data: base64Data,
        directory: Directory.Documents,
        recursive: true,
      });
      fileUri = res.uri;
    } catch (docErr) {
      console.warn('Documents write failed, falling back to Cache:', docErr);
      const res = await Filesystem.writeFile({
        path: safeName,
        data: base64Data,
        directory: Directory.Cache,
        recursive: true,
      });
      fileUri = res.uri;
    }

    try {
      await Share.share({
        title: safeName,
        url: fileUri,
        dialogTitle: 'Save or Share Invoice PDF',
      });
    } catch (shareErr) {
      if (!isUserCanceledShareError(shareErr)) {
        console.warn('Native share sheet failed:', shareErr);
      }
    }

    return 'native-shared';
  }

  // Standard web browser download
  const blobUrl = URL.createObjectURL(pdfBlob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = safeName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);

  return 'web-downloaded';
}
