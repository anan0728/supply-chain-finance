import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { z } from 'zod';
import { originalPath } from './attachment-files.js';
import { maxTextBytes } from './attachment-text.js';
import { type OcrInput, type OcrOutput, type OcrProvider } from './extraction-providers.js';
import { TencentOcrClient, TencentOcrError } from './tencent-ocr-client.js';

type FieldValue = string | number | boolean;
type FieldConfig = { key: string; label: string; prompt: string; parse?: (raw: string) => FieldValue | undefined };

function parseDate(raw: string) {
  const parts = raw.normalize('NFKC').match(/^(\d{4})\s*[-./年]\s*(\d{1,2})\s*[-./月]\s*(\d{1,2})\s*日?$/);
  if (!parts) return undefined;
  const date = [parts[1], parts[2].padStart(2, '0'), parts[3].padStart(2, '0')].join('-');
  return z.string().date().safeParse(date).success ? date : undefined;
}

function parseAmount(raw: string) {
  const parts = raw.normalize('NFKC').trim().match(/^(?:人民币\s*|¥\s*|CNY\s*)?(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)\s*(万元|元)?$/i);
  if (!parts) return undefined;
  const amount = Number(parts[1].replaceAll(',', '')) * (parts[2] === '万元' ? 10000 : 1);
  return Number.isSafeInteger(Math.round(amount * 100)) ? Math.round(amount * 100) / 100 : undefined;
}

const customFields = {
  trade_contract: [
    { key: 'sellerName', label: '卖方名称', prompt: '提取供应货物的一方的完整主体名称。以条款明确的卖方、供方或乙方角色为准，勿按甲乙方顺序猜测。' },
    { key: 'buyerName', label: '买方名称', prompt: '提取采购货物的一方的完整主体名称。以条款明确的买方、需方或甲方角色为准，勿按甲乙方顺序猜测。' },
    { key: 'contractNo', label: '合同编号', prompt: '提取本合同的编号原文，勿采用附件、采购订单或发票编号。' },
    { key: 'amount', label: '含税合同总金额', prompt: '提取本合同人民币含税总价的数字及标注单位，勿使用单价、不含税金额、税额或分项金额。', parse: parseAmount },
    { key: 'contractDate', label: '合同签订日期', prompt: '提取明确标注的合同签署日期。保留完整年月日，无确定签订日则留空。', parse: parseDate },
    { key: 'paymentDate', label: '合同付款到期日', prompt: '提取合同明确约定的固定付款到期日期。仅有账期、付款条件或多个付款日时留空。', parse: parseDate }
  ],
  logistics_document: [
    { key: 'shipDate', label: '发货日期', prompt: '提取本交货单明确记载的实际发货、出库或送货日期，勿使用签收日期或打印日期。', parse: parseDate },
    { key: 'recipientName', label: '收货方名称', prompt: '提取接收货物的企业完整名称，勿使用联系人、发货方或承运人名称。' }
  ],
  receivable_confirmation: [
    { key: 'confirmingParty', label: '确认主体名称', prompt: '提取作出债权确认的企业完整名称，勿使用债权申报人或收款银行。' },
    { key: 'confirmationSeal', label: '确权签章状态', prompt: '观察本材料确权确认栏。确实看到已加盖的确认方印章时返回已加盖，明确可判断未加盖时返回未见，模糊或不适用时留空。签章栏提示词不构成已加盖。', parse: raw => raw === '已加盖' ? true : raw === '未见' ? false : undefined },
    { key: 'dueDate', label: '债权到期日', prompt: '提取材料明确确认的债权到期日期，勿使用落款日期或推算出的日期。', parse: parseDate }
  ]
} satisfies Partial<Record<OcrInput['documentType'], FieldConfig[]>>;

const invoiceFields: Record<string, Pick<FieldConfig, 'key' | 'parse'>> = {
  发票号码: { key: 'invoiceNo', parse: raw => raw.normalize('NFKC').replace(/^No\.?\s*/i, '').trim() },
  小写金额: { key: 'amount', parse: parseAmount },
  '价税合计(小写)': { key: 'amount', parse: parseAmount },
  价税合计: { key: 'amount', parse: parseAmount },
  销售方名称: { key: 'issuerName' },
  购买方名称: { key: 'recipientName' },
  开票日期: { key: 'invoiceDate', parse: parseDate }
};

