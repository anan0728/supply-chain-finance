import { createHash } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { Attachment } from './contracts.js';
import { storageDirectory } from './storage.js';

const maxBytes = 5 * 1024 * 1024;
export function decodeOriginal(fileName: string, base64: unknown) {
  if (typeof base64 !== 'string' || !base64.length || base64.length > 4 * Math.ceil(maxBytes / 3))
    throw Error('INVALID_ORIGINAL');
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > maxBytes || bytes.toString('base64') !== base64) throw Error('INVALID_ORIGINAL');
  const ext = extname(fileName).toLowerCase();
  const matches = ext === '.pdf' ? bytes.subarray(0, 5).toString() === '%PDF-'
    : ext === '.png' ? bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    : ext === '.jpg' || ext === '.jpeg' ? bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
    : ext === '.doc' ? bytes.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'))
    : ext === '.docx' && bytes.subarray(0, 4).equals(Buffer.from('504b0304', 'hex')) &&
      bytes.includes(Buffer.from('word/document.xml')) && bytes.includes(Buffer.from('[Content_Types].xml'));
  if (!matches) throw Error('INVALID_ORIGINAL');
  return { bytes, metadata: { sha256: createHash('sha256').update(bytes).digest('hex'), sizeBytes: bytes.length } };
}

export function originalPath(attachment: Pick<Attachment, 'applicationId' | 'attachmentId' | 'originalFile'>) {
  const key = createHash('sha256').update(JSON.stringify([attachment.applicationId, attachment.attachmentId, attachment.originalFile!.sha256])).digest('hex');
  return join(storageDirectory('uploads'), key);
}

export async function saveOriginal(attachment: Attachment, bytes: Buffer) {
  await mkdir(storageDirectory('uploads'), { recursive: true });
  await writeFile(originalPath(attachment), bytes);
}

export function discardOriginal(attachment: Attachment) { return unlink(originalPath(attachment)); }
