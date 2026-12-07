import { z } from 'zod';

export const isoDateTime = z.string().datetime({ offset: true });
export const verificationStatusSchema = z.enum(['吻合', '存疑', '缺失', '待补件', '待人工核验', '不适用']);
export const attachmentTypeSchema = z.enum(['trade_contract', 'invoice', 'logistics_document', 'receivable_confirmation', 'procurement_supporting_document']);
export const extractedFieldSchema = z.object({ key: z.string(), value: z.unknown(), confidence: z.number().min(0).max(1).optional(), quote: z.string().optional(), page: z.number().int().positive().optional(), start: z.number().int().nonnegative().optional(), end: z.number().int().nonnegative().optional(), extractionMethod: z.enum(['deepseek']).optional() });
export const attachmentSchema = z.object({ attachmentId: z.string().min(1), applicationId: z.string().min(1), documentType: attachmentTypeSchema, fileName: z.string().min(1), source: z.enum(['mock_ocr', 'future_ocr_api', 'manual', 'tencent_ocr']), extractedText: z.string().default(''), extractedFields: z.array(extractedFieldSchema).default([]), extractionStatus: z.enum(['pending', 'success', 'partial', 'failed', 'simulated']).default('pending'), extractionError: z.object({ code: z.string(), message: z.string() }).optional(), demoData: z.boolean().default(true),
  originalFile: z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/), sizeBytes: z.number().int().positive() }).optional(),
  ocrText: z.string().optional(), ocrRequestIds: z.array(z.string()).optional(), llmExtraction: z.object({
    model: z.string(), status: z.enum(['success', 'partial', 'failed']), requestedFields: z.array(z.string()),
    message: z.string().optional()
  }).optional(),
  textRevision: z.object({ version: z.number().int().positive(), source: z.enum(['mock_ocr', 'future_ocr_api', 'manual', 'tencent_ocr', 'manual_correction']),
    updatedAt: isoDateTime.optional(), updatedBy: z.string().optional() }).optional() });
export type Attachment = z.infer<typeof attachmentSchema>;

const storedApplicationSchema = z.object({ applicationId: z.string().min(1), applicantName: z.string().min(1), financingAmount: z.number().positive(), currency: z.string().length(3).default('CNY'), trade: z.object({ contractNo: z.string().min(1).optional(), buyerName: z.string().min(1), sellerName: z.string().min(1), goodsDescription: z.string().min(1), invoiceNos: z.array(z.string().min(1)) }), submittedAt: isoDateTime.optional(), metadata: z.record(z.unknown()).optional(), financingEnterpriseName: z.string().min(1).optional(), upstreamEnterpriseName: z.string().min(1).optional(), coreEnterpriseName: z.string().min(1).optional(), financeMaturityDate: z.string().date().optional(), creditTermDays: z.number().int().positive().optional(), goodsDescription: z.string().min(1).optional(), demoData: z.boolean().optional(), attachments: z.array(attachmentSchema).optional() });
const requiredName = z.string().trim().min(1);
const financingFields = {
  financeTermDays: z.number().int().positive().optional(),
  applicationSource: z.enum(['mock', 'manual']).optional()
};
const applicationRecordSchema = storedApplicationSchema.extend(financingFields);
const businessFields = z.object({
  financingEnterpriseName: requiredName, upstreamEnterpriseName: requiredName, coreEnterpriseName: requiredName,
  financeMaturityDate: z.string().date(), creditTermDays: z.number().int().positive().optional(), goodsDescription: requiredName,
  demoData: z.literal(true).default(true), attachments: z.array(attachmentSchema).default([])
});
export const v2ApplicationSchema = applicationRecordSchema.merge(businessFields).extend({
  applicantName: requiredName.optional(), trade: storedApplicationSchema.shape.trade.optional()
}).superRefine((application, ctx) => {
  const ids = new Set<string>();
  application.attachments.forEach((attachment, index) => {
    if (attachment.applicationId !== application.applicationId || ids.has(attachment.attachmentId) || !attachment.demoData)
      ctx.addIssue({ code: 'custom', path: ['attachments', index], message: '附件须属于本申请、标识唯一且为演示数据。' });
    ids.add(attachment.attachmentId);
  });
}).transform(application => ({ ...application, applicantName: application.financingEnterpriseName,
  trade: application.trade ?? { buyerName: application.coreEnterpriseName, sellerName: application.financingEnterpriseName,
    goodsDescription: application.goodsDescription, invoiceNos: [] }
}));
const legacyInput = applicationRecordSchema.extend({ trade: storedApplicationSchema.shape.trade.extend({
  contractNo: z.string().min(1), invoiceNos: z.array(z.string().min(1)).min(1)
}) });
export const applicationSchema = z.unknown().transform((input, ctx) => {
  const usesV2 = input !== null && typeof input === 'object' && Object.keys(businessFields.shape).filter(key => key !== 'attachments' && key !== 'demoData').some(key => key in input);
  const result = (usesV2 ? v2ApplicationSchema : legacyInput).safeParse(input);
  if (result.success) return result.data;
  result.error.issues.forEach(issue => ctx.addIssue(issue));
  return z.NEVER;
});
export type FinancingApplication = z.infer<typeof applicationRecordSchema>;

