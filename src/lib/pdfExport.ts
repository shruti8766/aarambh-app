import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

function sanitizeFileName(fileName: string): string {
  const safe = fileName.replace(/[\\/:*?"<>|]+/g, '_').trim();
  return safe.toLowerCase().endsWith('.pdf') ? safe : `${safe || 'Invoice'}.pdf`;
}

function stripPdfDataUriPrefix(dataUriOrBase64: string): string {
  const raw = dataUriOrBase64.trim();
  const base64Marker = raw.indexOf('base64,');
  if (base64Marker !== -1) {
    return raw.slice(base64Marker + 'base64,'.length);
  }
  if (raw.startsWith('data:application/pdf;base64,')) {
    return raw.slice('data:application/pdf;base64,'.length);
  }
  const commaIdx = raw.indexOf(',');
  if (raw.startsWith('data:') && commaIdx !== -1) {
    return raw.slice(commaIdx + 1);
  }
  return raw;
}

function isUserCanceledShareError(error: unknown): boolean {
  const name = String((error as any)?.name || '');
  const msg = String((error as any)?.message || error || '').toLowerCase();
  return (
    name === 'AbortError' ||
    msg.includes('cancel') ||
    msg.includes('dismiss') ||
    msg.includes('abort')
  );
}

/**
 * On Capacitor Android/iOS: writes pure base64 PDF to Directory.Cache
 * (no extra storage permissions needed on Android 10–15) and immediately
 * opens the native Share sheet with the file URI attached.
 * Only resolves after the file is written and Share.share() triggers.
 */
export async function saveAndShareNativePdf(
  dataUri: string,
  fileName: string,
  invoiceNo: string
): Promise<'shared' | 'canceled'> {
  const safeName = sanitizeFileName(fileName);
  const base64Data = stripPdfDataUriPrefix(dataUri);

  if (!base64Data) {
    throw new Error('Generated PDF data was empty.');
  }

  const result = await Filesystem.writeFile({
    path: safeName,
    data: base64Data,
    directory: Directory.Cache,
  });

  try {
    await Share.share({
      title: safeName,
      text: `Aarambh Infra Invoice ${invoiceNo}`,
      url: result.uri,
      dialogTitle: 'Save or Share Invoice PDF',
    });
    return 'shared';
  } catch (shareErr) {
    if (isUserCanceledShareError(shareErr)) {
      return 'canceled';
    }
    throw shareErr;
  }
}

export function isNativeCapacitorApp(): boolean {
  return Capacitor.isNativePlatform();
}