const invoiceInfo = z.object({ Name: z.string(), Value: z.string() });
const documentInfo = z.object({
  WordList: z.array(z.object({ DetectedText: z.string().nullish() }).nullable()).nullish(),
  StructuralList: z.array(z.object({
    Groups: z.array(z.object({
      Lines: z.array(z.object({
        Key: z.object({ ConfigName: z.string().nullish(), AutoName: z.string().nullish() }).nullish(),
        Value: z.object({ AutoContent: z.string().nullish() }).nullish()
      }).nullable()).nullish()
    }).nullable()).nullish()
  }).nullable()).nullish()
});

function appendResult(fields: OcrOutput['fields'], config: Pick<FieldConfig, 'key' | 'parse'>, raw: string, page: number, quote: string, start: number) {
  if (/^(未识别|不详|未知|无法辨识|未提及|未找到|未提供|无|无此项|不存在|不适用|—|N\/A)$/i.test(raw.trim())) return;
  const value = config.parse ? config.parse(raw) : raw;
  if (value === undefined || value === '') return;
  if (!fields.some(field => field.key === config.key && field.value === value))
    fields.push({ key: config.key, value, page, quote, start, end: start + quote.length });
}

function resolveExplicitContractParties(text: string, fields: OcrOutput['fields']) {
  // Use only an explicit role in the recognized body, never the application name.
  const names = new Map<string, Set<string>>([['sellerName', new Set()], ['buyerName', new Set()]]);
  const body = text.replace(/腾讯云 OCR 结构化结果\n[\s\S]*?(?=\n\n+第 \d+ 页\n|$)/g, '');
  const pattern = /[甲乙]\s*方\s*[（(]\s*(买方|卖方)\s*[）)]\s*[:：]\s*([^\n，。；;]+)/g;
  for (const match of body.matchAll(pattern)) {
    const key = match[1] === '卖方' ? 'sellerName' : 'buyerName';
    names.get(key)!.add(match[2].trim());
  }
  return fields.filter(field => {
    const explicit = names.get(field.key);
    const candidates = fields.filter(candidate => candidate.key === field.key);
    if (!explicit || explicit.size !== 1 || new Set(candidates.map(candidate => candidate.value)).size < 2) return true;
    const name = [...explicit][0];
    return !candidates.some(candidate => candidate.value === name) || field.value === name;
  });
}

export class TencentOcrProvider implements OcrProvider {
  constructor(private readonly client: TencentOcrClient) {}

