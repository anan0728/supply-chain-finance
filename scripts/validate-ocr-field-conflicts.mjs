import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { PDFDocument } from 'pdf-lib';

const dataDir = await mkdtemp(resolve('data/step6-validation/ocr-fields-'));
process.env.DATA_DIR = dataDir;
const { TencentOcrProvider } = await import('../server/src/tencent-ocr-provider.ts');
const { extractAttachment, RuleBasedMockExtractionProvider } = await import('../server/src/extraction-providers.ts');
const { originalPath } = await import('../server/src/attachment-files.ts');
const { runVerification } = await import('../server/src/verification-engine.ts');
const id = 'OCR-CONFLICT-TEST';
const pdf = await PDFDocument.create();
pdf.addPage(); pdf.addPage();
const bytes = Buffer.from(await pdf.save());
const file = { applicationId: id, attachmentId: 'contract', documentType: 'trade_contract', fileName: '合同.pdf',
  source: 'manual', extractedText: '', extractedFields: [], extractionStatus: 'pending', demoData: true,
  originalFile: { sha256: 'a'.repeat(64), sizeBytes: bytes.length } };
await mkdir(join(dataDir, 'uploads'), { recursive: true });
await writeFile(originalPath(file), bytes);
const entry = (name, value) => ({ Key: { ConfigName: name }, Value: { AutoContent: value } });
const response = (page, conflict = false) => {
  const lines = page === 1
    ? [entry('卖方名称', '演示卖方'), entry('买方名称', '演示买方'), entry('含税合同总金额', '1000元'), entry('合同签订日期', '2026-01-01')]
    : [entry('卖方名称', conflict ? '另一卖方' : '不存在'), entry('买方名称', '不存在'), entry('合同编号', '不存在'), entry('含税合同总金额', '不存在')];
  return { RequestId: 'mock-' + page, StructuralList: [{ Groups: [{ Lines: lines }] }],
    WordList: conflict === 'explicit' && page === 1
      ? [{ DetectedText: '甲方(买方)：演示买方' }, { DetectedText: '乙方(卖方)：演示卖方' }, { DetectedText: '含税总额：1000元' }]
      : lines.map(line => ({ DetectedText: line.Value.AutoContent })) };
};
const ocr = conflict => new TencentOcrProvider({ request: async (_action, params) => response(params.PdfPageNumber, conflict) });
const extraction = new RuleBasedMockExtractionProvider();
const normal = await extractAttachment(file, ocr(false), extraction);
assert.equal(normal.extractedFields.find(field => field.key === 'sellerName')?.value, '演示卖方');
assert.equal(normal.extractedFields.find(field => field.key === 'buyerName')?.value, '演示买方');
assert.equal(normal.extractedFields.find(field => field.key === 'amount')?.value, 1000);
assert(!normal.extractedFields.some(field => field.value === '不存在'));
const application = { applicationId: id, financingEnterpriseName: '演示卖方', upstreamEnterpriseName: '演示买方',
  coreEnterpriseName: '演示买方', financingAmount: 600, currency: 'CNY', financeMaturityDate: '2026-12-01',
  goodsDescription: '演示货物', demoData: true, attachments: [file] };
const task = await runVerification(application, { ocr: ocr(false), extraction });
const item = name => task.execution.verificationItems.find(value => value.itemId === name);
assert.equal(item('contract_amount').documentValue, 1000);
assert.equal(item('contract_amount').status, '吻合');
assert.equal(item('contract_party_relation').status, '吻合');
const conflict = await runVerification(application, { ocr: ocr(true), extraction });
const conflictAmount = conflict.execution.verificationItems.find(value => value.itemId === 'contract_amount');
const conflictParty = conflict.execution.verificationItems.find(value => value.itemId === 'contract_party_relation');
assert.equal(conflict.application.attachments[0].extractionStatus, 'partial');
assert.equal(conflictAmount.documentValue, 1000);
assert.equal(conflictAmount.status, '吻合');
assert.equal(conflictParty.status, '待人工核验');
const explicit = await runVerification(application, { ocr: ocr('explicit'), extraction });
assert.equal(explicit.execution.verificationItems.find(value => value.itemId === 'contract_party_relation').status, '吻合');
assert.equal(explicit.application.attachments[0].extractedFields.find(field => field.key === 'sellerName').value, '演示卖方');
console.log('OCR_FIELD_REGRESSION_OK 占位值已过滤，真实冲突仅影响对应字段。');
