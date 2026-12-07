import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { extractedFieldSchema, type Attachment } from './contracts.js';
import { extractFields } from './document-fields.js';
import { textRevision } from './attachment-text.js';

type Fields = Attachment['extractedFields'];
type ExtractionError = NonNullable<Attachment['extractionError']>;
export type OcrInput = Pick<Attachment, 'applicationId' | 'attachmentId' | 'documentType' | 'fileName'> &
  Partial<Pick<Attachment, 'source' | 'extractedText' | 'extractedFields' | 'originalFile'>> & { fileBytes?: Uint8Array };
export type OcrOutput = { text: string; page: number; fields: Fields; status: Attachment['extractionStatus']; error?: ExtractionError;
  source?: 'tencent_ocr'; requestIds?: string[] };
export interface OcrProvider { extract(input: OcrInput): Promise<OcrOutput> }
export type StructuredInput = { documentType: Attachment['documentType']; text: string; targetFields: string[]; candidates?: Fields; preferCandidates?: boolean; conflictKeys?: string[]; allowLlm?: boolean };
export type StructuredOutput = Omit<OcrOutput, 'page'> & { llmExtraction?: Attachment['llmExtraction'] };
export interface StructuredExtractionProvider { extract(input: StructuredInput): Promise<StructuredOutput> }

function failed(input: OcrInput, code: string, message: string): OcrOutput {
  return { text: input.extractedText ?? '', fields: input.extractedFields ?? [], page: 1, status: 'failed', error: { code, message } };
}
const fixtureDocument = z.object({
  documentId: z.string(), documentType: z.string(), text: z.string(), fields: z.array(z.unknown())
});
const fixtureIndex = z.object({ records: z.array(z.unknown()) });
const fixtureRecord = z.object({ applicationId: z.string(), documents: z.array(z.unknown()) });
const identity = z.object({ documentId: z.string(), documentType: z.string() });
export class MockOcrProvider implements OcrProvider {
  constructor(private readonly file = new URL('../../data/ocr/ocr_extractions.json', import.meta.url)) {}
  async extract(input: OcrInput): Promise<OcrOutput> {
    if (input.source === 'future_ocr_api') return new ApiOcrProvider().extract(input);
    if (input.source === 'manual') return input.extractedText?.trim()
      ? { text: input.extractedText, fields: input.extractedFields ?? [], page: 1, status: 'success' }
      : failed(input, 'OCR_TEXT_EMPTY', '手工来源没有文本；Mock 不识别二进制文件。');
    try {
      const records = fixtureIndex.parse(JSON.parse(await readFile(this.file, 'utf8'))).records;
      const documents = records.flatMap(row => {
        const parsed = fixtureRecord.safeParse(row);
        return parsed.success && parsed.data.applicationId === input.applicationId ? parsed.data.documents : [];
      }).filter(doc => {
        const parsed = identity.safeParse(doc);
        return parsed.success && parsed.data.documentId === input.attachmentId && parsed.data.documentType === input.documentType;
      });
      if (documents.length !== 1) return failed(input, 'MOCK_OCR_NOT_FOUND_OR_AMBIGUOUS', '没有唯一匹配本申请、附件编号和类型的 Mock OCR 记录。');
      const doc = fixtureDocument.parse(documents[0]);
      const fields: Fields = []; let invalid = 0;
      for (const candidate of doc.fields) {
        const parsed = extractedFieldSchema.safeParse(candidate);
        if (!parsed.success || parsed.data.value === undefined) { invalid++; continue; }
        const { start, end, quote, ...rest } = parsed.data;
        const index = quote && start !== undefined && doc.text.slice(start, end) === quote ? start
          : quote && doc.text.indexOf(quote) === doc.text.lastIndexOf(quote) ? doc.text.indexOf(quote) : -1;
        if (index < 0 || !quote) { invalid++; fields.push(rest); continue; }
        fields.push({ ...rest, quote, start: index, end: index + quote.length });
      }
      if (!doc.text.trim()) return failed({ ...input, extractedFields: fields.length ? fields : input.extractedFields }, 'OCR_TEXT_EMPTY', 'Mock OCR 记录无可读正文。');
      return { text: doc.text, fields, page: 1, status: invalid ? 'partial' : 'simulated',
        ...(invalid ? { error: { code: 'OCR_FIELD_INVALID', message: `${invalid} 个候选字段或其原文引用不可用。` } } : {}) };
    } catch { return failed(input, 'MOCK_OCR_READ_FAILED', '本地 Mock OCR 数据不可读或格式无效。'); }
  }
}
export class ApiOcrProvider implements OcrProvider {
  async extract(input: OcrInput): Promise<OcrOutput> { return failed(input, 'OCR_API_NOT_CONFIGURED', '未配置 OCR API；未发送文件或文本。'); }
}
export class RuleBasedMockExtractionProvider implements StructuredExtractionProvider {
  async extract(input: StructuredInput): Promise<StructuredOutput> {
    const { fields, missing } = extractFields(input.documentType, input.text, input.targetFields);
    if (input.preferCandidates) {
      // Tencent's structured fields carry the original PDF page. Parse only the fields it missed.
      const candidates = input.candidates ?? [];
      const unresolved = missing.filter(key => !candidates.some(field => field.key === key));
      const combined = [...candidates, ...fields.filter(field => !candidates.some(candidate => candidate.key === field.key))
        .map(field => ({ ...field, page: undefined }))];
      return { text: input.text, fields: combined, status: unresolved.length ? (combined.length ? 'partial' : 'failed') : 'success',
        ...(unresolved.length && { error: { code: 'FIELDS_UNRESOLVED', message: '未能唯一抽取：' + unresolved.join('、') } }) };
    }
    const retained = (input.candidates ?? []).filter(candidate => (!input.targetFields.length || input.targetFields.includes(candidate.key)) && !fields.some(field => field.key === candidate.key));
    return { text: input.text, fields: [...fields, ...retained], status: missing.length ? (fields.length || retained.length ? 'partial' : 'failed') : 'success',
      ...(missing.length ? { error: { code: input.text.trim() ? 'FIELDS_UNRESOLVED' : 'OCR_TEXT_EMPTY', message: `未能唯一抽取：${missing.join('、')}` } } : {}) };
  }
}
export class LlmStructuredExtractionProvider implements StructuredExtractionProvider {
  async extract(input: StructuredInput): Promise<StructuredOutput> {
    return { text: input.text, fields: input.candidates ?? [], status: 'failed', error: { code: 'LLM_NOT_CONFIGURED', message: '未配置大模型；未发送文本。' } };
  }
}

