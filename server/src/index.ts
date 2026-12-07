import crypto from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import 'dotenv/config';
import { config as loadEnv } from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import { applicationSchema, attachmentSchema, evalRequestSchema, reviewRecordSchema, type EvalTask, type FinancingApplication, type ReviewRecord, type VerificationTask, verificationTaskSchema } from './contracts.js';
import { readJson, writeJson } from './storage.js';
import { loadApplications, runVerification } from './verification-engine.js';
import { appendApplicationAttachment, saveApplication, updateAttachmentText } from './application-store.js';
import { maxTextBytes, textSizeMessage } from './attachment-text.js';
import { inputFingerprint, latestApplicationVerifications } from './application-verification-history.js';
import { runEvaluation } from './evaluation-engine.js';
import { listEvaluations, loadEvalCases } from './evaluation-catalog.js';
import { decodeOriginal, originalPath } from './attachment-files.js';
import { needsReview, reviewWorkflow } from './review-workflow.js';
import { MockOcrProvider, type OcrProvider } from './extraction-providers.js';
import { TencentOcrClient } from './tencent-ocr-client.js';
import { TencentOcrProvider } from './tencent-ocr-provider.js';
import { DeepSeekExtractionProvider } from './deepseek-extraction.js';
const app = express(); app.use(cors());
// A binary original and JSON-escaped UTF-8 text can arrive in the same upload.
app.use(['/api/applications', '/api/verification'], express.json({ limit: '16mb' }));
app.use(express.json({ limit: '1mb' }));
const now = () => new Date().toISOString(); const error = (res: Response, status: number, code: string, message: string, details?: unknown) => res.status(status).json({ error: { code, message, details } });

const rootDir = fileURLToPath(new URL('../../', import.meta.url));
// npm's workspace commands run in server/, while setup uses the project-root .env.
loadEnv({ path: join(rootDir, '.env') });
const ocrMode = process.env.OCR_PROVIDER?.trim() === 'tencent' ? 'tencent' : 'mock';
const secretId = process.env.TENCENTCLOUD_SECRET_ID?.trim();
const secretKey = process.env.TENCENTCLOUD_SECRET_KEY?.trim();
const tencentOcr = ocrMode === 'tencent' && secretId && secretKey
  ? new TencentOcrProvider(new TencentOcrClient({
    secretId, secretKey, region: process.env.TENCENTCLOUD_REGION?.trim(), token: process.env.TENCENTCLOUD_SESSION_TOKEN?.trim()
  })) : undefined;
const mockOcr = new MockOcrProvider();
const llmMode = process.env.LLM_PROVIDER?.trim() === 'deepseek' ? 'deepseek' : 'disabled';
const applicationExtraction = llmMode === 'deepseek' ? new DeepSeekExtractionProvider(process.env.DEEPSEEK_API_KEY?.trim() ?? '') : undefined;
const applicationOcr: OcrProvider = { async extract(input) {
  if (ocrMode === 'mock' || !input.originalFile || input.extractedText?.trim() || input.source === 'mock_ocr')
    return mockOcr.extract(input);
  if (tencentOcr) return tencentOcr.extract(input);
  return { source: 'tencent_ocr', text: '', fields: [], page: 1, status: 'failed',
    error: { code: 'OCR_CREDENTIALS_MISSING', message: '腾讯云 OCR 缺少 SecretId 或 SecretKey，请检查服务端配置。' } };
} };

