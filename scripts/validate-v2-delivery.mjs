import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { applicationDate, financingDays } from '../server/dist/application-dates.js';

const root = resolve(import.meta.dirname, '..');
await mkdir(join(root, 'data/step6-validation'), { recursive: true });
const output = await mkdtemp(join(root, 'data/step6-validation/api-'));
const port = Number(process.env.SCF_DELIVERY_PORT ?? 8797), base = `http://127.0.0.1:${port}/api`;
const report = { dataLabel: '演示数据：构建后服务最终验收', output, checks: [], result: 'running' };
let child, serverLog = '';
const record = (name, details) => report.checks.push({ name, ...details });
async function start() {
  let ready = false;
  child = spawn(process.execPath, [join(root, 'server/dist/index.js')], {
    cwd: root, env: { ...process.env, PORT: String(port), DATA_DIR: output }, stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.on('data', chunk => { serverLog += chunk; if (String(chunk).includes('API listening')) ready = true; });
  child.stderr.on('data', chunk => { serverLog += chunk; });
  const startupError = new Promise((_, reject) => child.once('error', reject));
  await Promise.race([startupError, (async () => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (ready) return;
      assert.equal(child.exitCode, null, serverLog); await delay(100);
    }
    throw Error('API 启动超时：' + serverLog);
  })()]);
}
async function stop() {
  if (child && child.exitCode === null) { const exited = once(child, 'exit'); child.kill(); await exited; }
}
async function request(path, { method = 'GET', body, status = 200 } = {}) {
  const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15000) });
  const result = await response.json(); assert.equal(response.status, status, JSON.stringify(result));
  record(method + ' ' + path, { status: response.status }); return result;
}
try {
  await start();
  assert.deepEqual((await request('/evals')).tasks, [], '新的隔离目录应返回空评测历史');
  const evalCases = async () => (await request('/eval/cases')).cases;
  const untested = await evalCases();
  assert.equal(untested.length, 13);
  assert(untested.every(sample => sample.lastResult === '未评测'));
  assert.deepEqual(untested.filter(sample => sample.focus.some(item => item.topic === '发票' && item.status === '存疑'))
    .map(sample => sample.applicationId), ['APP-2024-001']);
  for (const configuration of [{ sampleIds: [] }, { sampleScope: 'selected' }, { sampleScope: 'selected', sampleIds: [] },
    { sampleIds: null }, { sampleIds: 'APP-2024-001' }, { sampleIds: ['UNKNOWN'] }, { sampleScope: 'all', sampleIds: ['APP-2024-001'] }]) {
    await request('/eval', { method: 'POST', status: 400, body: { name: '无效选集', datasetRef: 'data/cases/standard_answers.json', configuration } });
  }
  assert.deepEqual((await request('/evals')).tasks, [], '无效选集不得创建任务');
  const catalog = await request('/applications'); assert.equal(catalog.applications.length, 13);
  const main = catalog.applications.find(app => app.applicationId === 'APP-2024-001');
  const normal = catalog.applications.find(app => app.applicationId === 'APP-2024-002');
  const today = applicationDate(new Date());
  const later = days => new Date(Date.parse(today + 'T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10);
  assert.equal(applicationDate('2026-12-31T16:01:00Z'), '2027-01-01');
  assert.equal(financingDays('2028-02-28', '2028-03-01'), 2);
  assert.equal(main.applicationSource, 'mock');
  assert.equal(main.financeTermDays, 90);
  const createdApp = { applicationId: 'DEMO-DELIVERY-V2', financingEnterpriseName: '演示交付融资企业',
    upstreamEnterpriseName: '演示交付核心企业', coreEnterpriseName: '演示交付核心企业', financingAmount: 50000,
    financeMaturityDate: later(30), goodsDescription: '演示钢板', currency: 'CNY', demoData: true, attachments: [],
    submittedAt: '2000-01-01T00:00:00Z', financeTermDays: 1, applicationSource: 'mock' };
  const created = await request('/applications', { method: 'POST', body: createdApp, status: 201 });
  assert.equal(applicationDate(created.application.submittedAt), today);
  assert.equal(created.application.financeTermDays, 30);
  assert.equal(created.application.applicationSource, 'manual');
  assert.equal(created.application.creditTermDays, undefined);
  await request('/applications', { method: 'POST', body: createdApp, status: 409 });
  const edited = await request('/applications/' + createdApp.applicationId, { method: 'PUT', body: { ...createdApp, financeMaturityDate: later(45) } });
  assert.equal(edited.application.submittedAt, created.application.submittedAt);
  assert.equal(edited.application.financeMaturityDate, later(45));
  assert.equal(edited.application.financeTermDays, 45);
  await request('/applications', { method: 'POST', body: { ...createdApp, applicationId: 'DEMO-NO-DATE', financeMaturityDate: undefined }, status: 400 });
  const invalidDate = await request('/applications', { method: 'POST', body: { ...createdApp, applicationId: 'DEMO-SAME-DAY', financeMaturityDate: today }, status: 400 });
  assert.equal(invalidDate.error.code, 'MATURITY_NOT_AFTER_APPLICATION');
  await request('/applications/' + createdApp.applicationId + '/attachments', { method: 'POST', status: 201,
    body: { attachmentId: 'DEMO-DELIVERY-CONTRACT', documentType: 'trade_contract', fileName: '演示交付合同.txt', source: 'manual',
      extractedText: '卖方：演示交付融资企业，买方：演示交付核心企业，合同金额：50000，签订日：' + today + '，付款日：' + later(45) + '。',
      extractionStatus: 'pending', extractedFields: [], demoData: true } });
  assert.equal((await request('/applications/' + createdApp.applicationId + '/attachments')).attachments.length, 1);
  const manual = (await request('/applications/' + createdApp.applicationId)).application;
  const manualRun = await request('/verification', { method: 'POST', body: manual, status: 201 });
  const manualTask = await request('/verification/' + manualRun.taskId);
  assert.equal(manualTask.execution.verificationItems.find(item => item.itemId === 'contract_amount').status, '吻合');
  assert.equal(manualTask.application.financeMaturityDate, later(45));
  assert.equal(manualTask.application.submittedAt, created.application.submittedAt);
  assert.equal(manualTask.application.financeTermDays, 45);
  const catalogWithResults = async () => (await request('/applications?include=verification')).latestVerifications;
  assert.equal((await catalogWithResults())[manual.applicationId].stale, false, '提取结果不能把原输入误判为变更');
  await request('/applications/' + manual.applicationId, { method: 'PUT', body: { ...manual, financingAmount: 52000 } });
  assert.equal((await catalogWithResults())[manual.applicationId].stale, true);
  await request('/applications/' + manual.applicationId, { method: 'PUT', body: manual });
  assert.equal((await catalogWithResults())[manual.applicationId].stale, false);
  await request('/applications/' + manual.applicationId + '/attachments', { method: 'POST', status: 201,
    body: { ...manual.attachments[0], attachmentId: 'DEMO-DELIVERY-SUPPLEMENT' } });
  const changed = (await catalogWithResults())[manual.applicationId];
  assert.equal(changed.taskId, manualRun.taskId);
  assert.equal(changed.stale, true);
  assert.equal(changed.workflowStatus, '待人工核验');
  const uploads = '/applications/' + manual.applicationId + '/attachments';
  const samples = [
    ['pdf', Buffer.from('%PDF-1.4\n%local upload check\n%%EOF')],
    ['doc', Buffer.from('d0cf11e0a1b11ae1', 'hex')],
    ['docx', Buffer.concat([Buffer.from('504b0304', 'hex'), Buffer.from('[Content_Types].xml word/document.xml')])]
  ];
  for (const [ext, bytes] of samples) {
    const attachmentId = 'original-' + ext, body = { attachmentId, documentType: 'trade_contract', fileName: '测试.' + ext,
      source: 'manual', fileBase64: bytes.toString('base64') };
    await request(uploads, { method: 'POST', status: 400, body: { ...body, fileBase64: 'eA==' } });
    const added = await request(uploads, { method: 'POST', status: 201, body });
    assert.equal(added.attachment.originalFile.sizeBytes, bytes.length);
    assert.equal(added.attachment.fileBase64, undefined);
    const download = await fetch(base + uploads + '/' + attachmentId + '/file');
    assert.equal(download.status, 200); assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);
    await request(uploads, { method: 'POST', status: 409, body });
  }
  const withOriginals = (await request('/applications/' + manual.applicationId)).application;
  const originalRun = await request('/verification', { method: 'POST', body: withOriginals, status: 201 });
  const originalTask = await request('/verification/' + originalRun.taskId);
  assert.equal(originalTask.execution.verificationItems.find(item => item.itemId === 'contract_amount').status, '待人工核验');
  assert(originalTask.application.attachments.filter(file => file.originalFile).every(file => file.extractionError?.code === 'OCR_TEXT_EMPTY'));
  const normalRun = await request('/verification', { method: 'POST', body: normal, status: 201 });
  assert.equal(normalRun.decision, 'pass');
  const normalResult = (await catalogWithResults())[normal.applicationId];
  assert.equal(normalResult.stale, false);
  assert.equal(normalResult.needsManualReview, false);
  assert.equal(normalResult.workflowStatus, '无需核验');
  const unnecessaryReview = await request('/review/' + normalRun.taskId, { method: 'POST', status: 409,
    body: { reviewer: '演示审核员', itemId: 'contract_amount', action: 'approve', comment: '无异常' } });
  assert.equal(unnecessaryReview.error.code, 'REVIEW_NOT_REQUIRED');
  const started = await request('/verification?async=1', { method: 'POST', body: main, status: 201 });
  assert.equal(started.status, 'running'); report.mainTaskId = started.taskId;
  let task; const snapshots = [];
  for (let attempt = 0; attempt < 200; attempt++) {
    task = await request('/verification/' + started.taskId);
    const stages = task.execution.stageResults.map(stage => stage.stage);
    assert(stages.length >= (snapshots.at(-1)?.stages.length ?? 0)); snapshots.push({ status: task.status, stages });
    if (!['pending', 'running'].includes(task.status)) break; await delay(50);
  }
  assert.equal(task.status, 'needs_review'); assert.equal(task.result.decision, 'manual_review');
  assert.equal(task.application.financeMaturityDate, '2024-06-15'); assert.equal(task.execution.stageResults.length, 5);
  assert(task.execution.stageResults.every(stage => Date.parse(stage.finishedAt) >= Date.parse(stage.startedAt)));
  const answers = JSON.parse(await readFile(join(root, 'data/cases/standard_answers.json'), 'utf8'));
  assert.deepEqual(task.execution.verificationItems.map(({ itemId, status }) => ({ itemId, status })),
    answers.samples.find(app => app.applicationId === main.applicationId).verificationItems.map(({ itemId, status }) => ({ itemId, status })));
  assert(task.execution.toolCallCount <= 10); report.snapshots = snapshots;
  const reviewPath = '/review/' + task.taskId;
  await request(reviewPath, { method: 'POST', status: 400, body: { reviewer: '演示交付审核员', itemId: 'invoice_amount_total', action: 'reject', comment: '' } });
  await request(reviewPath, { method: 'POST', status: 400, body: { reviewer: '演示交付审核员', itemId: '不存在的核验项', action: 'reject', comment: '演示原因' } });
  for (const action of ['reject', 'approve']) await request(reviewPath, { method: 'POST', status: 201,
    body: { reviewer: '演示交付审核员', itemId: 'invoice_amount_total', action, comment: '演示验收：测试' + action + '记录持久化。' } });
  assert.equal((await catalogWithResults())[main.applicationId].workflowStatus, '待人工核验');
  for (const item of task.execution.verificationItems.filter(item => item.requiresManualReview && item.itemId !== 'invoice_amount_total')) {
    await request(reviewPath, { method: 'POST', status: 201, body: { reviewer: '演示交付审核员', itemId: item.itemId, action: 'reject', comment: '已核对原始证据。' } });
  }
  assert.equal((await catalogWithResults())[main.applicationId].workflowStatus, '已核验');
  const reviewedCount = (await request(reviewPath)).records.length;
  await request(reviewPath, { method: 'POST', status: 409, body: { reviewer: '演示审核员', action: 'reject', comment: '已结束的任务' } });
  await request('/review/' + originalRun.taskId, { method: 'POST', status: 201, body: { reviewer: '演示旧客户端', action: 'reject', comment: '演示验收：兼容不传 itemId 的请求。' } });
  assert.equal((await catalogWithResults())[manual.applicationId].workflowStatus, '已核验');
  await request(uploads, { method: 'POST', status: 201, body: { ...manual.attachments[0], attachmentId: 'after-review' } });
  assert.equal((await catalogWithResults())[manual.applicationId].workflowStatus, '待人工核验');
  const legacy = { applicationId: 'DEMO-DELIVERY-V1', applicantName: '演示旧版融资企业', financingAmount: 100, currency: 'CNY',
    trade: { contractNo: 'DEMO-C', buyerName: '演示旧版核心企业', sellerName: '演示旧版融资企业', goodsDescription: '演示物料', invoiceNos: ['DEMO-I'] } };
  await request('/applications', { method: 'POST', body: legacy, status: 201 });
  const legacyRun = await request('/verification', { method: 'POST', body: legacy, status: 201 });
  assert.equal(legacyRun.status, 'needs_review');
  const evaluation = await request('/eval', { method: 'POST', status: 201, body: { name: '演示最终交付评测', datasetRef: 'data/cases/standard_answers.json',
    configuration: { promptVersion: 'prompt_v0.4', rulesVersion: 'rules_v0.3', sampleIds: ['APP-2024-002'] } } });
  report.evalTaskId = evaluation.evalTaskId;
  const savedEval = await request('/eval/' + evaluation.evalTaskId); assert.equal(savedEval.summary.completed, 1);
  assert.equal(savedEval.evaluation.sampleScope, 'selected');
  assert.deepEqual(savedEval.evaluation.sampleIds, [normal.applicationId]);
  const afterSingle = await evalCases();
  assert(afterSingle.every(sample => sample.lastResult === (sample.applicationId === normal.applicationId ? '与答案一致' : '未评测')));
  assert.deepEqual(savedEval.evaluation.failureSampleIds, []);
  assert.equal((await catalogWithResults())[normal.applicationId].taskId, normalRun.taskId, '离线评测不替换工作台结果');
  assert.deepEqual((await request('/evals')).tasks.map(task => task.evalTaskId), [evaluation.evalTaskId]);
  const artifacts = await request('/artifacts');
  for (const file of artifacts.files) {
    const response = await fetch(`http://127.0.0.1:${port}` + file.download, { method: 'HEAD', signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200); record('HEAD ' + file.download, { status: response.status });
  }
  await stop(); await start();
  assert.equal((await request('/verification/' + task.taskId)).result.decision, 'manual_review');
  assert.equal((await request(reviewPath)).records.length, reviewedCount);
  assert.equal((await catalogWithResults())[main.applicationId].workflowStatus, '已核验');
  assert.equal((await request('/applications/' + createdApp.applicationId)).application.attachments.length, 6);
  assert.deepEqual(Buffer.from(await (await fetch(base + uploads + '/original-pdf/file')).arrayBuffer()), samples[0][1]);
  assert.deepEqual((await catalogWithResults())[normal.applicationId], normalResult);
  assert.deepEqual((await request('/evals')).tasks.map(task => task.evalTaskId), [evaluation.evalTaskId]);
  record('服务重启后读取申请、附件、核验、复核与评测历史', { result: 'passed' });
  const firstInvoice = main.attachments.find(file => file.documentType === 'invoice');
  const textPath = '/applications/' + main.applicationId + '/attachments/' + firstInvoice.attachmentId + '/text';
  const revise = (text, expectedVersion, status = 200) => request(textPath, {
    method: 'PUT', status, body: { text, expectedVersion, operator: '演示校对员' }
  });
  assert.equal((await revise(firstInvoice.extractedText, 1)).changed, false);
  assert.equal((await catalogWithResults())[main.applicationId].workflowStatus, '已核验');
  const editedText = firstInvoice.extractedText.replace('价税合计：600000', '价税合计：68 万元');
  assert.notEqual(editedText, firstInvoice.extractedText);
  const revised = (await revise(editedText, 1)).attachment;
  assert.equal(revised.ocrText, firstInvoice.extractedText);
  assert.equal(revised.textRevision.version, 2);
  assert.equal(revised.textRevision.updatedBy, '演示校对员');
  assert(Date.parse(revised.textRevision.updatedAt));
  assert.deepEqual(revised.extractedFields, []);
  assert.equal((await catalogWithResults())[main.applicationId].workflowStatus, '待人工核验');
  await revise('过期客户端正文', 1, 409);
  assert.equal((await revise(editedText, 1)).changed, false, '重复提交同一修改应幂等');
  const runWithOldClient = await request('/verification', { method: 'POST', body: main, status: 201 });
  const corrected = await request('/verification/' + runWithOldClient.taskId);
  const total = run => run.execution.verificationItems.find(item => item.itemId === 'invoice_amount_total').documentValue.total;
  const invoiceIn = run => run.application.attachments.find(file => file.attachmentId === firstInvoice.attachmentId);
  const amountEvidence = run => run.execution.evidenceItems.filter(ev => ev.sourceRef === firstInvoice.attachmentId + ':amount');
  const snapshot = await request('/verification/' + task.taskId);
  assert.equal(total(snapshot), 1200000); assert.equal(total(corrected), 1280000);
  assert.equal(invoiceIn(snapshot).extractedText, firstInvoice.extractedText);
  assert.equal(invoiceIn(corrected).extractedText, editedText);
  assert.equal(invoiceIn(corrected).ocrText, firstInvoice.extractedText);
  assert.equal(invoiceIn(corrected).textRevision.version, 2);
  assert(amountEvidence(corrected).length && amountEvidence(corrected).every(ev =>
    ev.sourceType === 'manual' && ev.value === 680000 && ev.quote === '价税合计：68 万元'));
  assert.equal((await revise(editedText.replace('价税合计：68 万元，', ''), 2)).attachment.textRevision.version, 3);
  const missingRun = await request('/verification', { method: 'POST', body: { applicationId: main.applicationId }, status: 201 });
  const missing = await request('/verification/' + missingRun.taskId);
  assert.equal(total(missing), 600000);
  assert.equal(amountEvidence(missing).length, 0, '删除字段后不可沿用旧金额或引用');
  record('发票校对后原文与历史任务保持原金额，新核验使用新的字段和引用', {
    beforeTaskId: task.taskId, afterTaskId: corrected.taskId, beforeTotal: total(snapshot), afterTotal: total(corrected)
  });
  const limit = 1024 * 1024;
  const boundary = '测'.repeat(Math.floor(limit / 3)) + 'a';
  assert.equal(Buffer.byteLength(boundary), limit);
  const largeDoc = { attachmentId: 'boundary-text', documentType: 'invoice', fileName: '容量边界.txt', source: 'manual', extractedText: boundary };
  await request(uploads, { method: 'POST', body: { ...largeDoc, extractedText: boundary + 'a' }, status: 413 });
  const stored = await request(uploads, { method: 'POST', body: largeDoc, status: 201 });
  assert.equal(stored.attachment.extractedText, boundary);
  await revise(boundary + 'a', 3, 413);
  await request('/verification', { method: 'POST', status: 413, body: { ...normal,
    attachments: [{ ...normal.attachments[0], extractedText: boundary + 'a' }] } });
  report.result = 'passed';
} catch (cause) { report.result = 'failed'; report.error = cause.stack ?? String(cause); process.exitCode = 1; }
finally {
  await stop(); await writeFile(join(output, 'server.log'), serverLog);
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ result: report.result, checks: report.checks.length, output, mainTaskId: report.mainTaskId, evalTaskId: report.evalTaskId, error: report.error }, null, 2));
