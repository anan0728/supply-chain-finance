import { readFile, readdir } from 'node:fs/promises';
import { type EvalCase, type EvalOutcome, type EvalTask, verificationStatusSchema } from './contracts.js';
import { readJson, storageDirectory } from './storage.js';

// Only the scenario's intended checks belong here. Expected statuses live in the answer key.
const topics = {
  发票: 'invoice_amount_total', 交货单: 'logistics_date', 债权确认: 'receivable_confirmation',
  合同金额: 'contract_amount', 合同主体: 'contract_party_relation',
  OCR字段抽取: 'contract_party_relation', 工具核验: 'invoice_amount_total', 融资到期日: 'finance_maturity_date'
} as const;
const scenarios: Record<string, { name: string; focus: Array<keyof typeof topics> }> = {
  main_case: { name: '发票金额不足、交货单发货早于签约、缺确权签章', focus: ['发票', '交货单', '债权确认'] },
  normal: { name: '正常多票', focus: ['发票'] },
  contract_amount_excess: { name: '融资金额超过合同金额', focus: ['合同金额'] },
  missing_invoice: { name: '缺少发票', focus: ['发票'] },
  pending_procurement: { name: '上一手企业与核心企业不同', focus: ['合同主体'] },
  ocr_field_missing: { name: 'OCR 无法读取合同主体', focus: ['OCR字段抽取', '合同主体'] },
  tool_failure: { name: '发票核验工具异常', focus: ['工具核验'] },
  tool_timeout: { name: '发票核验工具超时', focus: ['工具核验'] },
  party_mismatch: { name: '合同卖方主体不符', focus: ['合同主体'] },
  invoice_unrelated: { name: '发票与交易无关联', focus: ['发票'] },
  maturity_late: { name: '融资到期日晚于债权到期日', focus: ['融资到期日'] },
  maturity_no_basis: { name: '融资到期日缺少比较依据', focus: ['融资到期日'] },
  duplicate_invoice: { name: '重复票号', focus: ['发票'] }
};

export async function listEvaluations(): Promise<EvalTask[]> {
  const names = await readdir(storageDirectory('evals')).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === 'ENOENT') return []; throw cause;
  });
  const tasks = await Promise.all(names.filter(name => name.endsWith('.json')).map(name => readJson<EvalTask>('evals', name.slice(0, -5))));
  return tasks.filter((task): task is EvalTask => !!task).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

type ScenarioApplication = { applicationId: string; metadata: { scenario: string; description: string } };
type Answer = { applicationId: string; verificationItems: Array<{ itemId: string; status: string }> };
async function readFixture<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(new URL('../../data/cases/' + file, import.meta.url), 'utf8'));
}
export async function loadEvalCases(): Promise<EvalCase[]> {
  const [apps, answers, history] = await Promise.all([
    readFixture<{ samples: ScenarioApplication[] }>('applications.json'),
    readFixture<{ datasetId: string; samples: Answer[] }>('standard_answers.json'),
    listEvaluations()
  ]);
  const previous = new Map<string, EvalOutcome>();
  for (const task of history) {
    if (task.evaluation?.datasetVersion !== answers.datasetId) continue;
    for (const sample of task.sampleResults) {
      if (previous.has(sample.sampleId)) continue;
      if (sample.status === 'failed') previous.set(sample.sampleId, '执行失败');
      if (sample.status === 'completed') previous.set(sample.sampleId,
        sample.failedVerificationItems?.length || task.evaluation.failureSampleIds.includes(sample.sampleId) ? '存在差异' : '与答案一致');
    }
  }
  const byId = new Map(apps.samples.map(app => [app.applicationId, app]));
  return answers.samples.map(({ applicationId, verificationItems }) => {
    const meta = byId.get(applicationId)?.metadata;
    const scenario = meta && scenarios[meta.scenario];
    if (!scenario) throw Error('缺少评测场景定义：' + applicationId);
    return { applicationId, scenarioName: scenario.name, description: meta.description, lastResult: previous.get(applicationId) ?? '未评测',
      focus: scenario.focus.map(topic => {
        const itemId = topics[topic];
        const status = verificationStatusSchema.parse(verificationItems.find(item => item.itemId === itemId)?.status);
        return { topic, itemId, status };
      }) };
  });
}
