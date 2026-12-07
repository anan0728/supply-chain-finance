import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const root = resolve(import.meta.dirname, '..'), datasetId = 'scf-demo-v2.1';
const dataLabel = '演示数据：全部企业名称均为虚构设定，单据、OCR 与 MCP 返回均为人工合成，不表示真实企业或查询结果。';
const definitions = [
  ['main_case', '主案例：发票不足、交货单发货早于签约、缺确权签章'],
  ['normal', '正常：两张发票汇总'],
  ['contract_amount_excess', '融资金额超过合同金额'],
  ['missing_invoice', '未提供发票材料'],
  ['pending_procurement', '上一手企业与核心企业不同'],
  ['ocr_field_missing', 'OCR 主体字段无法读取'],
  ['tool_failure', '单张发票工具失败'],
  ['tool_timeout', '单张发票工具模拟超时'],
  ['party_mismatch', '合同卖方主体不符'],
  ['invoice_unrelated', '发票受票方与本交易无关联'],
  ['maturity_late', '融资到期日晚于债权到期依据'],
  ['maturity_no_basis', '融资到期日缺少比较依据'],
  ['duplicate_invoice', '重复发票不得重复计入']
];
const items = [
  ['contract_party_relation', 'trade_contract'], ['contract_amount', 'trade_contract'], ['invoice_amount_total', 'invoice'],
  ['logistics_date', 'logistics_document'],
  ['receivable_confirmation', 'receivable_confirmation'], ['finance_maturity_date', 'date'], ['enterprise_identity', 'enterprise']
];
const overall = statuses => ['缺失', '待补件', '待人工核验', '存疑'].find(status => statuses.includes(status)) ?? '吻合';
function make([scenario, description], index) {
  const id = 'APP-2024-' + String(index + 1).padStart(3, '0'), main = index === 0, normal = scenario === 'normal';
  const finance = main ? '华东金属材料有限公司' : '演示融资材料企业' + (index + 1);
  const core = main ? '浩德智链制造集团' : '演示核心制造企业' + (index + 1);
  const upstream = main ? '演示江南钢材采购企业' : normal ? core : '演示上一手采购企业' + (index + 1);
  const amount = main ? 1280000 : 600000, contractAmount = scenario === 'contract_amount_excess' ? 500000 : amount;
  const contractDate = '2024-02-15', due = '2024-06-30', maturity = scenario === 'maturity_late' ? '2024-07-01' : '2024-06-15';
  const goods = main ? '冷轧钢板 SPCC 1.2mm' : '演示工业物料';
  const missing = scenario === 'ocr_field_missing', noBasis = scenario === 'maturity_no_basis';
  const attachments = [], documents = [], expectedFields = [];
  function push(type, values) {
    const attachmentId = id + '-' + type + '-' + (attachments.filter(doc => doc.documentType === type).length + 1);
    const extractedText = '演示数据，' + values.map(([key, value, label, raw]) => label + '：' + (raw ?? value)).join('，') + '。';
    const extractedFields = values.filter(([, value]) => value !== null).map(([key, value, label, raw]) => {
      const quote = label + '：' + (raw ?? value), start = extractedText.indexOf(quote);
      return { key, value, quote, start, end: start + quote.length, page: 1, confidence: 0.96 };
    });
    attachments.push({ attachmentId, applicationId: id, documentType: type, fileName: '演示_' + type + '_' + attachments.length + '.txt',
      source: 'mock_ocr', extractedText, extractedFields, extractionStatus: missing && type === 'trade_contract' ? 'partial' : 'simulated', demoData: true });
    documents.push({ documentId: attachmentId, documentType: type, text: extractedText, fields: extractedFields, demoData: true });
    expectedFields.push(...values.map(([key, value]) => ({ attachmentId, key, value })));
  }
  push('trade_contract', [
    ['sellerName', missing ? null : scenario === 'party_mismatch' ? '演示其他卖方企业' : finance, '卖方', missing ? '未识别' : undefined],
    ['buyerName', missing ? null : core, '买方', missing ? '未识别' : undefined],
    ['contractNo', 'HT-' + id, '合同编号'], ['amount', contractAmount, '合同金额'], ['contractDate', contractDate, '签订日'],
    ...(!noBasis ? [['paymentDate', due, '付款日']] : [])
  ]);
  const parts = scenario === 'missing_invoice' ? [] : main ? [600000, 600000] : normal ? [300000, 300000] : [600000];
  const invoiceNos = parts.map((_, number) => 'INV-' + id + '-' + (number + 1));
  parts.forEach((part, number) => push('invoice', [
    ['invoiceNo', invoiceNos[number], '发票号码'], ['amount', part, '价税合计'], ['issuerName', finance, '开票方'],
    ['recipientName', scenario === 'invoice_unrelated' ? '演示无关联企业' : core, '受票方'], ['invoiceDate', contractDate, '开票日期']
  ]));
  if (scenario === 'duplicate_invoice') push('invoice', [
    ['invoiceNo', invoiceNos[0], '发票号码'], ['amount', amount, '价税合计'], ['issuerName', finance, '开票方'], ['recipientName', core, '受票方'], ['invoiceDate', contractDate, '开票日期']
  ]);
  push('logistics_document', [['shipDate', main ? '2024-01-01' : '2024-03-01', '发货日期'], ['recipientName', core, '收货方']]);
  push('receivable_confirmation', [['confirmingParty', core, '确认主体'], ['confirmationSeal', !main, '确权签章', main ? '未见' : '已加盖'],
    ...(!noBasis ? [['dueDate', due, '债权到期日']] : [])]);
  const statuses = items.map(() => '吻合');
  if (main) { statuses[2] = '存疑'; statuses[3] = '存疑'; statuses[4] = '缺失'; }
  const overrides = { contract_amount_excess: [1, '存疑'], missing_invoice: [2, '缺失'],
    ocr_field_missing: [0, '待人工核验'], tool_failure: [2, '待人工核验'], tool_timeout: [2, '待人工核验'],
    party_mismatch: [0, '存疑'], invoice_unrelated: [2, '待人工核验'], maturity_late: [5, '存疑'],
    maturity_no_basis: [5, '待人工核验'], duplicate_invoice: [2, '待人工核验'] };
  if (overrides[scenario]) statuses[overrides[scenario][0]] = overrides[scenario][1];
  const answer = { applicationId: id, answerId: 'ANSWER-' + id, dataLabel, demoData: true, financeMaturityDate: maturity,
    overall: overall(statuses), decision: statuses.some(status => !['吻合', '不适用'].includes(status)) ? 'manual_review' : 'pass',
    expectedFields, verificationItems: items.map(([itemId, documentType], position) => ({
      itemId, documentType, status: statuses[position], expectedBasis: description + '；按 V2 演示规则逐项比对。',
      evidenceRefs: attachments.filter(attachment => attachment.documentType === documentType).map(attachment => attachment.attachmentId)
    })) };
  const submittedAt = '2024-03-17T02:00:00.000Z';
  const financeTermDays = (Date.parse(maturity + 'T00:00:00Z') - Date.parse('2024-03-17T00:00:00Z')) / 86_400_000;
  const application = { applicationId: id, applicantName: finance, financingEnterpriseName: finance, upstreamEnterpriseName: upstream,
    coreEnterpriseName: core, financingAmount: amount, financeMaturityDate: maturity, creditTermDays: 90, currency: 'CNY',
    goodsDescription: goods, demoData: true, trade: { contractNo: 'HT-' + id, sellerName: finance, buyerName: core, goodsDescription: goods, invoiceNos },
    attachments, submittedAt, financeTermDays, applicationSource: 'mock',
    metadata: { datasetId, dataLabel, scenario, description, paymentTermDays: 90, contractDate } };
  const invoiceStatus = main ? 'inconsistent' : scenario === 'tool_failure' ? 'failed' : scenario === 'tool_timeout' ? 'timeout' : 'success';
  const responses = [{ tool: 'enterprise_registry', status: 'success', latencyMs: 120, data: { registeredName: finance, active: true }, error: null },
    { tool: 'logistics_trace', status: main ? 'inconsistent' : 'success', latencyMs: 130, data: { shipDate: main ? '2024-01-01' : '2024-03-01' }, error: null },
    ...invoiceNos.map((invoiceNo, number) => ({ tool: 'invoice_check', invoiceNo, status: invoiceStatus, latencyMs: invoiceStatus === 'timeout' ? 10000 : 150,
      data: ['failed', 'timeout'].includes(invoiceStatus) ? null : { invoiceNo, amount: parts[number] },
      error: ['failed', 'timeout'].includes(invoiceStatus) ? { code: invoiceStatus === 'failed' ? 'DEMO_TOOL_FAILED' : 'TOOL_TIMEOUT', message: '演示发票工具' + invoiceStatus } : null }))];
  return { application: { ...application, standardAnswer: answer }, answer,
    ocr: { applicationId: id, dataLabel, demoData: true, documents }, mcp: { applicationId: id, dataLabel, demoData: true, responses } };
}
const all = definitions.map(make);
for (const folder of ['cases', 'ocr', 'mcp']) await mkdir(resolve(root, 'data', folder), { recursive: true });
for (const [path, value] of [
  ['data/cases/applications.json', { schemaVersion: '2.0', samples: all.map(sample => sample.application) }],
  ['data/cases/standard_answers.json', { schemaVersion: '2.0', samples: all.map(sample => sample.answer) }],
  ['data/ocr/ocr_extractions.json', { records: all.map(sample => sample.ocr) }],
  ['data/mcp/simulated_responses.json', { records: all.map(sample => sample.mcp) }]
]) await writeFile(resolve(root, path), JSON.stringify({ datasetId, dataLabel, demoData: true, ...value }, null, 2) + '\n');
console.log('Generated ' + all.length + ' V2 synthetic scenarios; no external data used.');
