import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const output = await mkdtemp(resolve('data', 'step3-validation-'));
process.env.DATA_DIR = output;
const { runVerification } = await import('../server/src/verification-engine.ts');
const { readJson } = await import('../server/src/storage.ts');
const applicationId = 'V2-ENGINE-TEST';
const field = (key, value) => ({ key, value, quote: key + ':' + value, page: 1 });
const attachment = (documentType, values, suffix = '') => {
  const extractedFields = Object.entries(values).map(([key, value]) => field(key, value));
  return { attachmentId: documentType + suffix, applicationId, documentType, fileName: documentType + '.txt',
    source: 'manual', extractedText: extractedFields.map(field => field.quote).join('；'), extractedFields,
    extractionStatus: 'success', demoData: true };
};
const baseline = () => ({ applicationId, applicantName: '演示融资企业', financingEnterpriseName: '演示融资企业',
  upstreamEnterpriseName: '演示上一手', coreEnterpriseName: '演示核心', financingAmount: 100, financeMaturityDate: '2026-12-01',
  currency: 'CNY', creditTermDays: 90, goodsDescription: '演示物料', demoData: true,
  trade: { contractNo: 'DEMO-C', sellerName: '演示融资企业', buyerName: '演示核心', goodsDescription: '演示物料', invoiceNos: ['I1'] },
  attachments: [attachment('trade_contract', { sellerName: '演示融资企业', buyerName: '演示核心', amount: 100, contractDate: '2026-01-01', paymentDate: '2026-12-31' }),
    attachment('invoice', { invoiceNo: 'I1', amount: 100, issuerName: '演示融资企业', recipientName: '演示核心', invoiceDate: '2026-02-01' }),
    attachment('logistics_document', { shipDate: '2026-02-01' }),
    attachment('receivable_confirmation', { confirmingParty: '演示核心', confirmationSeal: true, dueDate: '2026-12-31' }),
    attachment('procurement_supporting_document', { sellerName: '演示上一手', buyerName: '演示融资企业' })] });
const success = (tool, input, response) => ({ tool, input, response, status: 'success', durationMs: 0, dataLabel: '演示数据', manualReviewRequired: false });
const deps = {
  ocr: { async extract(input) { return { text: input.extractedText, fields: input.extractedFields, page: 1, status: 'success' }; } },
  extraction: { async extract(input) { return { text: input.text, fields: input.candidates, status: 'success' }; } },
  registry: async input => success('query_business_registry', input, { registeredName: input.enterpriseName }),
  invoice: async input => success('verify_invoice', input, { invoiceNo: input.invoiceNo }),
  logistics: async input => success('query_logistics', input, {})
};
function setField(app, type, key, value) {
  const doc = app.attachments.find(doc => doc.documentType === type);
  doc.extractedFields = doc.extractedFields.filter(field => field.key !== key);
  if (value !== undefined) doc.extractedFields.push(field(key, value));
  doc.extractedText = doc.extractedFields.map(field => field.quote).join('；');
}
let count = 0;
async function check(name, mutate, itemId, expected, overrides = {}) {
  const app = baseline(); mutate(app);
  const task = await runVerification(app, { ...deps, ...overrides });
  assert.notEqual(task.status, 'failed', JSON.stringify(task.error));
  assert.equal(task.execution.stageResults.length, 5);
  assert.equal(task.execution.verificationItems.find(item => item.itemId === itemId).status, expected, name);
  assert(task.execution.toolCallCount <= 10);
  for (const item of task.execution.verificationItems) {
    assert(item.rule && item.evidenceIds.length && item.name && item.demoData);
    assert(item.evidenceIds.every(id => task.execution.evidenceItems.some(evidence => evidence.evidenceId === id)));
  }
  assert.equal((await readJson('runs', task.taskId)).taskId, task.taskId);
  count++; return task;
}
const normal = await check('正常', () => {}, 'contract_amount', '吻合'); assert.equal(normal.result.decision, 'pass');
await check('卖方不符', app => setField(app, 'trade_contract', 'sellerName', '其他企业'), 'contract_party_relation', '存疑');
await check('买方缺失', app => setField(app, 'trade_contract', 'buyerName', undefined), 'contract_party_relation', '待人工核验');
await check('合同金额不足', app => setField(app, 'trade_contract', 'amount', 90), 'contract_amount', '存疑');
await check('融资金额小于合同金额', app => setField(app, 'trade_contract', 'amount', 110), 'contract_amount', '吻合');
await check('金额不可读', app => setField(app, 'trade_contract', 'amount', '100'), 'contract_amount', '待人工核验');
await check('多票汇总', app => { setField(app, 'invoice', 'amount', 40); app.attachments.push(attachment('invoice', { invoiceNo: 'I2', amount: 60, issuerName: '演示融资企业', recipientName: '演示核心', invoiceDate: '2026-02-01' }, '-2')); }, 'invoice_amount_total', '吻合');
await check('重复发票', app => app.attachments.push({ ...app.attachments[1], attachmentId: 'invoice-duplicate' }), 'invoice_amount_total', '待人工核验');
await check('无关联发票', app => setField(app, 'invoice', 'recipientName', '无关企业'), 'invoice_amount_total', '待人工核验');
await check('发票金额不足', app => setField(app, 'invoice', 'amount', 99), 'invoice_amount_total', '存疑');
await check('发票缺失', app => { app.attachments = app.attachments.filter(doc => doc.documentType !== 'invoice'); }, 'invoice_amount_total', '缺失');
const noProcurement = await check('不要求采购佐证', app => app.attachments.pop(), 'contract_party_relation', '吻合');
assert(!noProcurement.execution.verificationItems.some(item => item.itemId === 'procurement_support'));
await check('物流早发', app => setField(app, 'logistics_document', 'shipDate', '2025-12-31'), 'logistics_date', '存疑');
await check('缺确权签章', app => setField(app, 'receivable_confirmation', 'confirmationSeal', false), 'receivable_confirmation', '缺失');
await check('确认主体缺失', app => setField(app, 'receivable_confirmation', 'confirmingParty', undefined), 'receivable_confirmation', '待人工核验');
await check('融资到期过晚', app => { app.financeMaturityDate = '2027-01-01'; }, 'finance_maturity_date', '存疑');
await check('无日期依据', app => { setField(app, 'trade_contract', 'paymentDate', undefined); setField(app, 'receivable_confirmation', 'dueDate', undefined); }, 'finance_maturity_date', '待人工核验');
await check('发票账期依据', app => { setField(app, 'trade_contract', 'paymentDate', undefined); setField(app, 'receivable_confirmation', 'dueDate', undefined); setField(app, 'invoice', 'creditTermDays', 365); }, 'finance_maturity_date', '吻合');
await check('日期依据冲突', app => setField(app, 'receivable_confirmation', 'dueDate', '2026-12-30'), 'finance_maturity_date', '待人工核验');
await check('无引用不能通过', app => { app.attachments[0].extractedFields.forEach(field => delete field.quote); }, 'contract_amount', '待人工核验');
await check('同附件候选冲突', app => { app.attachments[0].extractedFields.push(field('amount', 120)); app.attachments[0].extractedText += '；amount:120'; }, 'contract_amount', '待人工核验');
const failedTool = await check('单工具抛错隔离', () => {}, 'invoice_amount_total', '待人工核验', { invoice: async () => { throw Error('模拟异常'); } });
assert.equal(failedTool.execution.verificationItems.find(item => item.itemId === 'logistics_date').status, '吻合');
await check('工具真实超时', () => {}, 'logistics_date', '待人工核验', { logistics: () => new Promise(() => {}) });
const capped = await check('调用限额', app => {
  for (let index = 2; index <= 13; index++) app.attachments.push(attachment('invoice', { invoiceNo: 'I' + index, amount: 1, issuerName: '演示融资企业', recipientName: '演示核心', invoiceDate: '2026-02-01' }, '-' + index));
}, 'invoice_amount_total', '待人工核验'); assert.equal(capped.execution.toolCallCount, 10);
const main = await runVerification('APP-2024-001');
assert.equal(main.result.decision, 'manual_review');
assert.equal(main.execution.verificationItems.find(item => item.itemId === 'invoice_amount_total').status, '存疑');
assert.equal(main.execution.verificationItems.find(item => item.itemId === 'logistics_date').status, '存疑');
assert.equal(main.execution.verificationItems.find(item => item.itemId === 'receivable_confirmation').status, '缺失');