  async extract(input: OcrInput): Promise<OcrOutput> {
    let text = '';
    const fields: OcrOutput['fields'] = [];
    const requestIds: string[] = [];
    const output = { fields, page: 1, source: 'tencent_ocr' as const, requestIds };
    const isInvoice = input.documentType === 'invoice';
    const config: FieldConfig[] | undefined = customFields[input.documentType as keyof typeof customFields];
    const ext = extname(input.fileName).toLowerCase();
    const isPdf = ext === '.pdf';
    try {
      if (!input.originalFile) throw new TencentOcrError('OCR_FILE_MISSING', '未找到用于识别的附件原件。');
      if (!isPdf && !['.png', '.jpg', '.jpeg'].includes(ext))
        throw new TencentOcrError('OCR_UNSUPPORTED_FORMAT', '腾讯云 OCR 支持 PDF、PNG、JPG 和 JPEG。Word 可转为 PDF 后上传，或手工补录正文。');
      if (!isInvoice && !config) throw new TencentOcrError('OCR_UNSUPPORTED_DOCUMENT', '该材料类型未配置腾讯云 OCR。');
      const file = await readFile(originalPath({ ...input, originalFile: input.originalFile })).catch(() => undefined);
      if (!file?.length || file.length !== input.originalFile.sizeBytes)
        throw new TencentOcrError('OCR_FILE_MISSING', '附件原件无法读取，请重新上传。');
      const ImageBase64 = file.toString('base64');
      const pages = isPdf ? await PDFDocument.load(file).then(pdf => pdf.getPageCount()).catch(() => 0) : 1;
      if (!pages) throw new TencentOcrError('OCR_INVALID_PDF', '无法读取 PDF 页码，请检查文件是否损坏或加密。');
      for (let page = 1; page <= pages; page++) {
        const response = isInvoice
          ? await this.client.request('VatInvoiceOCR', { ImageBase64, ...(isPdf && { IsPdf: true, PdfPageNumber: page }) })
          : await this.client.request('ExtractDocMulti', {
            ImageBase64, ...(isPdf && { PdfPageNumber: page }), ConfigId: 'General', MultiModelVersion: '2.0',
            NewItemNames: config!.map(field => ({ KeyName: field.label, KeyType: 0, KeyPrompt: field.prompt + ' 无明确依据时留空。' })),
            ItemNamesShowMode: true, ReturnFullText: true, OutputLanguage: 'cn'
          });
        if (response.RequestId) requestIds.push(response.RequestId);
        const entries: Array<{ label: string; raw: string; field?: Pick<FieldConfig, 'key' | 'parse'> }> = [];
        let fullText = '';
        if (isInvoice) {
          const parsed = z.array(invoiceInfo.nullable()).safeParse(response.VatInvoiceInfos);
          if (!parsed.success) throw new TencentOcrError('OCR_INVALID_RESPONSE', '腾讯云发票响应没有可读取的字段列表。');
          for (const entry of parsed.data) {
            if (!entry?.Value.trim()) continue;
            const label = entry.Name.trim();
            entries.push({ label, raw: entry.Value.trim(), field: invoiceFields[label.normalize('NFKC').replace(/\s/g, '')] });
          }
        } else {
          const parsed = documentInfo.safeParse(response);
          if (!parsed.success) throw new TencentOcrError('OCR_INVALID_RESPONSE', '腾讯云文档响应没有可读取的抽取结果。');
          fullText = (parsed.data.WordList ?? []).map(entry => entry?.DetectedText?.trim()).filter(Boolean).join('\n');
          for (const group of parsed.data.StructuralList ?? []) {
            for (const row of group?.Groups ?? []) {
              for (const item of row?.Lines ?? []) {
                const raw = item?.Value?.AutoContent?.trim();
                const field = config!.find(field => [item?.Key?.ConfigName?.trim(), item?.Key?.AutoName?.trim()].includes(field.label));
                if (field && raw) entries.push({ label: field.label, raw, field });
              }
            }
          }
        }
        if (text) text += '\n\n';
        text += '第 ' + page + ' 页\n';
        const startOfFullText = text.length;
        text += fullText;
        const unmatched = entries.filter(entry => !fullText.includes(entry.raw));
        if (unmatched.length) text += (fullText ? '\n\n' : '') + '腾讯云 OCR 结构化结果\n';
        for (const entry of entries) {
          const offset = fullText.indexOf(entry.raw);
          const quote = offset < 0 ? entry.label + '：' + entry.raw : entry.raw;
          const start = offset < 0 ? text.length : startOfFullText + offset;
          if (offset < 0) text += quote + '\n';
          if (entry.field) appendResult(fields, entry.field, entry.raw, page, quote, start);
        }
        if (!entries.length && !fullText) throw new TencentOcrError('OCR_TEXT_EMPTY', '第 ' + page + ' 页没有识别到可用内容。');
        if (Buffer.byteLength(text) > maxTextBytes) {
          text = '';
          fields.length = 0;
          throw new TencentOcrError('OCR_TEXT_TOO_LARGE', 'OCR 正文超过 1 MiB，请将原件拆分后上传。');
        }
      }
      const resolved = input.documentType === 'trade_contract' ? resolveExplicitContractParties(text, fields) : fields;
      return { ...output, fields: resolved, text, status: 'success' };
    } catch (cause) {
      const error = cause instanceof TencentOcrError ? cause : new TencentOcrError('OCR_FAILED', '腾讯云 OCR 处理失败。');
      if (error.requestId) requestIds.push(error.requestId);
      return { ...output, text, status: 'failed', error: { code: error.code, message: error.message } };
    }
  }
}
