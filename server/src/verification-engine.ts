import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { applicationSchema, type Attachment, type FinancingApplication, type VerificationTask, verificationTaskSchema, verificationItemResultSchema } from './contracts.js';
import { extractAttachment, MockOcrProvider, RuleBasedMockExtractionProvider, type OcrProvider, type StructuredExtractionProvider } from './extraction-providers.js';
import { query_business_registry, query_logistics, verify_invoice, type ToolCallRecord } from './mcp-tools.js';
import { retrieve_rules } from './rule-retriever.js';
import { readJson, writeJson } from './storage.js';

const LABEL = '演示数据 / Mock OCR / Mock MCP / 规则模拟判定';
const now = () => new Date().toISOString();
type Result = z.infer<typeof verificationItemResultSchema>;
type Status = Result['status'];
type Ref = { attachment: Attachment; field: Attachment['extractedFields'][number] };
export type VerificationDependencies = {
  onCreated?: (task: VerificationTask) => void;
  inputFingerprint?: string;
  ocr?: OcrProvider; extraction?: StructuredExtractionProvider;
  registry?: typeof query_business_registry; invoice?: typeof verify_invoice; logistics?: typeof query_logistics;
};
export async function loadApplications(): Promise<FinancingApplication[]> {
  const base = JSON.parse(await readFile(new URL('../../data/cases/applications.json', import.meta.url), 'utf8'));
  const local = await readJson<{ samples: FinancingApplication[] }>('cases', 'user_applications');
  const fixtures = new Set<string>(base.samples.map((app: FinancingApplication) => app.applicationId));
  return [...new Map<string, FinancingApplication>([...base.samples, ...(local?.samples ?? [])].map((app: FinancingApplication) => [app.applicationId,
    { ...app, applicationSource: app.applicationSource ?? (fixtures.has(app.applicationId) ? 'mock' : 'manual') }] as const)).values()];
}
function validDate(value: unknown): value is string { return z.string().date().safeParse(value).success; }
function cents(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && Number.isSafeInteger(Math.round(value * 100)) &&
    Math.abs(value * 100 - Math.round(value * 100)) < 0.0001 ? Math.round(value * 100) : undefined;
}
function usable(ref: Ref) {
  if (ref.attachment.extractionError?.code === 'FIELDS_UNRESOLVED' &&
      ref.attachment.extractionError.message.split('：').slice(1).join('：').split('、').includes(ref.field.key)) return false;
  return ref.attachment.extractionStatus !== 'failed' && !!ref.field.quote?.trim() &&
    (ref.attachment.extractedText ?? '').includes(ref.field.quote);
}
export async function runVerification(input: string | FinancingApplication, dependencies: VerificationDependencies = {}): Promise<VerificationTask> {
  const candidate = typeof input === 'string' ? (await loadApplications()).find(app => app.applicationId === input) : input;
  const application = applicationSchema.parse(candidate);
  const taskId = crypto.randomUUID(), createdAt = now();
  const task: VerificationTask = { taskId, applicationId: application.applicationId, application, status: 'running',
    origin: dependencies.inputFingerprint ? 'application' : 'offline', inputFingerprint: dependencies.inputFingerprint,
    stage: 'collecting_evidence', createdAt, updatedAt: createdAt, execution: { fsm: 'fixed-v2', dataLabel: LABEL,
      promptVersion: 'v0.4', rulesVersion: 'v0.3', toolCallCount: 0, stageResults: [], verificationItems: [], evidenceItems: [], evidenceChains: [] } };
  const execution = task.execution!;
  const persist = async () => { task.updatedAt = now(); await writeJson('runs', taskId, task); };
  const stage = async (name: string, body: () => Promise<unknown>) => {
    const startedAt = now();
    try { const output = await body(); execution.stageResults.push({ stage: name, startedAt, finishedAt: now(), status: 'completed', output }); }
    catch (cause) { execution.stageResults.push({ stage: name, startedAt, finishedAt: now(), status: 'warning', output: null,
      error: { code: 'STAGE_ERROR', message: cause instanceof Error ? cause.message : String(cause) } }); }
    await persist();
  };
  const evidence = (sourceType: 'ocr' | 'manual' | 'application' | 'mcp' | 'rule', sourceRef: string, claim: string, value: unknown, quote?: string, page?: number) => {
    const evidenceId = crypto.randomUUID();
    execution.evidenceItems.push({ evidenceId, taskId, sourceType, sourceRef, claim, value, quote, page, status: 'available', collectedAt: now() });
    return evidenceId;
  };
  await persist();
  dependencies.onCreated?.(task);
  try {
    let attachments = application.attachments ?? [];
    await stage('字段抽取', async () => {
      if (!application.attachments) {
        const legacy = JSON.parse(await readFile(new URL('../../data/ocr/ocr_extractions.json', import.meta.url), 'utf8'));
        const mapping: Record<string, Attachment['documentType']> = { contract: 'trade_contract', invoice: 'invoice', logistics: 'logistics_document', receivable: 'receivable_confirmation' };
        attachments = (legacy.records.find((row: { applicationId: string }) => row.applicationId === application.applicationId)?.documents ?? [])
          .map((doc: { documentId: string; documentType: string; text: string; fields: Attachment['extractedFields'] }) => ({
            attachmentId: doc.documentId, applicationId: application.applicationId, documentType: mapping[doc.documentType] ?? doc.documentType,
            fileName: doc.documentId, source: 'manual', extractedText: doc.text, extractedFields: doc.fields, extractionStatus: 'pending', demoData: true
          }));
      }
      attachments = await Promise.all(attachments.map(attachment => extractAttachment(attachment,
        dependencies.ocr ?? new MockOcrProvider(), dependencies.extraction ?? new RuleBasedMockExtractionProvider())));
      application.attachments = attachments;
      if (attachments.some(attachment => attachment.source === 'tencent_ocr')) {
        execution.dataLabel = '演示环境 / 腾讯云 OCR / Mock MCP / 规则模拟判定';
      }
      return { attachments };
    });
    const names = { finance: application.financingEnterpriseName ?? application.applicantName,
      upstream: application.upstreamEnterpriseName, core: application.coreEnterpriseName ?? application.trade.buyerName };
    const refs = (type: Attachment['documentType'], key?: string): Ref[] => attachments.filter(attachment => attachment.documentType === type)
      .flatMap(attachment => attachment.extractedFields.filter(field => !key || field.key === key).map(field => ({ attachment, field })));
    const unique = (type: Attachment['documentType'], key: string) => {
      const found = refs(type, key).filter(usable);
      return found.length && new Set(found.map(ref => JSON.stringify(ref.field.value))).size === 1 ? found[0].field.value : undefined;
    };
    const inventory = (type: Attachment['documentType']) => attachments.filter(attachment => attachment.documentType === type);
    await stage('字段对齐', async () => ({ ...names, financeMaturityDate: application.financeMaturityDate ?? null,
      financingAmount: application.financingAmount, attachmentCounts: Object.fromEntries(['trade_contract', 'invoice', 'logistics_document', 'receivable_confirmation'].map(type => [type, attachments.filter(attachment => attachment.documentType === type).length])) }));
    task.stage = 'cross_checking';
    const rules: Record<string, Result['rule']> = {};
    const ruleNames = { contract_party_relation: '贸易合同主体关系', contract_amount: '贸易合同金额', invoice_amount_total: '发票金额汇总',
      logistics_date: '交货单日期合理性', receivable_confirmation: '债权确认材料', finance_maturity_date: '融资到期日合理性', enterprise_identity: '企业主体辅助核验' };
    await stage('交叉比对', async () => {
      for (const [itemId, name] of Object.entries(ruleNames)) {
        const retrieved = await retrieve_rules({ query: name, verificationItem: itemId, limit: 5 }).catch(() => undefined);
        const itemVersion = itemId === 'contract_amount' ? 'v0.4' : 'v0.3';
        const exact = retrieved?.results.find(rule => rule.verificationItem === itemId && rule.version === itemVersion);
        rules[itemId] = exact ? { ruleId: exact.ruleId, source: exact.source, effectiveDate: exact.effectiveDate, version: exact.version } :
          { ruleId: 'FSM-V2-' + itemId, source: 'server/src/verification-engine.ts：' + name + '（项目内规则）',
            effectiveDate: itemVersion === 'v0.4' ? '2026-11-24' : '2026-11-20', version: itemVersion };
      }
      return { rules };
    });
    const tools: Record<string, ToolCallRecord> = {}, toolEvidence: Record<string, string> = {};
    const toolFailure = (tool: ToolCallRecord['tool'], input: Record<string, unknown>, code: string, message: string): ToolCallRecord =>
      ({ tool, input, status: 'failed', response: null, durationMs: 0, dataLabel: LABEL, manualReviewRequired: true, error: { code, message }, failureReason: message });
    const invoke = async (key: string, tool: ToolCallRecord['tool'], input: Record<string, unknown>, call: () => Promise<ToolCallRecord>) => {
      if (execution.toolCallCount >= 10) tools[key] = toolFailure(tool, input, 'TOOL_LIMIT_REACHED', '单笔最多 10 次调用，当前工具未执行。');
      else {
        execution.toolCallCount++;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          tools[key] = await Promise.race([call(), new Promise<ToolCallRecord>(resolve => {
            timer = setTimeout(() => resolve({ ...toolFailure(tool, input, 'TOOL_TIMEOUT', '工具在 5000ms 内未完成。'), status: 'timeout', durationMs: 5000 }), 5000);
          })]);
        } catch (cause) { tools[key] = toolFailure(tool, input, 'TOOL_EXCEPTION', cause instanceof Error ? cause.message : String(cause)); }
        finally { if (timer) clearTimeout(timer); }
      }
      toolEvidence[key] = evidence('mcp', 'MCP:' + key, '工具返回或异常', tools[key]);
      await persist();
    };
    await stage('工具核验', async () => {
      await invoke('enterprise', 'query_business_registry', { applicationId: application.applicationId, enterpriseName: names.finance },
        () => (dependencies.registry ?? query_business_registry)({ applicationId: application.applicationId, enterpriseName: names.finance }));
      if (!inventory('logistics_document').some(file => file.source === 'tencent_ocr')) {
        await invoke('logistics', 'query_logistics', { applicationId: application.applicationId },
          () => (dependencies.logistics ?? query_logistics)({ applicationId: application.applicationId }));
      }
      const numbers = new Set(refs('invoice', 'invoiceNo').filter(ref => ref.attachment.source !== 'tencent_ocr' && usable(ref))
        .map(ref => ref.field.value).filter((value): value is string => typeof value === 'string' && !!value.trim()));
      for (const invoiceNo of numbers) await invoke('invoice:' + invoiceNo, 'verify_invoice', { applicationId: application.applicationId, invoiceNo },
        () => (dependencies.invoice ?? verify_invoice)({ applicationId: application.applicationId, invoiceNo }));
      return { tools, calls: execution.toolCallCount };
    });
    const add = (itemId: keyof typeof ruleNames, documentType: string, status: Status, applicationValue: unknown, documentValue: unknown,
      comparisonFields: string[], rationale: string, references: Ref[], toolKeys: string[] = []) => {
      const unread = attachments.filter(file => file.documentType === documentType && file.originalFile && file.extractionStatus === 'failed');
      if (unread.length && status === '吻合') {
        status = '待人工核验';
        rationale += ' 以下原件缺少可读正文，需人工核对：' + unread.map(file => file.fileName).join('、') + '。';
      }
      const quotes = references.filter(usable), evidenceIds: string[] = quotes.map(ref => {
        const corrected = ref.attachment.textRevision?.source === 'manual_correction';
        const claim = ref.field.extractionMethod === 'deepseek' ? 'DeepSeek 字段提取 · ' + ref.field.quote : ref.field.quote!;
        return evidence(corrected ? 'manual' : 'ocr', ref.attachment.attachmentId + ':' + ref.field.key,
          claim, ref.field.value, ref.field.quote, corrected ? undefined : ref.field.page);
      });
      evidenceIds.push(evidence('application', application.applicationId, '申请值及本次附件清单', { applicationValue, attachments: attachments.map(attachment => ({ attachmentId: attachment.attachmentId, documentType: attachment.documentType, extractionStatus: attachment.extractionStatus, extractionError: attachment.extractionError })) }));
      evidenceIds.push(evidence('rule', rules[itemId]!.ruleId, rules[itemId]!.source, rules[itemId]));
      const records = toolKeys.filter(key => !!tools[key]).map(key => tools[key]);
      evidenceIds.push(...toolKeys.map(key => toolEvidence[key]).filter((value): value is string => !!value));
      const absenceEstablished = status === '缺失' || status === '待补件' || status === '不适用';
      if (!quotes.length && !records.length && !absenceEstablished) { status = '待人工核验'; rationale += ' 缺少有效 OCR 引用片段且无工具返回，已降级为待人工核验。'; }
      if (records.some(record => record.manualReviewRequired || record.status !== 'success') && status === '吻合') {
        status = '待人工核验'; rationale += ' 关联工具不可用或返回异常，需人工确认。';
      }
      const item: Result = { itemId, name: ruleNames[itemId], documentType, status, applicationValue, documentValue, comparisonFields,
        rationale, evidenceIds, rule: rules[itemId], promptVersion: execution.promptVersion, rulesVersion: execution.rulesVersion,
        dataLabel: execution.dataLabel, demoData: true, ocrQuotes: quotes.map(ref => ({ attachmentId: ref.attachment.attachmentId, field: ref.field })),
        requiresManualReview: status !== '吻合' && status !== '不适用',
        ...(records.length ? { toolRecord: records.length === 1 ? records[0] : records, toolError: records.filter(record => record.error).map(record => record.error) } : {}) };
      execution.verificationItems.push(item);
      execution.evidenceChains.push({ chainId: crypto.randomUUID(), taskId, evidenceIds, conclusion: item.name + '：' + status + '；' + rationale, createdAt: now() });
    };
    await stage('结论汇总', async () => {
      const seller = unique('trade_contract', 'sellerName'), buyer = unique('trade_contract', 'buyerName');
      const partyOk = seller === names.finance && (buyer === names.core || !!names.upstream && buyer === names.upstream);
      add('contract_party_relation', 'trade_contract', !seller || !buyer ? '待人工核验' : partyOk ? '吻合' : '存疑',
        names, { seller, buyer }, ['financingEnterpriseName', 'upstreamEnterpriseName', 'coreEnterpriseName', 'sellerName', 'buyerName'],
        partyOk ? '合同卖方对应融资企业，买方对应核心企业或上一手企业。' : '主体不一致、字段缺失或存在多个冲突主体，需人工核验。', refs('trade_contract'));
      const contractAmount = unique('trade_contract', 'amount'), financeCents = cents(application.financingAmount), contractCents = cents(contractAmount);
      const amountStatus: Status = !financeCents || !contractCents ? '待人工核验' : financeCents > contractCents ? '存疑' : '吻合';
      add('contract_amount', 'trade_contract', amountStatus, application.financingAmount, contractAmount ?? null, ['financingAmount', 'contract.amount'],
        amountStatus === '吻合' ? '融资金额不超过合同金额。' : amountStatus === '存疑' ? '融资金额超过合同金额，需人工确认。' : '融资金额或合同金额无法确定，需人工核验。', refs('trade_contract', 'amount'));
      const seen = new Set<string>();
      const invoices = inventory('invoice').map(attachment => {
        const get = (key: string) => {
          const found = attachment.extractedFields.filter(field => field.key === key).map(field => ({ field, attachment })).filter(usable);
          return found.length === 1 ? found[0].field.value : undefined;
        };
        const invoiceNo = get('invoiceNo'), amount = get('amount'), issuer = get('issuerName'), recipient = get('recipientName'), invoiceDate = get('invoiceDate');
        const duplicate = typeof invoiceNo === 'string' && seen.has(invoiceNo);
        if (typeof invoiceNo === 'string') seen.add(invoiceNo);
        const associated = issuer === names.finance && (recipient === names.core || !!names.upstream && recipient === names.upstream);
        const valid = attachment.extractionStatus !== 'failed' && typeof invoiceNo === 'string' && !duplicate && associated && !!cents(amount) && validDate(invoiceDate);
        return { attachmentId: attachment.attachmentId, invoiceNo, amount, issuer, recipient, invoiceDate, valid, duplicate,
          reason: valid ? '可读取且可关联' : duplicate ? '发票号码重复，不重复计入' : '缺少可读字段、日期或主体关联不明确' };
      });
      const totalCents = invoices.filter(invoice => invoice.valid).reduce((sum, invoice) => sum + cents(invoice.amount)!, 0);
      const invoiceStatus: Status = !invoices.length ? '缺失' : invoices.some(invoice => !invoice.valid) ? '待人工核验' :
        !financeCents || !Number.isSafeInteger(totalCents) ? '待人工核验' : totalCents < financeCents ? '存疑' : '吻合';
      add('invoice_amount_total', 'invoice', invoiceStatus, application.financingAmount, { total: totalCents / 100, invoices },
        ['financingAmount', 'invoiceNo', 'amount', 'issuerName', 'recipientName', 'invoiceDate'],
        !invoices.length ? '未提供发票材料，需补齐。' : invoiceStatus === '吻合' ? '已去重的可关联发票有效金额合计覆盖融资金额。' :
          '有效发票金额不足、关联不明确或关键字段不可读；不得自动通过。', refs('invoice'), Object.keys(tools).filter(key => key.startsWith('invoice:')));
      const contractDate = unique('trade_contract', 'contractDate'), shipDate = unique('logistics_document', 'shipDate');
      add('logistics_date', 'logistics_document', !validDate(contractDate) || !validDate(shipDate) ? '待人工核验' : shipDate < contractDate ? '存疑' : '吻合',
        contractDate ?? null, shipDate ?? null, ['contractDate', 'shipDate'], '对比合同签订日与交货单发货日期；发货早于签约为存疑，日期缺失或冲突需人工确认。',
        [...refs('trade_contract', 'contractDate'), ...refs('logistics_document', 'shipDate')], ['logistics']);
      const seal = unique('receivable_confirmation', 'confirmationSeal'), confirmingParty = unique('receivable_confirmation', 'confirmingParty');
      add('receivable_confirmation', 'receivable_confirmation', !inventory('receivable_confirmation').length || seal === false ? '缺失' :
        seal !== true || !confirmingParty ? '待人工核验' : confirmingParty === names.core || confirmingParty === names.upstream ? '吻合' : '存疑',
        { seal: true, confirmingParties: [names.core, names.upstream] }, { seal, confirmingParty }, ['confirmationSeal', 'confirmingParty'],
        '必要材料、确权签章及确认主体均须可读且符合主体关系；缺签章或材料为缺失，模糊或冲突要求人工核验。', refs('receivable_confirmation'));
      const dates = [...refs('trade_contract', 'paymentDate'), ...refs('receivable_confirmation', 'dueDate')].filter(usable)
        .filter(ref => validDate(ref.field.value)).map(ref => ({ source: ref.attachment.attachmentId, date: ref.field.value as string }));
      for (const attachment of inventory('invoice')) {
        if (!invoices.some(invoice => invoice.attachmentId === attachment.attachmentId && invoice.valid)) continue;
        const invoiceDate = attachment.extractedFields.find(field => field.key === 'invoiceDate'), term = attachment.extractedFields.find(field => field.key === 'creditTermDays');
        if (invoiceDate && term && usable({ attachment, field: invoiceDate }) && usable({ attachment, field: term }) &&
          validDate(invoiceDate.value) && typeof term.value === 'number' && Number.isInteger(term.value) && term.value > 0 && term.value <= 36500) {
          const derived = new Date(invoiceDate.value + 'T00:00:00Z'); derived.setUTCDate(derived.getUTCDate() + term.value);
          dates.push({ source: attachment.attachmentId + ':invoiceDate+creditTermDays', date: derived.toISOString().slice(0, 10) });
        }
      }
      const maturity = application.financeMaturityDate, conflictingDates = new Set(dates.map(date => date.date)).size > 1;
      add('finance_maturity_date', 'date', !validDate(maturity) || !dates.length ? '待人工核验' : dates.some(date => maturity > date.date) ? '存疑' :
        conflictingDates ? '待人工核验' : '吻合', maturity ?? null, dates, ['financeMaturityDate', 'paymentDate', 'dueDate', 'invoiceDate', 'creditTermDays'],
        !dates.length ? '缺少合同付款日、发票开票日期与账期、债权到期日等可比较依据，保留已有证据并请人工确认。' :
          conflictingDates ? '各来源到期依据不一致，逐项展示比较日期，需人工确认。' : '与可用付款日、发票账期推算日及债权到期日逐项比对；融资到期日晚于任一依据即存疑。',
        [...refs('trade_contract', 'paymentDate'), ...refs('receivable_confirmation', 'dueDate'), ...refs('invoice', 'invoiceDate'), ...refs('invoice', 'creditTermDays')]);
      const enterprise = tools.enterprise?.response as { registeredName?: string } | null;
      add('enterprise_identity', 'enterprise', enterprise?.registeredName === names.finance ? '吻合' : '待人工核验', names.finance,
        enterprise ?? null, ['financingEnterpriseName', 'registeredName'], '保留 V1 企业主体辅助核验；Mock MCP 不替代合同主体证据。', [], ['enterprise']);
      const needsReview = execution.verificationItems.some(item => item.requiresManualReview) || execution.stageResults.some(stage => stage.status !== 'completed');
      task.status = needsReview ? 'needs_review' : 'completed'; task.stage = needsReview ? 'awaiting_review' : 'completed';
      task.result = { decision: needsReview ? 'manual_review' : 'pass', summary: needsReview ? '核验已完成，存在需要人工处理的项目。' : '规则核验完成，可比项目吻合。' };
      return { decision: task.result.decision, itemStatuses: execution.verificationItems.map(item => ({ itemId: item.itemId, status: item.status })) };
    });
    if (execution.verificationItems.length !== Object.keys(ruleNames).length) throw Error('核验项生成不完整。');
    const valid = verificationTaskSchema.parse(task); await writeJson('runs', taskId, valid); return valid;
  } catch (cause) {
    task.status = 'failed'; task.stage = 'failed'; task.error = { code: 'VERIFICATION_FAILED', message: cause instanceof Error ? cause.message : String(cause) };
    task.result = { decision: 'unavailable', summary: '核验失败，已保留中间证据和错误。' }; await persist(); return task;
  }
}