const child = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], { env: { ...process.env, PORT: '8793' }, stdio: ['ignore', 'pipe', 'pipe'] });
let serverOutput = ''; child.stdout.on('data', chunk => { serverOutput += chunk; }); child.stderr.on('data', chunk => { serverOutput += chunk; });
const request = async (path, method = 'GET', body, expected = 200) => {
  const response = await fetch('http://127.0.0.1:8793/api' + path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const result = await response.json(); assert.equal(response.status, expected, JSON.stringify(result)); return result;
};
try {
  let ready = false;
  for (let attempt = 0; attempt < 120; attempt++) { if (serverOutput.includes('API listening')) { ready = true; break; } if (child.exitCode !== null) throw Error(serverOutput); await delay(100); }
  ready ||= serverOutput.includes('API listening');
  assert(ready, serverOutput);
  const futureDate = days => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const app = { ...baseline(), financeMaturityDate: futureDate(30) };
  await request('/applications', 'POST', app, 201);
  assert.equal((await request('/applications/' + applicationId)).application.financeMaturityDate, app.financeMaturityDate);
  await request('/applications', 'POST', app, 409);
  await request('/applications/' + applicationId, 'PUT', { ...app, financeMaturityDate: futureDate(60) });
  await request('/applications/' + applicationId + '/attachments', 'POST', attachment('invoice', { invoiceNo: 'I2', amount: 1 }, '-api'), 201);
  assert.equal((await request('/applications/' + applicationId + '/attachments')).attachments.length, 6);
  await request('/applications', 'POST', { ...app, financeMaturityDate: undefined }, 400);
  const started = await request('/verification', 'POST', app, 201);
  const saved = await request('/verification/' + started.taskId);
  assert.equal(saved.application.financeMaturityDate, app.financeMaturityDate, '核验使用请求快照');
  assert.equal(saved.application.attachments.length, 5);
  await request('/review/' + started.taskId, 'POST', { reviewer: '演示验收员', action: 'reject', comment: '' }, 400);
  await request('/review/' + started.taskId, 'POST', { reviewer: '演示验收员', action: 'reject', itemId: 'not-present', comment: '原因' }, 400);
  await request('/review/' + started.taskId, 'POST', { reviewer: '演示验收员', action: 'reject', itemId: 'invoice_amount_total', comment: '演示人工确认：补充发票依据' }, 201);
  assert.equal((await request('/review/' + started.taskId)).records[0].itemId, 'invoice_amount_total');
  console.log(JSON.stringify({ engineCases: count, apiChecks: 13, mainTaskId: main.taskId, output, result: 'passed' }, null, 2));
} finally { child.kill(); }
