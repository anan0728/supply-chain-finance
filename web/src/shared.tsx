import { applicationDate, financingDays } from '../../server/src/application-dates';
import type { ReactNode, Ref } from 'react';
import type { Attachment as StoredAttachment } from '../../server/src/contracts';

export const documentTypes = [
  ['trade_contract', '贸易合同'], ['invoice', '发票'], ['logistics_document', '交货单'],
  ['receivable_confirmation', '债权确认材料']
] as const;
export type DocumentType = typeof documentTypes[number][0];
export type Attachment = StoredAttachment;
export type Application = { applicationId: string; applicantName: string; financingEnterpriseName?: string;
  upstreamEnterpriseName?: string; coreEnterpriseName?: string; financingAmount: number; financeMaturityDate?: string;
  submittedAt?: string; financeTermDays?: number; applicationSource?: 'mock' | 'manual';
  creditTermDays?: number; currency: string; goodsDescription?: string; demoData?: boolean; metadata?: Record<string, unknown>;
  trade: { contractNo?: string; buyerName: string; sellerName: string; goodsDescription: string; invoiceNos: string[] }; attachments?: Attachment[] };
export const statuses = ['吻合', '存疑', '缺失', '待补件', '待人工核验', '不适用'] as const;
export type Status = typeof statuses[number];
export type Evidence = { evidenceId: string; sourceType: string; sourceRef: string; claim: string; value: unknown; quote?: string; page?: number };
export type Item = { itemId: string; name?: string; documentType: string; status: Status; applicationValue: unknown; documentValue: unknown;
  comparisonFields?: string[]; rationale: string; evidenceIds: string[]; toolRecord?: unknown; toolError?: unknown;
  rule?: { ruleId: string; source: string; version: string; effectiveDate: string }; promptVersion: string; rulesVersion: string; requiresManualReview?: boolean };
export type Stage = { stage: string; status: string; finishedAt?: string; output: unknown; error?: { message: string } };
export type Task = { taskId: string; application: Application; status: string; error?: { message: string };
  result?: { decision?: string; summary?: string }; execution?: { stageResults: Stage[]; verificationItems: Item[]; evidenceItems: Evidence[] } };