export async function extractAttachment(attachment: Attachment, ocr: OcrProvider, extraction: StructuredExtractionProvider): Promise<Attachment> {
  const revision = textRevision(attachment);
  const corrected = revision.source === 'manual_correction';
  const result = { ...attachment, textRevision: revision, extractedFields: corrected ? [] : attachment.extractedFields };
  let step = 'OCR';
  try {
    const raw: OcrOutput = corrected
      ? { text: attachment.extractedText, fields: [], page: 1, status: 'success' }
      : await ocr.extract(attachment);
    const conflictingKeys = [...new Set(raw.fields.map(field => field.key))].filter(key =>
      new Set(raw.fields.filter(field => field.key === key).map(field => JSON.stringify(field.value))).size > 1);
    result.extractedText = raw.text || attachment.extractedText;
    if (raw.source) {
      result.source = raw.source;
      result.textRevision = { ...revision, source: raw.source };
      result.ocrRequestIds = raw.requestIds;
      result.ocrText = raw.text;
    } else if (!corrected && attachment.source !== 'manual' && raw.status !== 'failed') result.ocrText = raw.text;
    const candidates = new Map((raw.source ? [] : result.extractedFields).map(field => [field.key, field]));
    raw.fields.forEach(field => candidates.set(field.key, field));
    result.extractedFields = [...candidates.values()];
    result.extractionStatus = raw.status;
    result.extractionError = raw.error;
    if (raw.status === 'failed') return result;
    step = 'STRUCTURED_EXTRACTION';
    const structured = await extraction.extract({ documentType: attachment.documentType, text: result.extractedText,
      candidates: result.extractedFields, targetFields: [], preferCandidates: raw.source === 'tencent_ocr',
      conflictKeys: conflictingKeys, allowLlm: raw.status !== 'simulated' && attachment.source !== 'mock_ocr' });
    result.llmExtraction = structured.llmExtraction;
    const byKey = new Map(result.extractedFields.map(field => [field.key, field]));
    structured.fields.forEach(field => byKey.set(field.key, field));
    result.extractedFields = [...byKey.values()];
    if (conflictingKeys.length) {
      const unresolved = structured.error?.code === 'FIELDS_UNRESOLVED'
        ? structured.error.message.split('：').slice(1).join('：').split('、').filter(Boolean) : [];
      result.extractionStatus = 'partial';
      result.extractionError = { code: 'FIELDS_UNRESOLVED', message: '未能唯一抽取：' + [...new Set([...conflictingKeys, ...unresolved])].join('、') };
      return result;
    }
    result.extractionError = structured.error ?? raw.error;
    result.extractionStatus = structured.status === 'failed' ? 'failed' : result.extractionError || structured.status === 'partial' ? 'partial' : raw.status;
  } catch (cause) {
    result.extractionStatus = 'failed';
    result.extractionError = { code: `${step}_EXCEPTION`, message: cause instanceof Error ? cause.message : '适配器异常。' };
  }
  return result;
}