app.get('/api/applications', async (req, res, next) => {
  try {
    const applications = await loadApplications();
    const latestVerifications = req.query.include === 'verification' ? await latestApplicationVerifications(applications, ocrMode, llmMode) : undefined;
    res.json({ dataLabel: '演示数据：本地合成融资申请。', applications, latestVerifications, ocrMode, llmMode });
  } catch (cause) { next(cause); }
});
app.get('/api/applications/:applicationId', async (req, res, next) => {
  try { const application = (await loadApplications()).find(app => app.applicationId === req.params.applicationId);
    return application ? res.json({ application, dataLabel: '演示数据' }) : error(res, 404, 'APPLICATION_NOT_FOUND', '申请不存在。');
  } catch (cause) { next(cause); }
});
for (const method of ['post', 'put'] as const) app[method](method === 'post' ? '/api/applications' : '/api/applications/:applicationId', async (req, res, next) => {
  try { const body = method === 'post' ? req.body : { ...req.body, applicationId: (req.params as { applicationId: string }).applicationId };
    const parsed = applicationSchema.safeParse(body);
    if (!parsed.success) return error(res, 400, 'VALIDATION_ERROR', '融资申请格式无效。', parsed.error.flatten());
    const application = await saveApplication(parsed.data, method === 'post', method === 'put' && body.attachments === undefined);
    res.status(method === 'post' ? 201 : 200).json({ application, dataLabel: '演示数据：本地保存' });
  } catch (cause) {
    if (cause instanceof Error && cause.message === 'APPLICATION_EXISTS') return error(res, 409, cause.message, '申请编号已存在。');
    if (cause instanceof Error && cause.message === 'APPLICATION_NOT_FOUND') return error(res, 404, cause.message, '申请不存在。');
    if (cause instanceof Error && cause.message === 'MATURITY_NOT_AFTER_APPLICATION') return error(res, 400, cause.message, '融资到期日必须晚于融资申请日。');
    next(cause);
  }
});
app.get('/api/applications/:applicationId/attachments', async (req, res, next) => {
  try { const application = (await loadApplications()).find(app => app.applicationId === req.params.applicationId);
    return application ? res.json({ attachments: application.attachments ?? [], dataLabel: '演示数据' }) : error(res, 404, 'APPLICATION_NOT_FOUND', '申请不存在。');
  } catch (cause) { next(cause); }
});
app.post('/api/applications/:applicationId/attachments', async (req, res, next) => {
  try {
    const parsed = attachmentSchema.safeParse({ ...req.body, originalFile: undefined, applicationId: req.params.applicationId });
    if (!parsed.success || !parsed.data.demoData) return error(res, 400, 'VALIDATION_ERROR', '附件格式无效或不是演示数据。');
    const original = req.body.fileBase64 === undefined ? undefined : decodeOriginal(parsed.data.fileName, req.body.fileBase64);
    const attachment = original ? { ...parsed.data, source: 'manual' as const, originalFile: original.metadata } : parsed.data;
    const updated = await appendApplicationAttachment(attachment, original?.bytes);
    res.status(201).json({ attachment: updated.attachments?.at(-1), attachments: updated.attachments, dataLabel: '演示环境：附件原件已保存在本地。' });
  } catch (cause) {
    if (cause instanceof Error && cause.message === 'INVALID_ORIGINAL') return error(res, 400, cause.message, '文件与格式不符或超过 5 MB，请选择 PDF、PNG、JPG 或 Word 原件。');
    if (cause instanceof Error && cause.message === 'APPLICATION_NOT_FOUND') return error(res, 404, cause.message, '申请不存在。');
    if (cause instanceof Error && cause.message === 'ATTACHMENT_EXISTS') return error(res, 409, cause.message, '附件编号已存在。');
    next(cause);
  }
});
app.put('/api/applications/:applicationId/attachments/:attachmentId/text', async (req, res, next) => {
  try {
    const { text, expectedVersion, operator } = req.body ?? {};
    if (typeof text !== 'string' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1 ||
      operator !== undefined && (typeof operator !== 'string' || operator.length > 100))
      return error(res, 400, 'INVALID_TEXT_REVISION', '需要正文、当前版本号和可选的校对人（最多 100 字）。');
    res.json(await updateAttachmentText(req.params.applicationId, req.params.attachmentId, text, expectedVersion, operator));
  } catch (cause) {
    if (cause instanceof Error && ['APPLICATION_NOT_FOUND', 'ATTACHMENT_NOT_FOUND'].includes(cause.message))
      return error(res, 404, cause.message, '申请或附件不存在。');
    next(cause);
  }
});
app.get('/api/applications/:applicationId/attachments/:attachmentId/file', async (req, res, next) => {
  try {
    const application = (await loadApplications()).find(app => app.applicationId === req.params.applicationId);
    const attachment = application?.attachments?.find(file => file.attachmentId === req.params.attachmentId);
    if (!attachment?.originalFile) return error(res, 404, 'FILE_NOT_FOUND', '没有已保存的附件原件。');
    res.download(originalPath(attachment), attachment.fileName, cause => {
      if (!cause) return;
      if (!res.headersSent && (cause as NodeJS.ErrnoException).code === 'ENOENT') return void error(res, 404, 'FILE_NOT_FOUND', '附件原件不存在。');
      next(cause);
    });
  } catch (cause) { next(cause); }
});
app.post('/api/verification', async (req, res, next) => {
  try {
    let input = req.body;
    if (typeof input?.applicationId === 'string') {
      const saved = (await loadApplications()).find(app => app.applicationId === input.applicationId);
      if (Object.keys(input).length === 1) {
        if (!saved) return error(res, 404, 'APPLICATION_NOT_FOUND', '申请不存在。');
        input = saved;
      } else if (saved?.attachments?.some(file => (file.textRevision?.version ?? 1) > 1)) {
        // Even earlier clients posting a full snapshot must verify the saved corrected bodies.
        input = { ...input, attachments: saved.attachments };
      }
    }
    const parsed = applicationSchema.safeParse(input);
    if (!parsed.success) return error(res, 400, 'VALIDATION_ERROR', '融资申请格式无效。', parsed.error.flatten());
    if (parsed.data.attachments?.some(file => Buffer.byteLength(file.extractedText) > maxTextBytes ||
      (file.ocrText !== undefined && Buffer.byteLength(file.ocrText) > maxTextBytes)))
      return error(res, 413, 'TEXT_TOO_LARGE', textSizeMessage);
    const response = (task: VerificationTask) => ({ taskId: task.taskId, status: task.status, stage: task.stage,
      decision: task.result?.decision, dataLabel: '演示数据：本地固定 FSM 核验。' });
    const task = await runVerification(parsed.data, {
      inputFingerprint: inputFingerprint(parsed.data, false, ocrMode, llmMode),
      ocr: applicationOcr,
      extraction: applicationExtraction,
      onCreated: req.query.async === '1' ? created => { res.status(201).json(response(created)); } : undefined
    });
    if (!res.headersSent) res.status(201).json(response(task));
  } catch (cause) {
    if (res.headersSent) return next(cause);
    error(res, 422, 'VERIFICATION_START_FAILED', '核验启动失败，申请已保留。', cause instanceof Error ? cause.message : undefined);
  }
});
app.get('/api/verification/:taskId', async (req, res, next) => { try { const task = await readJson<VerificationTask>('runs', req.params.taskId); if (!task) return error(res, 404, 'TASK_NOT_FOUND', '未找到指定核验任务。'); const parsed = verificationTaskSchema.safeParse(task); if (!parsed.success) return error(res, 500, 'STORAGE_DATA_INVALID', '已保存的任务数据不符合契约。'); res.json(parsed.data); } catch (e) { next(e); } });
app.get('/api/review/:taskId', async (req, res, next) => { try { const saved = await readJson<{ taskId: string; records: ReviewRecord[] }>('reviews', req.params.taskId); res.json(saved ?? { taskId: req.params.taskId, records: [] }); } catch (e) { next(e); } });
let reviewWrites: Promise<void> = Promise.resolve();
app.post('/api/review/:taskId', async (req, res, next) => {
  try {
    const taskId = req.params.taskId;
    const task = await readJson<VerificationTask>('runs', taskId);
    if (!task) return error(res, 404, 'TASK_NOT_FOUND', '未找到指定核验任务。');
    const { reviewer, action, comment, itemId } = (req.body ?? {}) as Record<string, unknown>;
    if ((action !== 'approve' && action !== 'reject') || typeof reviewer !== 'string' || !reviewer.trim() ||
      typeof comment !== 'string' || !comment.trim())
      return error(res, 400, 'VALIDATION_ERROR', '复核必须包含操作者、采纳或驳回决定及原因。');
    const items = task.execution?.verificationItems ?? [];
    const item = items.find(item => item.itemId === itemId);
    if (itemId !== undefined && !item) return error(res, 400, 'INVALID_REVIEW_ITEM', '核验项不属于该任务。');
    const actionable = items.filter(needsReview);
    if (!['completed', 'needs_review'].includes(task.status)) return error(res, 409, 'REVIEW_NOT_READY', '核验完成后才能复核。');
    if (item && !actionable.includes(item) || !item && task.result?.decision === 'pass' && !actionable.length)
      return error(res, 409, 'REVIEW_NOT_REQUIRED', '该核验结果无需人工复核。');
    const record = reviewRecordSchema.parse({ reviewId: crypto.randomUUID(), taskId, reviewer: reviewer.trim(),
      ...(item ? { itemId: item.itemId } : {}), action, comment: comment.trim(), createdAt: now() });
    const persist = reviewWrites.then(async () => {
      const saved = await readJson<{ taskId: string; records: ReviewRecord[] }>('reviews', taskId) ?? { taskId, records: [] };
      if (reviewWorkflow(task, saved.records).status === '已核验') throw Error('REVIEW_CLOSED');
      await writeJson('reviews', taskId, { taskId, records: [...saved.records, record] });
    });
    reviewWrites = persist.catch(() => undefined);
    await persist;
    res.status(201).json({ record, dataLabel: '演示数据：人工复核记录已保存到本地。' });
  } catch (cause) {
    if (cause instanceof Error && cause.message === 'REVIEW_CLOSED') return error(res, 409, cause.message, '该任务已核验，请刷新查看处理记录。');
    next(cause);
  }
});
app.get('/api/eval/cases', async (_req, res, next) => {
  try { res.json({ cases: await loadEvalCases() }); } catch (cause) { next(cause); }
});
app.post('/api/eval', async (req, res, next) => {
  try {
    const parsed = evalRequestSchema.safeParse(req.body);
    if (!parsed.success) return error(res, 400, 'VALIDATION_ERROR', '评测任务格式无效。' + parsed.error.issues[0].message, parsed.error.flatten());
    const { promptVersion = 'prompt_v0.4', rulesVersion = 'rules_v0.3', rerunOf, sampleScope, sampleIds } = parsed.data.configuration ?? {};
    const task = await runEvaluation({ promptVersion, rulesVersion, rerunOf, sampleScope, sampleIds });
    res.status(201).json({ evalTaskId: task.evalTaskId, status: task.status, summary: task.summary, evaluation: task.evaluation });
  } catch (cause) {
    if (cause instanceof Error && cause.message === 'UNKNOWN_SAMPLE_ID') return error(res, 400, cause.message, '所选案例编号不在当前评测集中。');
    if (cause instanceof Error && cause.message === 'RERUN_PARENT_NOT_COMPATIBLE') return error(res, 400, cause.message, '原评测任务与所选复跑案例不匹配。');
    next(cause);
  }
});
app.get('/api/eval/:evalTaskId', async (req, res, next) => { try { const task = await readJson<EvalTask>('evals', req.params.evalTaskId); if (!task) return error(res, 404, 'EVAL_TASK_NOT_FOUND', '未找到指定评测任务。'); res.json(task); } catch (e) { next(e); } });
app.get('/api/evals', async (_req, res, next) => {
  try {
    res.json({ tasks: await listEvaluations() });
  } catch (cause) { next(cause); }
});
const artifactFiles: Record<string, string> = { 'bundle-readme': 'artifacts/offline-eval/README.md', 'bundle-manifest': 'artifacts/offline-eval/manifest.json', 'bundle-package': 'artifacts/offline-eval/package.json', 'eval-ts': 'artifacts/offline-eval/scripts/run_eval.ts', 'eval-py': 'artifacts/offline-eval/scripts/run_eval.py', 'export-script': 'scripts/export_eval_bundle.mjs' };
app.get('/api/artifacts', (_req, res) => res.json({ dataLabel: '演示数据：离线交付物清单。', files: Object.entries(artifactFiles).map(([id,path]) => ({ id, path, download: `/api/artifacts/${id}` })) }));
app.get('/api/artifacts/:id', (req, res) => { const path = artifactFiles[req.params.id]; if (!path) return error(res, 404, 'ARTIFACT_NOT_FOUND', '未找到指定交付物。'); return res.download(join(rootDir, path)); });
app.use((_req, res) => error(res, 404, 'ROUTE_NOT_FOUND', '未找到 API 路由。'));
app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err);
  if (err instanceof Error && err.message === 'TEXT_TOO_LARGE') return void error(res, 413, err.message, textSizeMessage);
  if (err instanceof Error && err.message === 'TEXT_VERSION_CONFLICT') return void error(res, 409, err.message, '正文已被其他人修改，请保留草稿并重新读取最新版本。');
  if ((err as { type?: string })?.type === 'entity.too.large') return void error(res, 413, 'PAYLOAD_TOO_LARGE', '提交内容超过大小限制。');
  console.error(err); error(res, 500, 'INTERNAL_ERROR', '服务处理请求时发生错误。');
});
const port = Number(process.env.PORT ?? 8787);
app.listen(port, '0.0.0.0', (cause?: Error) => {
  if (cause) { console.error(`API 启动失败（端口 ${port}）：${cause.message}`); process.exitCode = 1; return; }
  console.log(`API listening on http://localhost:${port}`);
});
