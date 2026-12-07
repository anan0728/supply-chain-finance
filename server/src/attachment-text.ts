import type { Attachment } from './contracts.js';

export const maxTextBytes = 1024 * 1024;
export const textSizeMessage = '单份正文最多 1 MiB（按 UTF-8 字节计算）。';

export function textRevision(file: Attachment): NonNullable<Attachment['textRevision']> {
  return file.textRevision ?? { version: 1, source: file.source };
}

export function recognizedText(file: Attachment): string {
  if (file.ocrText !== undefined) return file.ocrText;
  if (file.textRevision?.source === 'manual_correction') return '';
  if (file.source === 'mock_ocr' || (file.source === 'future_ocr_api' && ['success', 'partial'].includes(file.extractionStatus)))
    return file.extractedText;
  return '';
}
