import { z } from 'zod';
import type { Attachment } from './contracts.js';

type Kind = 'text' | 'date' | 'amount' | 'days' | 'seal';
type Definition = { kind: Kind; labels: string[] };
const field = (kind: Kind, ...labels: string[]): Definition => ({ kind, labels });
const seller = field('text', '卖方');
const buyer = field('text', '买方');
export const documentFields: Record<Attachment['documentType'], Record<string, Definition>> = {
  trade_contract: { sellerName: seller, buyerName: buyer, amount: field('amount', '合同金额', '含税金额', '金额'),
    contractNo: field('text', '合同编号'), contractDate: field('date', '签订日', '签订日期'), paymentDate: field('date', '付款日', '合同付款日') },
  invoice: { invoiceNo: field('text', '发票号码'), amount: field('amount', '价税合计', '发票金额'),
    issuerName: field('text', '开票方'), recipientName: field('text', '受票方'), invoiceDate: field('date', '开票日期'), creditTermDays: field('days', '发票账期', '账期') },
  logistics_document: { shipDate: field('date', '发货日期'), recipientName: field('text', '收货方') },
  receivable_confirmation: { confirmingParty: field('text', '确认主体'), confirmationSeal: field('seal', '确权签章'), dueDate: field('date', '债权到期日') },
  procurement_supporting_document: { sellerName: seller, buyerName: buyer, contractNo: field('text', '合同编号') }
};

function valueOf(kind: Kind, raw: string): string | number | boolean | undefined {
  if (!raw || /^(未识别|不详|未知|无法辨识|—)$/.test(raw)) return undefined;
  if (kind === 'date') return z.string().date().safeParse(raw).success ? raw : undefined;
  if (kind === 'seal') return raw === '已加盖' ? true : raw === '未见' ? false : undefined;
  if (kind === 'amount' || kind === 'days') {
    const pattern = kind === 'days' ? /^(\d+)\s*天?$/ : /^(\d+(?:\.\d{1,2})?)\s*(万元|元)?$/;
    const match = raw.match(pattern);
    if (!match || !Number.isFinite(Number(match[1]))) return undefined;
    return match[2] === '万元' ? Math.round(Number(match[1]) * 10000) : Number(match[1]);
  }
  return raw;
}

export function extractFields(type: Attachment['documentType'], text: string, targets: string[]) {
  const definitions = documentFields[type];
  const keys = [...new Set(targets.length ? targets : Object.keys(definitions))];
  const fields: Attachment['extractedFields'] = [];
  const missing: string[] = [];
  for (const key of keys) {
    const def = Object.hasOwn(definitions, key) ? definitions[key] : undefined;
    if (!def) { missing.push(key); continue; }
    const pattern = new RegExp('(?:^|[，。；;\\n])[^\\S\\r\\n]*((?:' + def.labels.join('|') + ')[^\\S\\r\\n]*[:：][^\\S\\r\\n]*([^，。；;\\n]+))', 'g');
    const matches = [...text.matchAll(pattern)];
    const match = matches[0];
    const value = match && valueOf(def.kind, match[2].trim());
    if (value === undefined || matches.length !== 1) {
      if (targets.length || !['contractNo', 'creditTermDays', 'paymentDate', 'dueDate'].includes(key) || matches.length) missing.push(key);
      continue;
    }
    const quote = match[1], start = match.index! + match[0].length - quote.length;
    fields.push({ key, value, quote, page: 1, start, end: start + quote.length, confidence: 1 });
  }
  return { fields, missing };
}