export type LatestVerification = Pick<Task, 'taskId' | 'status' | 'result'> & {
  createdAt?: string; stale: boolean; needsManualReview: boolean; workflowStatus: '待人工核验' | '无需核验' | '已核验'; canRetryOcr?: boolean
};
export type Review = { reviewId: string; itemId?: string; reviewer: string; action: string; comment: string; createdAt: string };
export const stageNames = ['字段抽取', '字段对齐', '交叉比对', '工具核验', '结论汇总'];
export async function api<Value>(path: string, init?: RequestInit): Promise<Value> {
  const response = await fetch('/api' + path, { ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw Error(body?.error?.message ?? '请求失败（' + response.status + '）');
  if (body === null) throw Error('服务返回内容无法读取。');
  return body as Value;
}
export const errorMessage = (cause: unknown) => cause instanceof Error ? cause.message : '操作失败，请重试。';
export const money = (amount: number, currency = 'CNY') => new Intl.NumberFormat('zh-CN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount);
export function DemoLabel({ tencentOcr = false, deepseek = false, workbench = false, verification = false }: { tencentOcr?: boolean; deepseek?: boolean; workbench?: boolean; verification?: boolean }) {
  if (workbench || verification) {
    const parts = [tencentOcr ? '腾讯云 OCR' : 'OCR 未启用', deepseek ? 'DeepSeek 大模型' : '大模型未启用', '规则判定'];
    return <p className="demo-label">{parts.join(' / ')}</p>;
  }
  const parts = [tencentOcr ? '演示环境' : '演示数据', tencentOcr ? '腾讯云 OCR' : 'Mock OCR'];
  if (deepseek) parts.push('DeepSeek 大模型');
  parts.push('Mock MCP', workbench ? '规则判定' : '规则模拟判定');
  return <p className="demo-label">{parts.join(' / ')}</p>;
}
const tones: Record<Status, string> = { 吻合: 'ok', 存疑: 'warn', 缺失: 'missing', 待补件: 'pending-doc', 待人工核验: 'manual', 不适用: 'neutral' };
export function Badge({ status }: { status: Status }) { return <span className={'badge ' + tones[status]}>{status}</span>; }
export function decisionLabel(task: Pick<Task, 'status' | 'result'>) {
  if (task.status === 'failed') return '核验失败';
  if (task.status === 'cancelled') return '已取消';
  if (['pending', 'running'].includes(task.status)) return '核验进行中';
  if (task.result?.decision === 'pass') return '吻合';
  if (task.result?.decision === 'fail') return '未通过';
  if (task.result?.decision === 'manual_review' || task.status === 'needs_review') return '待人工核验';
  return '暂无可用结论';
}
export function shownApplicationDate(app: Application) {
  const date = applicationDate(app.submittedAt);
  // Older fixtures recorded the generation time as the submission date.
  if (app.metadata?.datasetId === 'scf-demo-v2.0' && app.submittedAt === '2026-11-20T08:00:00.000Z') return undefined;
  return date;
}
export function applicationTiming(app: Application) {
  const date = shownApplicationDate(app);
  const days = financingDays(date, app.financeMaturityDate);
  return { date, days: days !== undefined && days > 0 ? days : undefined };
}
export function applicationSourceLabel(app: Application) {
  return app.applicationSource === 'mock' ? '模拟数据' : '录入';
}
export function originalFileUrl(file: Attachment) {
  return '/api/applications/' + encodeURIComponent(file.applicationId) + '/attachments/' + encodeURIComponent(file.attachmentId) + '/file';
}
export function sortApplications(apps: Application[]) {
  const timestamp = (app: Application) => shownApplicationDate(app) ? Date.parse(app.submittedAt!) : -Infinity;
  return [...apps].sort((a, b) => Number(b.applicationSource === 'manual') - Number(a.applicationSource === 'manual')
    || timestamp(b) - timestamp(a) || a.applicationId.localeCompare(b.applicationId));
}
const stageTime = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit',
  day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
export function CaseSection({ title, note, id, sectionRef, initiallyOpen = true, children }: {
  title: string; note?: string; id?: string; sectionRef?: Ref<HTMLDetailsElement>; initiallyOpen?: boolean; children: ReactNode
}) {
  return <details className="case-section" id={id} ref={sectionRef} open={initiallyOpen}>
    <summary><h2>{title}{note && <small>{note}</small>}</h2></summary>
    <div className="section-body">{children}</div>
  </details>;
}
export function Progress({ stages, running = false, collapsible = false }: { stages: Stage[]; running?: boolean; collapsible?: boolean }) {
  const note = stages.length + ' / 5 阶段已有结果';
  const steps = <>{!collapsible && running && <div className="fsm-progress">
    <progress aria-label="核验进度" max={stageNames.length} value={Math.min(stages.length, stageNames.length)} />
    <small>{stages.length ? '已有结果 ' + Math.min(stages.length, stageNames.length) + ' / ' + stageNames.length + ' 个阶段' : '正在处理第一个阶段'}</small>
  </div>}<ol className="progress">{stageNames.map((name, index) => {
      const result = stages.find(stage => stage.stage === name);
      const end = result?.finishedAt && Number.isFinite(Date.parse(result.finishedAt)) ? stageTime.format(new Date(result.finishedAt)) : undefined;
      return <li key={name} className={result?.status === 'completed' ? 'done' : result ? 'stage-warning' : ''}>
        <span>{index + 1}</span><div>{name}<small>{result ? result.status === 'completed' ? '已完成' : '阶段异常' : '等待结果'}</small>
          {end && <time dateTime={result?.finishedAt} title={'北京时间 ' + end}>{end}</time>}
          {result && !end && <small>结束时间未记录</small>}</div>
      </li>;
    })}</ol>{running && <p className="muted">核验处理中，正在读取后端保存的阶段结果。</p>}</>;
  if (collapsible) return <CaseSection title="固定 FSM 核验进度" note={note} initiallyOpen={false}><div aria-live="polite">{steps}</div></CaseSection>;
  return <section className="fsm" aria-label="固定 FSM 核验进度" aria-live="polite">
    <div className="section-title"><h2>固定 FSM 核验进度</h2><small>{note}</small></div>{steps}</section>;
}
