import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
const base = process.env.SCF_API_BASE ?? 'http://127.0.0.1:8787/api';
assert(['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname), '仅允许本地演示服务');
const request = async (path, body) => {
  const response = await fetch(base + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  return { status: response.status, body: await response.json() };
};
const app = await request('/applications/APP-2024-001');
assert.equal(app.status, 200); assert.equal(app.body.application.financeMaturityDate, '2024-06-15');
const created = await request('/verification?async=1', app.body.application);
assert.equal(created.status, 201); assert.equal(created.body.status, 'running');
const snapshots = []; let task;
for (let attempt = 0; attempt < 200; attempt++) {
  const response = await request('/verification/' + created.body.taskId);
  assert.equal(response.status, 200); task = response.body;
  const stages = task.execution.stageResults.map(stage => stage.stage);
  assert(stages.length >= (snapshots.at(-1)?.stages.length ?? 0), '阶段结果不可回退');
  snapshots.push({ status: task.status, stages });
  if (!['pending', 'running'].includes(task.status)) break;
  await new Promise(resolve => setTimeout(resolve, 50));
}
assert.equal(task.status, 'needs_review'); assert.equal(task.execution.fsm, 'fixed-v2');
assert.deepEqual(task.execution.stageResults.map(stage => stage.stage), ['字段抽取', '字段对齐', '交叉比对', '工具核验', '结论汇总']);
assert.equal(task.execution.verificationItems.length, 7);
const blank = await request('/review/' + task.taskId, { reviewer: '演示验收', itemId: 'invoice_amount_total', action: 'reject', comment: ' ' });
assert.equal(blank.status, 400);
const review = await request('/review/' + task.taskId, { reviewer: '演示验收', itemId: 'invoice_amount_total', action: 'reject', comment: '演示数据：发票金额不足，要求补充。' });
assert.equal(review.status, 201);
const saved = await request('/review/' + task.taskId);
assert(saved.body.records.some(record => record.reviewId === review.body.record.reviewId && record.itemId === 'invoice_amount_total'));
// 旧同步入口仍应在完成后返回，而非意外变为异步。
const sync = await request('/verification', app.body.application);
assert.equal(sync.status, 201); assert.equal(sync.body.status, 'needs_review');
const report = { dataLabel: '演示数据', createdAt: new Date().toISOString(), asyncTaskId: task.taskId, syncTaskId: sync.body.taskId, reviewId: review.body.record.reviewId, snapshots, result: 'passed' };
await mkdir(new URL('../data/step5-validation/', import.meta.url), { recursive: true });
await writeFile(new URL('../data/step5-validation/api-smoke.json', import.meta.url), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
