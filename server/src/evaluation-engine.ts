import crypto from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applicationSchema, evalTaskSchema, type EvalScope, type EvalTask, type FinancingApplication } from './contracts.js';
import { runVerification } from './verification-engine.js';
import { readJson, storageDirectory, writeJson } from './storage.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const evalDir = storageDirectory('evals');
const label = '演示判定，非真实模型指标：本地合成样本、Mock OCR、Mock MCP 和规则模拟判定，无网络、无 LLM Key。';
type Answer = { applicationId: string; financeMaturityDate: string; overall: string; decision: string;
  expectedFields: Array<{ attachmentId: string; key: string; value: unknown }>;
  verificationItems: Array<{ itemId: string; status: string }> };
export type EvalOptions = { promptVersion: string; rulesVersion: string; rerunOf?: string; sampleIds?: string[]; sampleScope?: EvalScope };
const now = () => new Date().toISOString();
async function json<Value>(path: string): Promise<Value> { return JSON.parse(await readFile(path, 'utf8')); }
function overall(statuses: string[]) { return ['缺失', '待补件', '待人工核验', '存疑'].find(status => statuses.includes(status)) ?? '吻合'; }
const concern = (status: string) => ['存疑', '缺失', '待补件', '待人工核验'].includes(status);
export async function runEvaluation(options: EvalOptions): Promise<EvalTask> {
  if (options.promptVersion !== 'prompt_v0.4' || options.rulesVersion !== 'rules_v0.3')
    throw Error('UNSUPPORTED_ENGINE_VERSION: 当前固定模拟判定器仅实现 prompt_v0.4 / rules_v0.3，不能将旧版本配置标为已执行。');
  const source = await json<{ datasetId: string; samples: Answer[] }>(join(root, 'data/cases/standard_answers.json'));
  const apps = await json<{ samples: FinancingApplication[] }>(join(root, 'data/cases/applications.json'));
  const sampleScope = options.sampleScope ?? (options.sampleIds === undefined ? 'all' : 'selected');
  if (sampleScope === 'selected' && !options.sampleIds?.length) throw Error('NO_SAMPLES_SELECTED');
  if (sampleScope === 'all' && options.sampleIds !== undefined) throw Error('CONFLICTING_SAMPLE_SCOPE');
  const requested = new Set(options.sampleIds);
  const selected = sampleScope === 'all' ? source.samples : source.samples.filter(answer => requested.has(answer.applicationId));
  if (sampleScope === 'selected' && selected.length !== requested.size) throw Error('UNKNOWN_SAMPLE_ID');
  if (!selected.length) throw Error('NO_SAMPLES_SELECTED');
  const hash = crypto.createHash('sha256');
  const paths = ['data/cases/applications.json', 'data/cases/standard_answers.json', 'data/ocr/ocr_extractions.json',
    'data/mcp/simulated_responses.json', 'configs/prompt_v0.4.yaml', 'configs/rules_v0.3.yaml', 'configs/version_metadata.json',
    'server/src/evaluation-engine.ts', 'server/src/contracts.ts',
    'server/src/verification-engine.ts', 'server/src/extraction-providers.ts', 'server/src/document-fields.ts', 'server/src/attachment-text.ts', 'server/src/mcp-tools.ts', 'server/src/rule-retriever.ts',
    ...(await readdir(join(root, 'data/rules'))).filter(name => name.endsWith('.json')).sort().map(name => 'data/rules/' + name)];
  for (const path of paths) hash.update(path).update(await readFile(join(root, path)));
  const fingerprint = hash.digest('hex'), sampleSetId = selected.map(answer => answer.applicationId).sort().join(',');
  const matching = (task: EvalTask) => task.status === 'completed' && task.summary?.failed === 0 &&
    task.evaluation?.failureSampleIds.length === 0 && task.evaluation.datasetFingerprint === fingerprint &&
    task.evaluation.sampleSetId === sampleSetId && task.evaluation.metricDefinitionVersion === 'v3';
  const priorNames = await readdir(evalDir).catch((cause: NodeJS.ErrnoException) => { if (cause.code === 'ENOENT') return []; throw cause; });
  const prior = (await Promise.all(priorNames.filter(name => name.endsWith('.json')).map(name => json<EvalTask>(join(evalDir, name)).catch(() => undefined))))
    .filter((task): task is EvalTask => !!task && matching(task)).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0];
  if (options.rerunOf) {
    const parent = await readJson<EvalTask>('evals', options.rerunOf);
    if (!parent || parent.evaluation?.datasetVersion !== source.datasetId ||
        selected.some(answer => !parent.sampleResults.some(sample => sample.sampleId === answer.applicationId))) throw Error('RERUN_PARENT_NOT_COMPATIBLE');
  }
  const id = crypto.randomUUID(), started = now();
  const task: EvalTask = { evalTaskId: id, name: '离线评测 ' + options.promptVersion + ' / ' + options.rulesVersion,
    datasetRef: 'data/cases/standard_answers.json', status: 'running', createdAt: started, updatedAt: started, sampleResults: [],
    evaluation: { dataLabel: label, executionMode: 'rule-simulator-no-llm', promptVersion: options.promptVersion, rulesVersion: options.rulesVersion,
      datasetVersion: source.datasetId, datasetFingerprint: fingerprint, sampleSetId, sampleScope,
      sampleIds: selected.map(answer => answer.applicationId), metricDefinitionVersion: 'v3', failureSampleIds: [],
      baselineDecision: prior ? 'compared' : 'not_comparable', ...(prior ? { baselineEvalTaskId: prior.evalTaskId } : {}),
      metricDefinitions: { fieldExtractionAccuracy: '正确抽取字段及正确保留缺失字段数 / 标准字段总数',
        itemAgreementRate: '状态与标准答案完全一致的核验项数 / 期望与实际核验项并集数',
        crossVerificationRecall: '被标为需处理的期望异常项数 / 期望异常项数；不适用不算异常',
        falsePositiveRate: '被错误标为需处理的期望正常项数 / 期望正常项数；不适用不算异常',
        noEvidenceConclusionRate: '非完整性或适用性检查中无 OCR 引用且无工具记录的结论数 / 核验项数',
        toolFailureRate: 'failed、timeout、not_found 工具次数 / 实际工具次数；业务 inconsistent 不算调用失败' } } };
  const persist = async () => { task.updatedAt = now(); await writeJson('evals', id, task); };
  await persist();
  let fields = 0, correctFields = 0, items = 0, correctItems = 0, positives = 0, recalled = 0, negatives = 0,
    falsePositive = 0, noEvidence = 0, toolCount = 0, toolFailed = 0;
  try {
    for (const answer of selected) {
      const begun = Date.now();
      try {
        const application = applicationSchema.parse(apps.samples.find(app => app.applicationId === answer.applicationId));
        const run = await runVerification(application);
        if (run.status === 'failed') throw Error(run.error?.message ?? 'VERIFICATION_FAILED');
        const actual = run.execution!.verificationItems, expectedBy = new Map(answer.verificationItems.map(item => [item.itemId, item.status]));
        const actualBy = new Map(actual.map(item => [item.itemId, item.status]));
        const itemIds = [...new Set([...expectedBy.keys(), ...actualBy.keys()])];
        const differences = itemIds.filter(itemId => expectedBy.get(itemId) !== actualBy.get(itemId));
        const fieldDifferences: string[] = [];
        if (!answer.expectedFields?.length) throw Error('STANDARD_FIELDS_MISSING');
        for (const wanted of answer.expectedFields) {
          const extracted = run.application.attachments?.find(attachment => attachment.attachmentId === wanted.attachmentId)?.extractedFields
            .filter(field => field.key === wanted.key);
          const value = extracted?.length === 1 ? extracted[0].value : null;
          fields++; if (JSON.stringify(value) === JSON.stringify(wanted.value)) correctFields++;
          else fieldDifferences.push(wanted.attachmentId + ':' + wanted.key);
        }
        for (const itemId of itemIds) {
          const wanted = expectedBy.get(itemId), received = actualBy.get(itemId);
          items++; if (wanted === received) correctItems++;
          if (wanted && concern(wanted)) { positives++; if (received && concern(received)) recalled++; }
          else if (wanted) { negatives++; if (received && concern(received)) falsePositive++; }
        }
        for (const item of actual) {
          const sources = run.execution!.evidenceItems.filter(evidence => item.evidenceIds.includes(evidence.evidenceId));
          const absenceCheck = (item.itemId === 'procurement_support' && ['待补件', '不适用'].includes(item.status)) ||
            (['invoice_amount_total', 'receivable_confirmation'].includes(item.itemId) && item.status === '缺失');
          if (!absenceCheck && !sources.some(evidence => evidence.sourceType === 'mcp' || ['ocr', 'manual'].includes(evidence.sourceType) && evidence.quote)) noEvidence++;
        }
        const calls = run.execution!.evidenceItems.filter(evidence => evidence.sourceType === 'mcp').map(evidence => evidence.value as { status: string; error?: { code: string } });
        const executed = calls.filter(call => call.error?.code !== 'TOOL_LIMIT_REACHED');
        toolCount += executed.length; toolFailed += executed.filter(call => ['failed', 'timeout', 'not_found'].includes(call.status)).length;
        const actualOverall = overall(actual.map(item => item.status)), summaryMismatch = actualOverall !== answer.overall ||
          run.result?.decision !== answer.decision || run.application.financeMaturityDate !== answer.financeMaturityDate;
        if (summaryMismatch) differences.push('overall_or_maturity');
        differences.push(...fieldDifferences.map(field => 'field:' + field));
        task.sampleResults.push({ sampleId: answer.applicationId, status: 'completed', expected: answer,
          actual: { overall: actualOverall, decision: run.result?.decision, financeMaturityDate: run.application.financeMaturityDate,
            items: actual.map(item => ({ itemId: item.itemId, status: item.status })), toolStates: calls.map(call => call.status), fieldDifferences },
          taskId: run.taskId, durationMs: Date.now() - begun, toolStates: calls.map(call => call.status),
          failedVerificationItems: differences, difference: differences.length ? '与标准答案不一致：' + differences.join('、') : '与标准答案一致' });
      } catch (cause) {
        fields += answer.expectedFields?.length ?? 0;
        items += answer.verificationItems.length;
        positives += answer.verificationItems.filter(item => concern(item.status)).length;
        negatives += answer.verificationItems.filter(item => !concern(item.status)).length;
        task.sampleResults.push({ sampleId: answer.applicationId, status: 'failed', error: cause instanceof Error ? cause.message : String(cause), durationMs: Date.now() - begun, failedVerificationItems: [] });
      }
      await persist();
    }
    const completed = task.sampleResults.filter(sample => sample.status === 'completed').length;
    const failures = task.sampleResults.filter(sample => sample.status === 'failed' || sample.failedVerificationItems?.length).map(sample => sample.sampleId);
    task.status = completed === selected.length ? 'completed' : 'failed';
    task.summary = { total: selected.length, completed, failed: selected.length - completed, metrics: {
      fieldExtractionAccuracy: fields ? correctFields / fields : 0, itemAgreementRate: items ? correctItems / items : 0,
      crossVerificationRecall: positives ? recalled / positives : 0, falsePositiveRate: negatives ? falsePositive / negatives : 0,
      noEvidenceConclusionRate: items ? noEvidence / items : 0, toolFailureRate: toolCount ? toolFailed / toolCount : 0 } };
    task.evaluation!.failureSampleIds = failures;
    if (!prior && !failures.length) task.evaluation!.baselineDecision = 'established';
    if (!failures.length || prior) task.baseline = { baselineId: prior?.evalTaskId ?? id, name: prior ? '兼容成功基线' : '首次成功基线',
      metrics: prior?.summary?.metrics ?? task.summary.metrics, createdAt: prior?.createdAt ?? started };
    if (options.rerunOf) task.evaluation!.rerun = { parentEvalTaskId: options.rerunOf, state: task.status === 'completed' ? 'completed' : 'failed',
      sampleStateUpdates: task.sampleResults.map(sample => ({ sampleId: sample.sampleId, state: sample.status === 'completed' && !sample.failedVerificationItems?.length ? 'passed' : 'unchanged' })) };
    const validated = evalTaskSchema.parse(task); await writeJson('evals', id, validated); return validated;
  } catch (cause) { task.status = 'failed'; task.error = { code: 'EVALUATION_FAILED', message: cause instanceof Error ? cause.message : String(cause) }; await persist(); return task; }
}
