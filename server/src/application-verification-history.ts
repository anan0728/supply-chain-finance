import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { applicationSchema, verificationTaskSchema, type EvalTask, type FinancingApplication, type ReviewRecord, type VerificationTask } from './contracts.js';
import { needsReview, reviewWorkflow } from './review-workflow.js';
import { readJson, storageDirectory } from './storage.js';

// Extraction updates the task's attachment fields. Record the inputs before extraction.
export function inputFingerprint(application: FinancingApplication, legacy = false, ocrMode: 'mock' | 'tencent' = 'mock', llmMode: 'deepseek' | 'disabled' = 'disabled'): string {
  const { applicationId, applicantName, financingEnterpriseName, upstreamEnterpriseName, coreEnterpriseName,
    financingAmount, currency, financeMaturityDate, creditTermDays, goodsDescription, submittedAt, trade } = application;
  const attachments = (application.attachments ?? []).map(attachment => [
    attachment.attachmentId, attachment.documentType, attachment.fileName, attachment.source, attachment.extractedText,
    ...(legacy ? [] : [attachment.extractedFields, attachment.extractionStatus, attachment.extractionError]),
    ...(attachment.originalFile ? [attachment.originalFile.sha256] : []),
    ...(attachment.textRevision && attachment.textRevision.version > 1 ? [attachment.textRevision.version] : []),
    ...(ocrMode === 'tencent' && attachment.originalFile && !attachment.extractedText.trim() && attachment.source !== 'mock_ocr' &&
      attachment.textRevision?.source !== 'manual_correction' ? ['tencent_ocr_v2'] : [])
  ]);
  const fields = [applicationId, financingEnterpriseName ?? applicantName, upstreamEnterpriseName, coreEnterpriseName ?? trade.buyerName,
    financingAmount, currency, financeMaturityDate, creditTermDays, goodsDescription ?? trade.goodsDescription,
    trade.contractNo, trade.buyerName, trade.sellerName, trade.goodsDescription, trade.invoiceNos,
    legacy ? null : submittedAt, attachments, ...(legacy ? [] : ['contract-amount-rule-v2']),
    ...(llmMode === 'deepseek' && application.attachments?.some(file => file.source !== 'mock_ocr') ? ['deepseek-flash'] : [])];
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

async function runIds(folder: 'runs' | 'evals') {
  const names = await readdir(storageDirectory(folder)).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === 'ENOENT') return [];
    throw cause;
  });
  return names.filter(name => /^[a-zA-Z0-9_-]+\.json$/.test(name)).map(name => name.slice(0, -5));
}

async function readHistory<T>(folder: 'runs' | 'evals', id: string) {
  try { return await readJson<T>(folder, id); }
  catch (cause) {
    if (cause instanceof SyntaxError) return undefined;
    throw cause;
  }
}

export async function latestApplicationVerifications(applications: FinancingApplication[], ocrMode: 'mock' | 'tencent' = 'mock', llmMode: 'deepseek' | 'disabled' = 'disabled') {
  const appIds = new Set(applications.map(application => application.applicationId));
  const [evaluations, runs] = await Promise.all([runIds('evals'), runIds('runs')]);
  const historicalEvalRuns = new Set<string>();
  for (const id of evaluations) {
    const evaluation = await readHistory<EvalTask>('evals', id);
    for (const sample of evaluation?.sampleResults ?? []) if (sample.taskId) historicalEvalRuns.add(sample.taskId);
  }
  const latest = new Map<string, VerificationTask>();
  for (let offset = 0; offset < runs.length; offset += 24) {
    const batch = await Promise.all(runs.slice(offset, offset + 24).filter(id => !historicalEvalRuns.has(id))
      .map(id => readHistory<VerificationTask>('runs', id)));
    for (const saved of batch) {
      if (!saved || saved.origin === 'offline' || !appIds.has(saved.applicationId)) continue;
      const previous = latest.get(saved.applicationId);
      if (previous && Date.parse(previous.createdAt) >= Date.parse(saved.createdAt)) continue;
      const parsed = verificationTaskSchema.safeParse(saved);
      if (parsed.success) latest.set(saved.applicationId, parsed.data);
    }
  }
  const summaries = await Promise.all(applications.filter(application => latest.has(application.applicationId)).map(async application => {
    const task = latest.get(application.applicationId)!;
    const parsed = applicationSchema.safeParse(application);
    const stale = task.inputFingerprint
      ? !parsed.success || task.inputFingerprint !== inputFingerprint(parsed.data, false, ocrMode, llmMode)
      : inputFingerprint(task.application, true) !== inputFingerprint(application, true, ocrMode);
    const reviews = await readJson<{ records: ReviewRecord[] }>('reviews', task.taskId);
    const workflowStatus = stale ? '待人工核验' : reviewWorkflow(task, reviews?.records ?? []).status;
    return [application.applicationId, {
      taskId: task.taskId, status: task.status, result: task.result, createdAt: task.createdAt, stale,
      workflowStatus,
      needsManualReview: task.execution?.verificationItems.some(needsReview) ?? false,
      canRetryOcr: !stale && workflowStatus === '待人工核验' &&
        task.application.attachments?.some(file => file.source === 'tencent_ocr' && file.extractionStatus === 'failed' || file.llmExtraction?.status === 'failed')
    }] as const;
  }));
  return Object.fromEntries(summaries);
}