export const fsmStageSchema = z.enum(['created', 'queued', 'collecting_evidence', 'cross_checking', 'awaiting_review', 'completed', 'failed', 'cancelled']);
export const taskStatusSchema = z.enum(['pending', 'running', 'needs_review', 'completed', 'failed', 'cancelled']);
export const evidenceItemSchema = z.object({ evidenceId: z.string().min(1), taskId: z.string().uuid(), sourceType: z.enum(['application', 'ocr', 'mcp', 'rule', 'manual']), sourceRef: z.string().min(1), claim: z.string().min(1), value: z.unknown(), collectedAt: isoDateTime, reliability: z.number().min(0).max(1).optional(), status: z.enum(['available', 'missing', 'conflicting', 'unavailable']), quote: z.string().optional(), page: z.number().int().positive().optional() });
export const evidenceChainSchema = z.object({ chainId: z.string().min(1), taskId: z.string().uuid(), evidenceIds: z.array(z.string()).min(1), conclusion: z.string(), confidence: z.number().min(0).max(1).optional(), createdAt: isoDateTime });
export const verificationItemResultSchema = z.object({ itemId: z.string(), name: z.string().optional(), documentType: z.string(), status: verificationStatusSchema, applicationValue: z.unknown(), documentValue: z.unknown(), comparisonFields: z.array(z.string()).default([]), rationale: z.string(), evidenceIds: z.array(z.string()), toolRecord: z.unknown().optional(), toolError: z.unknown().optional(), rule: z.object({ ruleId: z.string(), source: z.string(), effectiveDate: z.string(), version: z.string() }).optional(), promptVersion: z.string(), rulesVersion: z.string(), dataLabel: z.string(), demoData: z.boolean().optional(), ocrQuotes: z.array(z.object({ attachmentId: z.string(), field: extractedFieldSchema })).optional(), requiresManualReview: z.boolean() });
export const verificationExecutionSchema = z.object({ fsm: z.enum(['fixed-v1', 'fixed-v2']), dataLabel: z.string(), promptVersion: z.string(), rulesVersion: z.string(), toolCallCount: z.number().int().nonnegative(), stageResults: z.array(z.object({ stage: z.string(), status: z.enum(['completed', 'warning', 'failed']), startedAt: isoDateTime, finishedAt: isoDateTime, output: z.unknown(), error: z.object({ code: z.string(), message: z.string() }).optional() })), verificationItems: z.array(verificationItemResultSchema), evidenceItems: z.array(evidenceItemSchema), evidenceChains: z.array(evidenceChainSchema) });
export const verificationTaskSchema = z.object({ taskId: z.string().uuid(), applicationId: z.string(), status: taskStatusSchema, stage: fsmStageSchema, createdAt: isoDateTime, updatedAt: isoDateTime, application: applicationRecordSchema,
  origin: z.enum(['application', 'offline']).optional(), inputFingerprint: z.string().optional(), result: z.object({ decision: z.enum(['pass', 'fail', 'manual_review', 'unavailable']).optional(), summary: z.string().optional() }).optional(), execution: verificationExecutionSchema.optional(), error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }).optional() });
