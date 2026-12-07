import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { needsReview, reviewWorkflow } from '../../server/src/review-workflow';
import { AttachmentReader, bodyLabel } from './attachment-reader';
import { relevantAttachments } from './case-attachments';
import { api, applicationTiming, Badge, CaseSection, decisionLabel, DemoLabel, documentTypes, errorMessage, money, originalFileUrl, Progress,
  statuses, type Attachment, type Evidence, type Item, type Review, type Task } from './shared';

const promptTemplates = import.meta.glob<string>('../../configs/prompt_*.yaml', { eager: true, query: '?raw', import: 'default' });
const fieldLabels: Record<string, string> = {
  finance: '融资企业', upstream: '上一手企业', core: '核心企业', seller: '卖方', buyer: '买方', sellerName: '合同卖方',
  buyerName: '合同买方', issuer: '开票方', recipient: '受票方', invoiceNo: '发票号码', amount: '金额', total: '有效金额合计',
  invoiceDate: '开票日期', date: '比较日期', source: '日期依据', seal: '确权签章', confirmingParty: '确认主体',
  confirmingParties: '预期确认主体', attachmentId: '附件编号', fields: '字段', key: '字段名称', value: '字段值', quote: '引用片段',
  confirmationSeal: '确权签章', dueDate: '债权到期日', contractDate: '合同签订日', shipDate: '交货单发货日',
  issuerName: '开票方', recipientName: '受票方', registeredName: '登记企业名称', active: '登记状态'
};
function Value({ value }: { value: unknown }) {
  if (value === undefined || value === null || value === '') return <span className="muted">缺少可用值</span>;
  if (typeof value === 'boolean') return <span>{value ? '已具备' : '未见'}</span>;
  if (typeof value === 'number') return <span>{new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(value)}</span>;
  if (Array.isArray(value)) return value.length ? <ul className="value-list">{value.map((entry, index) => <li key={index}><Value value={entry} /></li>)}</ul> : <span className="muted">无可用资料</span>;
  if (typeof value === 'object' && !Object.values(value).some(entry => entry !== undefined && entry !== null && entry !== '')) return <span className="muted">缺少可用值</span>;
  if (typeof value === 'object') return <dl className="value-fields">{Object.entries(value).filter(([key]) => !['start', 'end', 'confidence', 'page'].includes(key)).map(([key, entry]) =>
    <div key={key}><dt>{fieldLabels[key] ?? key}</dt><dd><Value value={key === 'key' ? fieldLabels[String(entry)] ?? entry : entry} /></dd></div>)}</dl>;
  return <span>{String(value)}</span>;
}
type Invoice = { attachmentId: string; invoiceNo?: string; amount?: number; issuer?: string; recipient?: string; invoiceDate?: string; valid: boolean; reason: string };
function InvoiceValues({ value, currency }: { value: unknown; currency: string }) {
  const data = value as { total?: number; invoices?: Invoice[] } | null;
  if (!data?.invoices) return <Value value={value} />;
  return <><p className="invoice-total">有效金额合计 <strong>{money(data.total ?? 0, currency)}</strong></p>
    <div className="table-scroll"><table><caption className="sr-only">逐张发票的金额与关联依据</caption><thead><tr>
      <th>发票号码 / 日期</th><th>开票方 → 受票方</th><th>金额</th><th>汇总范围</th>
    </tr></thead><tbody>{data.invoices.map(invoice => <tr key={invoice.attachmentId}><td>{invoice.invoiceNo ?? '号码不可读'}<small>{invoice.invoiceDate ?? '日期不可读'}</small></td>
      <td>{invoice.issuer ?? '开票方不可读'}<small>→ {invoice.recipient ?? '受票方不可读'}</small></td>
      <td>{typeof invoice.amount === 'number' ? money(invoice.amount, currency) : '金额不可读'}</td>
      <td><span className={invoice.valid ? 'text-ok' : 'text-warn'}>{invoice.valid ? '计入' : '不计入'}</span><small>{invoice.reason}</small></td></tr>)}</tbody></table></div>
  </>;
}
const reviewActions: Record<string, string> = { approve: '采纳', reject: '驳回', request_more_evidence: '要求补件', comment: '备注' };
function ReviewNote({ record }: { record: Review }) {
  return <><p className="review-comment">{record.comment}</p><small>{record.reviewer} · <time dateTime={record.createdAt}>
    {new Date(record.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}</time></small></>;
}
function EvidenceCard({ item, evidence, task, review, decision, pendingLabel, openBody }: {
  item: Item; evidence: Map<string, Evidence>; task: Task; review?: () => void; decision?: Review; pendingLabel: string;
  openBody: (file: Attachment, query?: string) => void
}) {
  const sources = item.evidenceIds.map(id => evidence.get(id)).filter((entry): entry is Evidence => !!entry);
  const quotes = sources.filter(entry => ['ocr', 'manual'].includes(entry.sourceType) && entry.quote);
  const simulatedSource = sources.some(entry => entry.sourceType === 'mcp');
  const relevant = relevantAttachments(item, task.application.attachments);
  const originals = relevant.filter(file => file.originalFile);
  const template = promptTemplates['../../configs/prompt_' + item.promptVersion.replace(/^prompt_/, '') + '.yaml'];
  const manual = needsReview(item);
  const manualLabel = decision ? (decision.itemId ? '' : '整笔') + reviewActions[decision.action] : pendingLabel;
  return <details className="evidence" id={'item-' + item.itemId} open={manual}>
    <summary><h3 className="item-heading"><span><small>{documentTypes.find(([type]) => type === item.documentType)?.[1] ?? (item.documentType === 'procurement_supporting_document' ? '采购佐证材料（历史记录）' : item.documentType === 'enterprise' ? '企业主体辅助信息' : '期限检查')}</small>
      {item.name ?? item.itemId}</span><span className="item-verdicts">
        <span>自动核验结果 <Badge status={item.status} /></span>
        {manual && <span>人工核验结果 <b className={'badge ' + (decision?.action === 'approve' ? 'ok' : decision?.action === 'reject' ? 'missing' : 'neutral')}>{manualLabel}</b></span>}
      </span></h3></summary>
    <p className="rationale">{item.rationale.replace(/Mock MCP/g, '模拟企业信息').replace(/演示规则/g, '规则')}</p>
    {manual && decision && <div className="item-review-note">
      <strong>{decision.itemId ? '人工核验意见' : '整笔核验意见（未记录单项决定）'}</strong><ReviewNote record={decision} />
    </div>}
    <div className={'compare ' + (item.itemId === 'invoice_amount_total' ? 'invoice-compare' : '')}><section><h4>申请值</h4><Value value={item.applicationValue} /></section>
      <section><h4>单据值 / 比对依据{item.itemId === 'enterprise_identity' && simulatedSource ? '（模拟数据）' : ''}</h4>{item.itemId === 'invoice_amount_total' ? <InvoiceValues value={item.documentValue} currency={task.application.currency} /> : <Value value={item.documentValue} />}</section></div>
    <details className="business-evidence"><summary>查看证据依据（{quotes.length} 条原文引用）</summary>
      {!!originals?.length && <ul>{originals.map(file => <li key={file.attachmentId}><a href={originalFileUrl(file)} download>下载原件 · {file.fileName}</a>
        {!file.extractedText.trim() && <small> · 待人工读取</small>}</li>)}</ul>}
      {quotes.map(entry => {
        const file = task.application.attachments?.find(attachment => entry.sourceRef.startsWith(attachment.attachmentId + ':'));
        return <blockquote className="cite" key={entry.evidenceId}><small>{file?.fileName ?? 'OCR 单据'}{file && ' · ' + bodyLabel(file, true)}{entry.claim.startsWith('DeepSeek 字段提取') ? ' · DeepSeek 字段补充' : ''}{entry.page ? ' · 第 ' + entry.page + ' 页' : ''}</small>
          <p>{entry.quote}</p>{file && <button className="link-button" onClick={() => openBody(file, entry.quote)}>在核验快照中查看</button>}</blockquote>;
      })}
      {!quotes.length && <p className="muted">没有可用的原文引用，请结合附件清单确认缺口。</p>}
      {sources.some(entry => entry.sourceType === 'application') && <p>本核验项相关附件 {relevant.length} 份，比较依据以本次保存的申请及附件快照为准。</p>}
      {simulatedSource && <p className="muted">本项包含本地模拟数据，请结合原件和人工核验结果查看。</p>}
    </details>
    <p className="rule">{item.rule ? '规则来源 · ' + item.rule.source.replace(/^演示版/, '项目内').replace(/（本地演示规则）/g, '（项目内规则）') + ' · ' + item.rule.version + ' · 生效 ' + item.rule.effectiveDate : '该历史任务未记录规则来源。'}</p>
    <details className="technical"><summary>技术过程（Prompt 模板、比对字段与证据）</summary>
      <h4>Prompt 模板 · {item.promptVersion}</h4>
      <p>本项使用规则判定。附件字段提取情况可在核验使用的附件正文中查看。</p>
      {template ? <pre>{template.split('\n').filter(line => !line.startsWith('dataLabel:')).join('\n')}</pre> : <p className="muted">项目未收录该版本的模板正文。</p>}
      <h4>本次核验的字段与证据</h4>
      <pre>{JSON.stringify({ itemId: item.itemId, comparisonFields: item.comparisonFields, promptVersion: item.promptVersion, rulesVersion: item.rulesVersion,
        evidence: sources.filter(source => !['mcp', 'rule'].includes(source.sourceType)) }, null, 2)}</pre>
    </details>
    {review && <button className="review-link" onClick={review}>复核此项</button>}
  </details>;
}
export function Case() {
  const { taskId = '' } = useParams(), [task, setTask] = useState<Task | null>(null), [reviews, setReviews] = useState<Review[]>([]);
  const [error, setError] = useState(''), [reviewError, setReviewError] = useState(''), [notice, setNotice] = useState(''), [retry, setRetry] = useState(0);
  const [filter, setFilter] = useState('全部'), [itemId, setItemId] = useState(''), [action, setAction] = useState('reject');
  const [reviewsLoaded, setReviewsLoaded] = useState(false);
  const [modes, setModes] = useState<{ ocrMode?: string; llmMode?: string }>({});
  const [body, setBody] = useState<{ file: Attachment; query?: string } | null>(null);
  const [comment, setComment] = useState(''), [reviewer, setReviewer] = useState(''), [saving, setSaving] = useState(false);
  const reviewSection = useRef<HTMLDetailsElement>(null), evidenceSection = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
    setBody(null);
    setTask(null); setReviews([]); setReviewsLoaded(false); setError(''); setReviewError(''); setNotice(''); setItemId(''); setComment(''); setFilter('全部');
    const load = async () => {
      try { const response = await api<Task>('/verification/' + encodeURIComponent(taskId), { signal: controller.signal });
        setTask(response); if (['pending', 'running'].includes(response.status)) timer = setTimeout(() => void load(), 500);
      } catch (cause) { if (!controller.signal.aborted) setError(errorMessage(cause)); }
    };
    void load();
    void api<{ ocrMode?: string; llmMode?: string }>('/applications', { signal: controller.signal })
      .then(response => setModes(response)).catch(() => {});
    void api<{ records: Review[] }>('/review/' + encodeURIComponent(taskId), { signal: controller.signal })
      .then(response => { setReviews(response.records); setReviewsLoaded(true); })
      .catch(cause => { if (!controller.signal.aborted) setReviewError(errorMessage(cause)); });
    return () => { controller.abort(); if (timer) clearTimeout(timer); };
  }, [taskId, retry]);
  const items = task?.execution?.verificationItems ?? [];
  const evidence = useMemo(() => new Map((task?.execution?.evidenceItems ?? []).map(entry => [entry.evidenceId, entry])), [task]);
  const workflow = task && reviewWorkflow(task, reviews);
  const canReview = reviewsLoaded && workflow?.ready && workflow.status === '待人工核验';
  const pending = items.filter(item => workflow?.pendingIds.includes(item.itemId));
  const selectedReview = pending.find(item => item.itemId === itemId) ?? pending[0];
  // The API appends records in save order. Keep the latest decision at each scope.
  const latestDecisions = useMemo(() => new Map(reviews.filter(record => ['approve', 'reject'].includes(record.action))
    .map(record => [record.itemId, record] as const)), [reviews]);
  const openReview = (item?: Item) => {
    if (saving || !reviewSection.current) return;
    if (item && selectedReview?.itemId !== item.itemId) {
      setItemId(item.itemId); setComment(''); setAction('reject'); setReviewError(''); setNotice('');
    }
    reviewSection.current.open = true;
    reviewSection.current.scrollIntoView();
    document.getElementById('review-comment')?.focus({ preventScroll: true });
  };
  const save = async (event: FormEvent) => {
    event.preventDefault(); if (!canReview || !comment.trim() || !reviewer.trim()) return;
    setSaving(true); setReviewError(''); setNotice('');
    try {
      const response = await api<{ record: Review }>('/review/' + encodeURIComponent(taskId), { method: 'POST',
        body: JSON.stringify({ itemId: selectedReview?.itemId, reviewer: reviewer.trim(), action, comment: comment.trim() }) });
      setReviews(current => [...current, response.record]);
      setItemId(''); setComment(''); setAction('reject'); setNotice('人工复核记录已保存。');
    } catch (cause) { setReviewError(errorMessage(cause) + '，填写内容已保留。'); } finally { setSaving(false); }
  };
  if (!task) return <main className="card"><Link to="/workbench">返回工作台</Link>{error ? <div role="alert" className="error">{error}<button onClick={() => setRetry(current => current + 1)}>重新读取任务</button></div> : <p role="status">正在读取核验任务…</p>}</main>;
  const running = ['pending', 'running'].includes(task.status);
  const timing = applicationTiming(task.application);
  const visibleItems = items.filter(item => filter === '全部' || item.status === filter);
  const tradeTerm = task.application.creditTermDays ?? task.application.metadata?.paymentTermDays;
  return <main className="case"><Link to="/workbench">← 返回工作台</Link><DemoLabel verification tencentOcr={modes.ocrMode === 'tencent'} deepseek={modes.llmMode === 'deepseek'} />
    <div className="head"><div><p>融资申请 · {task.application.applicationId}</p><h1>{task.application.financingEnterpriseName ?? task.application.applicantName}</h1>
      <p>{workflow?.status === '已核验' ? '人工处理已完成，可查看逐项证据及人工核验结果。' : task.result?.summary ?? '正在执行固定流程核验。'}</p></div>
      <div className={'decision ' + (workflow?.status === '无需核验' ? 'decision-pass' : '')}>核验状态
        <strong>{reviewsLoaded ? workflow?.status : '读取中…'}</strong>
        {canReview ? <button type="button" className="link-button" onClick={() => openReview()}>前往人工复核{pending.length ? '（' + pending.length + ' 项）' : ''}</button>
          : <span>系统判定 · {task.result?.decision === 'manual_review' ? '发现需人工处理的项目' : decisionLabel(task)}</span>}</div></div>
    <CaseSection title="融资申请信息"><dl className="application-facts">
      <div><dt>融资申请日</dt><dd>{timing.date ?? '未记录'}</dd></div>
      <div><dt>融资到期日</dt><dd>{task.application.financeMaturityDate ?? '未记录'}</dd></div>
      <div><dt>融资期限（天）</dt><dd>{timing.days ?? '—'}</dd></div>
      <div><dt>贸易账期（天）</dt><dd>{typeof tradeTerm === 'number' ? tradeTerm : '—'}</dd></div>
      <div><dt>融资金额</dt><dd>{money(task.application.financingAmount, task.application.currency)}</dd></div>
    </dl></CaseSection>
    {task.error && <p role="alert" className="error">核验未能全部完成，已保存的证据仍可查看。请查看任务技术记录了解错误原因，或返回工作台重新发起。</p>}
    {error && <p role="alert" className="error">{error}<button onClick={() => setRetry(current => current + 1)}>重试读取</button></p>}
    <CaseSection title="自动核验结果"><div className="summary" aria-label="核验项状态统计">{statuses.map(status => <button key={status} className={filter === status ? 'selected-count' : ''}
      aria-pressed={filter === status} onClick={() => {
        setFilter(current => current === status ? '全部' : status);
        if (evidenceSection.current) evidenceSection.current.open = true;
      }}><strong>{items.filter(item => item.status === status).length}</strong><span>{status}</span></button>)}</div></CaseSection>
    {reviews.length > 0 && <CaseSection title="人工核验结果" note={reviews.length + ' 条记录'} id="manual-results">
      <ol className="manual-results">{[...reviews].reverse().map(record => <li className="history" key={record.reviewId}>
        <div><strong>{items.find(item => item.itemId === record.itemId)?.name ?? record.itemId ?? '整笔核验'}</strong>
          <b className={'badge ' + (record.action === 'approve' ? 'ok' : record.action === 'reject' ? 'missing' : 'neutral')}>
            {reviewActions[record.action] ?? record.action}</b></div>
        <ReviewNote record={record} /></li>)}</ol>
    </CaseSection>}
    <Progress stages={task.execution?.stageResults ?? []} running={running} collapsible />
    {!!task.application.attachments?.length && <CaseSection title="核验使用的附件正文" note={task.application.attachments.length + ' 份快照'} initiallyOpen={false}>
      <ul className="snapshot-list">{task.application.attachments.map(file => <li key={file.attachmentId}>
        <div>{file.fileName}<small className="attachment-version">{bodyLabel(file, true)}</small>
          {file.llmExtraction && <small className="attachment-version">DeepSeek 字段补充 · {file.llmExtraction.status === 'success' ? '完成' : file.llmExtraction.status === 'partial' ? '部分完成' : '调用失败'}{file.llmExtraction.message ? ' · ' + file.llmExtraction.message : ''}</small>}
          {file.source === 'tencent_ocr' && file.extractionError && <p className="text-warn">{file.extractionError.message}</p>}
          {!!file.ocrRequestIds?.length && <small className="attachment-version">腾讯云请求编号 {file.ocrRequestIds.join('、')}</small>}</div>
        <button onClick={() => setBody({ file })}>查看正文</button></li>)}</ul></CaseSection>}
    <CaseSection title="核验证据链" note={visibleItems.length + ' 项'} sectionRef={evidenceSection}>
    {filter !== '全部' && <div className="section-title"><span>当前筛选 · {filter}</span><button onClick={() => setFilter('全部')}>查看全部</button></div>}
    {visibleItems.map(item => <EvidenceCard key={item.itemId} item={item} evidence={evidence} task={task}
      openBody={(file, query) => setBody({ file, query })}
      decision={latestDecisions.get(item.itemId) ?? latestDecisions.get(undefined)}
      pendingLabel={reviewsLoaded ? '待人工核验' : reviewError ? '读取失败' : '读取中…'}
      review={canReview && pending.includes(item) ? () => openReview(item) : undefined} />)}
    {!running && !visibleItems.length && <div className="empty">当前筛选下没有核验项。</div>}
    </CaseSection>
    {notice && <p role="status" className="success">{notice}</p>}
    {reviewError && <p role="alert" className="error">{reviewError}
      {!reviewsLoaded && <button onClick={() => setRetry(current => current + 1)}>重读复核记录</button>}</p>}
    {canReview && <CaseSection title="人工复核" id="manual-review" sectionRef={reviewSection} note={pending.length ? '剩余 ' + pending.length + ' 项' : '任务整体复核'}>
      <form onSubmit={save}><fieldset disabled={saving}>
        {selectedReview && <label>待核验项目<select value={selectedReview.itemId} onChange={event => {
          setItemId(event.target.value); setComment(''); setAction('reject'); setReviewError('');
        }}>{pending.map(item => <option key={item.itemId} value={item.itemId}>{item.name ?? item.itemId}</option>)}</select></label>}
        <label>审核人员<input required value={reviewer} onChange={event => setReviewer(event.target.value)} /></label>
        <div className="review-actions" role="group" aria-label="复核决定"><button type="button" aria-pressed={action === 'approve'} className={action === 'approve' ? 'chosen' : ''} onClick={() => setAction('approve')}>采纳</button>
          <button type="button" aria-pressed={action === 'reject'} className={action === 'reject' ? 'chosen' : ''} onClick={() => setAction('reject')}>驳回</button></div>
        <label htmlFor="review-comment">复核原因<span className="required"> *</span></label><textarea id="review-comment" required rows={4} value={comment} onChange={event => setComment(event.target.value)} placeholder="说明采纳或驳回依据" />
      </fieldset><button className="primary" disabled={saving || !comment.trim() || !reviewer.trim()}>{saving ? '保存中…' : '保存复核记录'}</button></form>
    </CaseSection>}
    <CaseSection title="任务技术记录" initiallyOpen={false}><pre>{JSON.stringify({ taskId: task.taskId, status: task.status, error: task.error,
      stages: task.execution?.stageResults.map(({ stage, status, finishedAt, error }) => ({ stage, status, finishedAt, error })) }, null, 2)}</pre></CaseSection>
    {body && <AttachmentReader file={body.file} initialQuery={body.query} close={() => setBody(null)} />}
  </main>;
}