export type VerificationTask = z.infer<typeof verificationTaskSchema>; export type EvidenceItem = z.infer<typeof evidenceItemSchema>; export type EvidenceChain = z.infer<typeof evidenceChainSchema>;
export const reviewRecordSchema = z.object({ reviewId: z.string().uuid(), taskId: z.string().uuid(), reviewer: z.string().min(1), itemId: z.string().min(1).optional(), action: z.enum(['approve', 'reject', 'request_more_evidence', 'comment']), comment: z.string().min(1), createdAt: isoDateTime }); export type ReviewRecord = z.infer<typeof reviewRecordSchema>;
export const evalScopeSchema = z.enum(['all', 'selected']);
export type EvalScope = z.infer<typeof evalScopeSchema>;
export type EvalOutcome = '与答案一致' | '存在差异' | '执行失败' | '未评测';
export type EvalCase = {
  applicationId: string; scenarioName: string; description: string;
  focus: Array<{ topic: string; itemId: string; status: z.infer<typeof verificationStatusSchema> }>;
  lastResult: EvalOutcome;
};
const evalConfigurationSchema = z.object({
  promptVersion: z.string().optional(), rulesVersion: z.string().optional(), rerunOf: z.string().uuid().optional(),
  sampleScope: evalScopeSchema.optional(), sampleIds: z.array(z.string().trim().min(1)).min(1, '请至少选择一笔案例。').optional()
}).passthrough().superRefine((config, ctx) => {
  if (config.sampleScope === 'selected' && !config.sampleIds)
    ctx.addIssue({ code: 'custom', path: ['sampleIds'], message: '部分案例模式需要提供案例编号。' });
  if (config.sampleScope === 'all' && config.sampleIds)
    ctx.addIssue({ code: 'custom', path: ['sampleIds'], message: '指定案例编号时请选择部分案例模式。' });
});
export const evalRequestSchema = z.object({ name: z.string().min(1), datasetRef: z.string().min(1), baselineId: z.string().min(1).optional(), configuration: evalConfigurationSchema.optional() });
export const evalSampleResultSchema = z.object({ sampleId: z.string().min(1), status: z.enum(['pending', 'completed', 'failed', 'skipped']), expected: z.unknown().optional(), actual: z.unknown().optional(), error: z.string().optional(), durationMs: z.number().nonnegative().optional(), taskId: z.string().uuid().optional(), toolStates: z.array(z.string()).optional(), failedVerificationItems: z.array(z.string()).optional(), difference: z.string().optional() });
export const evalMetricSummarySchema = z.object({ total: z.number().int().nonnegative(), completed: z.number().int().nonnegative(), failed: z.number().int().nonnegative(), metrics: z.record(z.number()) }); export const evalBaselineSchema = z.object({ baselineId: z.string().min(1), name: z.string().min(1), metrics: z.record(z.number()), createdAt: isoDateTime }); const rerunSampleStateSchema = z.object({ sampleId: z.string(), state: z.enum(['passed', 'unchanged']) });
export const evaluationMetadataSchema = z.object({
  sampleScope: evalScopeSchema.optional(), sampleIds: z.array(z.string()).optional(),
  dataLabel: z.string(), executionMode: z.string(), promptVersion: z.string(), rulesVersion: z.string(), datasetVersion: z.string(), datasetFingerprint: z.string().optional(), metricDefinitions: z.record(z.string()).optional(), sampleSetId: z.string(), metricDefinitionVersion: z.string(), failureSampleIds: z.array(z.string()), baselineDecision: z.enum(['established', 'compared', 'not_comparable']), baselineEvalTaskId: z.string().uuid().optional(), rerun: z.object({ parentEvalTaskId: z.string().uuid(), state: z.enum(['completed', 'failed', 'cancelled']), sampleStateUpdates: z.array(rerunSampleStateSchema) }).optional() });
export const evalTaskSchema = z.object({ evalTaskId: z.string().uuid(), name: z.string(), datasetRef: z.string(), status: z.enum(['pending', 'running', 'completed', 'failed']), createdAt: isoDateTime, updatedAt: isoDateTime, sampleResults: z.array(evalSampleResultSchema), summary: evalMetricSummarySchema.optional(), baseline: evalBaselineSchema.optional(), evaluation: evaluationMetadataSchema.optional(), error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }).optional() }); export type EvalTask = z.infer<typeof evalTaskSchema>;
export const errorResponseSchema = z.object({ error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional(), requestId: z.string().optional() }) }); export type ErrorResponse = z.infer<typeof errorResponseSchema>;
