import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { applicationDate, financingDays } from '../../server/src/application-dates';
import { maxTextBytes, textSizeMessage } from '../../server/src/attachment-text';
import { api, applicationSourceLabel, applicationTiming, DemoLabel, documentTypes, errorMessage, money, Progress,
  originalFileUrl, shownApplicationDate, sortApplications, type Application, type Attachment, type DocumentType, type LatestVerification, type Task } from './shared';

function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} onCancel={event => { event.preventDefault(); close(); }} aria-label={title}>
    <div className="section-title"><h2>{title}</h2><button type="button" onClick={close} aria-label="关闭">关闭</button></div>{children}
  </dialog>;
}
function ApplicationForm({ existing, saved, close }: { existing?: Application; saved: (app: Application) => void; close: () => void }) {
  const [form, setForm] = useState({
    applicationId: existing?.applicationId ?? 'DEMO-' + Date.now(), finance: existing?.financingEnterpriseName ?? existing?.applicantName ?? '',
    upstream: existing?.upstreamEnterpriseName ?? '', core: existing?.coreEnterpriseName ?? existing?.trade.buyerName ?? '',
    amount: String(existing?.financingAmount ?? ''), maturity: existing?.financeMaturityDate ?? '',
    goods: existing?.goodsDescription ?? existing?.trade.goodsDescription ?? '', currency: existing?.currency ?? 'CNY'
  });
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const submittedDate = existing ? shownApplicationDate(existing) : applicationDate(new Date());
  const term = financingDays(submittedDate, form.maturity);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (term !== undefined && term <= 0 && (!existing || form.maturity !== existing.financeMaturityDate)) {
      setError('融资到期日必须晚于融资申请日。');
      return;
    }
    setBusy(true); setError('');
    const application: Application = { ...existing, applicationId: form.applicationId.trim(), applicantName: form.finance.trim(),
      financingEnterpriseName: form.finance.trim(), upstreamEnterpriseName: form.upstream.trim(), coreEnterpriseName: form.core.trim(),
      financingAmount: Number(form.amount), financeMaturityDate: form.maturity, currency: form.currency,
      goodsDescription: form.goods.trim(), demoData: true, attachments: existing ? undefined : [],
      trade: { ...existing?.trade, sellerName: form.finance.trim(), buyerName: form.core.trim(), goodsDescription: form.goods.trim(),
        invoiceNos: existing?.trade.invoiceNos ?? [] } };
    try {
      const response = await api<{ application: Application }>('/applications' + (existing ? '/' + encodeURIComponent(existing.applicationId) : ''),
        { method: existing ? 'PUT' : 'POST', body: JSON.stringify(application) });
      saved(response.application);
    } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  };
  const fields: Array<[string, keyof typeof form, string]> = [['申请编号', 'applicationId', 'text'], ['融资企业名称', 'finance', 'text'],
    ['上一手企业名称', 'upstream', 'text'], ['核心企业名称', 'core', 'text'], ['融资金额', 'amount', 'number'],
    ['融资到期日', 'maturity', 'date'], ['货物描述', 'goods', 'text']];
  return <Dialog title={existing ? '编辑融资申请' : '录入融资申请'} close={() => { if (!busy) close(); }}>
    <p className="muted">保存申请后，可补充贸易背景附件。</p>
    <form onSubmit={submit}><fieldset disabled={busy}><div className="form-grid">{fields.map(([label, key, type]) =>
      <label key={key}>{label}<span className="required"> *</span><input required type={type} value={form[key]}
        readOnly={!!existing && key === 'applicationId'} min={key === 'amount' ? '0.01' : undefined}
        step={key === 'amount' ? '0.01' : undefined}
        onInput={type === 'date' ? event => { const value = event.currentTarget.value; setForm(current => ({ ...current, [key]: value })); } : undefined}
        onChange={event => setForm({ ...form, [key]: event.target.value })} /></label>)}
      <label>融资申请日<input readOnly value={submittedDate ?? '未记录'} /></label>
      <label>融资期限（天）<input readOnly value={term !== undefined && term > 0 ? term :
        !submittedDate ? '申请日未记录' : term !== undefined ? '到期日须晚于申请日' : '选择到期日后计算'} /></label>
      <label>币种<span className="required"> *</span><select value={form.currency} onChange={event => setForm({ ...form, currency: event.target.value })}>
        <option value="CNY">CNY · 人民币</option><option value="USD">USD · 美元</option><option value="EUR">EUR · 欧元</option></select></label>
    </div></fieldset>{error && <p role="alert" className="error">{error}，表单内容已保留。</p>}
    <div className="actions"><button type="button" disabled={busy} onClick={close}>取消</button><button className="primary" disabled={busy}>{busy ? '保存中…' : '保存申请'}</button></div></form>
  </Dialog>;
}
const originalExtension = /\.(pdf|docx?|png|jpe?g)$/i;
function AttachmentForm({ app, type, tencentOcr, close, saved }: {
  app: Application; type: DocumentType; tencentOcr: boolean; close: () => void; saved: (attachments: Attachment[]) => void;
}) {
  const [fileName, setFileName] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const isOriginal = originalExtension.test(file?.name ?? '');
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!file || busy) return;
    setBusy(true); setError('');
    try {
      const text = isOriginal ? '' : await file.text().catch(() => { throw Error('文件读取失败，请重新选择文件。'); });
      if (!isOriginal && !text.trim()) throw Error('文本文件没有可用内容。');
      if (new TextEncoder().encode(text).length > maxTextBytes) throw Error(textSizeMessage);
      const fileBase64 = isOriginal ? await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(Error('原件读取失败，请重新选择文件。'));
        reader.readAsDataURL(file);
      }) : undefined;
      const response = await api<{ attachments: Attachment[] }>('/applications/' + encodeURIComponent(app.applicationId) + '/attachments', {
        method: 'POST', body: JSON.stringify({ attachmentId: crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('-'), applicationId: app.applicationId, documentType: type,
          fileName, fileBase64, source: 'manual', extractedText: text, extractedFields: [], extractionStatus: 'pending', demoData: true })
      }); saved(response.attachments);
    } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  };
  return <Dialog title={'添加' + documentTypes.find(([key]) => key === type)?.[1]} close={() => { if (!busy) close(); }}>
    <p className="muted">PDF、PNG、JPG 和 Word 原件最多 5 MB。TXT、MD 文本最多 1 MiB（UTF-8）。</p>
    <form onSubmit={submit}><fieldset disabled={busy}>
      <label>选择本地附件<input type="file" accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.txt,.md" required onChange={event => {
        const input = event.currentTarget, file = input.files?.[0];
        setFile(null); setFileName(''); setError('');
        if (!file) return;
        const binary = originalExtension.test(file.name);
        if ((!binary && !/\.(txt|md)$/i.test(file.name)) || !file.size || file.size > (binary ? 5 * 1024 * 1024 : maxTextBytes)) {
          input.value = ''; setError('文件为空、格式不支持或大小超过限制。'); return;
        }
        setFile(file); setFileName(file.name);
      }} /></label>
      <label>附件名称<input required readOnly={isOriginal} maxLength={255} value={fileName} onChange={event => setFileName(event.target.value)} /></label>
      {isOriginal && <p className="muted">{/\.docx?$/i.test(file?.name ?? '')
        ? 'Word 原件可留档；如需 OCR 识别，请先转为 PDF 后上传。'
        : tencentOcr ? '发起核验时，所选原件将发送至腾讯云 OCR。' : 'OCR 未启用，可上传 TXT 或 MD 文本文件，或启用 OCR 后核验。'}</p>}
    </fieldset>{error && <p role="alert" className="error">{error}</p>}
    <div className="actions"><button type="button" disabled={busy} onClick={close}>取消</button><button className="primary" disabled={busy || !file}>{busy ? '保存中…' : '保存附件'}</button></div></form>
  </Dialog>;
}
const statusTone = { 待人工核验: 'warn', 无需核验: 'ok', 已核验: 'manual' };
type WorkflowStatus = LatestVerification['workflowStatus'];
const workflowTabs: WorkflowStatus[] = ['待人工核验', '无需核验', '已核验'];
export function Workbench() {
  const [apps, setApps] = useState<Application[]>([]), [id, setId] = useState(() => sessionStorage.getItem('v2-selected-app') ?? '');
  const [tencentOcr, setTencentOcr] = useState(false);
  const [deepseek, setDeepseek] = useState(false);
  const [preferredTab, setPreferredTab] = useState<WorkflowStatus>(() =>
    workflowTabs.find(tab => tab === sessionStorage.getItem('v2-workflow-tab')) ?? '待人工核验');
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [edit, setEdit] = useState<'new' | 'edit' | null>(null), [upload, setUpload] = useState<DocumentType | null>(null);
  const [task, setTask] = useState<Task | null>(null);
  const [latest, setLatest] = useState<Record<string, LatestVerification>>({});
  const [loaded, setLoaded] = useState(false);
  const polling = useRef<AbortController | null>(null), navigate = useNavigate();
  const groups: Record<WorkflowStatus, Application[]> = { 待人工核验: [], 无需核验: [], 已核验: [] };
  const resultFor = (key: string) => Object.hasOwn(latest, key) ? latest[key] : undefined;
  for (const app of apps) groups[resultFor(app.applicationId)?.workflowStatus ?? '待人工核验'].push(app);
  const savedSelection = apps.find(app => app.applicationId === id);
  const activeTab = savedSelection ? resultFor(id)?.workflowStatus ?? '待人工核验' : preferredTab;
  const selected = savedSelection ?? groups[activeTab][0];
  const selectedId = selected?.applicationId ?? '';
  const selectedResult = resultFor(selectedId);
  const timing = selected ? applicationTiming(selected) : undefined;
  const tradeTerm = selected?.creditTermDays ?? selected?.metadata?.paymentTermDays;
  const reuseResult = selectedResult && !selectedResult.stale && !selectedResult.canRetryOcr && !['failed', 'cancelled'].includes(selectedResult.status);
  const reload = async () => {
    setLoading(true); setError('');
    try {
      const response = await api<{ applications: Application[]; latestVerifications: Record<string, LatestVerification>; ocrMode?: 'mock' | 'tencent'; llmMode?: 'disabled' | 'deepseek' }>('/applications?include=verification');
      const sorted = sortApplications(response.applications);
      setApps(sorted);
      setLatest(response.latestVerifications ?? {});
      setTencentOcr(response.ocrMode === 'tencent');
      setDeepseek(response.llmMode === 'deepseek');
      setLoaded(true);
    } catch (cause) { setLoaded(false); setError(errorMessage(cause)); } finally { setLoading(false); }
  };
  useEffect(() => { void reload(); return () => polling.current?.abort(); }, []);
  useEffect(() => {
    if (!loaded) return;
    sessionStorage.setItem('v2-selected-app', selectedId);
    sessionStorage.setItem('v2-workflow-tab', activeTab);
  }, [loaded, selectedId, activeTab]);
  const selectTab = (tab: WorkflowStatus) => {
    setPreferredTab(tab); setId(groups[tab][0]?.applicationId ?? '');
    setTask(null); setNotice('');
  };
  const run = async () => {
    if (!selected) return;
    setBusy(true); setError(''); setTask(null); setNotice('');
    const controller = new AbortController(); polling.current = controller;
    try {
      const response = await api<{ taskId: string }>('/verification?async=1', { method: 'POST', body: JSON.stringify({ applicationId: selectedId }), signal: controller.signal });
      setLatest(current => ({ ...current, [selectedId]: { taskId: response.taskId, status: 'running', stale: false, needsManualReview: false, workflowStatus: '待人工核验' } }));
      while (!controller.signal.aborted) {
        const current = await api<Task>('/verification/' + response.taskId, { signal: controller.signal }); setTask(current);
        if (!['pending', 'running'].includes(current.status)) { navigate('/case/' + current.taskId); break; }
        await new Promise<void>(resolve => {
          const done = () => { clearTimeout(timer); controller.signal.removeEventListener('abort', done); resolve(); };
          const timer = setTimeout(done, 350); controller.signal.addEventListener('abort', done, { once: true });
        });
      }
    } catch (cause) { if (!controller.signal.aborted) setError(errorMessage(cause) + '。可重试，已保存的任务也可从列表打开。'); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  };
  const replace = (application: Application) => {
    setId(application.applicationId);
    setEdit(null);
    setNotice('申请已保存。');
    void reload();
  };
  return <main className="workbench">
    <aside><div className="section-title"><h2>融资申请 <small>{apps.length} 笔</small></h2><button disabled={busy} onClick={() => setEdit('new')}>新增申请</button></div>
      <div className="workflow-tabs" role="tablist" aria-label="按核验状态查看融资申请">{workflowTabs.map((tab, index) =>
        <button key={tab} type="button" role="tab" id={'workflow-tab-' + index} aria-controls="workflow-list"
          aria-selected={activeTab === tab} tabIndex={activeTab === tab ? 0 : -1} disabled={busy || !loaded}
          onClick={() => { if (activeTab !== tab) selectTab(tab); }}
          onKeyDown={event => {
            const nextIndex = { ArrowRight: (index + 1) % workflowTabs.length, ArrowLeft: (index + workflowTabs.length - 1) % workflowTabs.length,
              Home: 0, End: workflowTabs.length - 1 }[event.key];
            if (nextIndex === undefined) return;
            event.preventDefault(); selectTab(workflowTabs[nextIndex]); document.getElementById('workflow-tab-' + nextIndex)?.focus();
          }}>{tab}<span>{loaded ? groups[tab].length : '—'}</span></button>)}</div>
      {loading && !apps.length && <p className="empty">正在读取申请…</p>}
      <div className="application-list" role="tabpanel" id="workflow-list" aria-labelledby={'workflow-tab-' + workflowTabs.indexOf(activeTab)}>
        {loaded && groups[activeTab].length === 0 && <p className="empty">暂无{activeTab}的申请</p>}
        {groups[activeTab].map(app => <button key={app.applicationId} disabled={busy} className={'app ' + (selectedId === app.applicationId ? 'sel' : '')}
        aria-pressed={selectedId === app.applicationId} onClick={() => { setId(app.applicationId); setTask(null); setNotice(''); }}>
        <div className="app-line"><b>{app.applicationId}</b><span className="task-label">{applicationSourceLabel(app)}</span></div>
        <div className="app-line"><strong>{app.financingEnterpriseName ?? app.applicantName}</strong>
          {loaded && <b className={'workflow-badge badge ' + statusTone[activeTab]}>{activeTab}</b>}</div>
        <span>申请日 {shownApplicationDate(app) ?? '未记录'}</span>
        <span>上一手：{app.upstreamEnterpriseName ?? '待录入'}</span><span>核心：{app.coreEnterpriseName ?? app.trade.buyerName}</span>
        <div className="app-line"><b>{money(app.financingAmount, app.currency)}</b><span>到期 {app.financeMaturityDate ?? '待录入'}</span></div>
      </button>)}</div>
    </aside>
    <section className="panel"><DemoLabel tencentOcr={tencentOcr} deepseek={deepseek} workbench />
      {error && <div role="alert" className="error">{error} <button disabled={busy} onClick={() => void reload()}>重新读取申请</button></div>}
      {notice && <p role="status" className="success">{notice}</p>}
      {selected ? <><div className="head"><div><p>融资申请 · {selected.applicationId}</p><h1>{selected.financingEnterpriseName ?? selected.applicantName}</h1>
        <p>贸易背景资料核验</p></div><div className="actions">
        <button disabled={busy || loading || !loaded} onClick={() => setEdit('edit')}>编辑申请</button>
        <button className="primary" disabled={busy || loading || !loaded} onClick={() => {
          if (reuseResult && selectedResult) navigate('/case/' + selectedResult.taskId);
          else void run();
        }}>{busy ? '核验中…' : selectedResult?.canRetryOcr ? '重新核验' : !selectedResult || selectedResult.workflowStatus === '待人工核验' ? '核验' : '查看核验结果'}</button></div></div>
        <dl className="application-facts"><div><dt>融资金额</dt><dd>{money(selected.financingAmount, selected.currency)}</dd></div>
          <div><dt>融资申请日</dt><dd>{timing?.date ?? '未记录'}</dd></div>
          <div><dt>融资到期日</dt><dd>{selected.financeMaturityDate ?? '待录入'}</dd></div>
          <div><dt>融资期限（天）</dt><dd>{timing?.days ?? '—'}</dd></div>
          <div><dt>上一手企业</dt><dd>{selected.upstreamEnterpriseName ?? '待录入'}</dd></div><div><dt>核心企业</dt><dd>{selected.coreEnterpriseName ?? selected.trade.buyerName}</dd></div>
          <div><dt>贸易账期（天）</dt><dd>{typeof tradeTerm === 'number' ? tradeTerm : '—'}</dd></div>
          <div><dt>货物描述</dt><dd>{selected.goodsDescription ?? selected.trade.goodsDescription}</dd></div></dl>
        {(busy || (loaded && !selectedResult)) && <Progress stages={task?.execution?.stageResults ?? []} running={busy} />}
        <section className="attachments"><div className="section-title"><h2>贸易背景附件</h2><span className="muted">{selected.attachments?.length ?? 0} 份资料</span></div>
          <p className="muted">{tencentOcr ? 'PDF 和图片在核验时使用腾讯云 OCR，识别内容可在核验结果中查看。模拟数据使用预置识别结果。'
            : '支持 PDF、图片、Word 原件及 TXT、MD 文本。模拟数据使用预置识别结果。'}</p>
          {documentTypes.map(([type, label]) => <div className="attachment-group" key={type}><div className="section-title"><h3>{label}</h3><button disabled={busy || loading || !loaded} onClick={() => setUpload(type)}>添加{label}</button></div>
            {selected.attachments?.some(attachment => attachment.documentType === type) ? <ul>{selected.attachments.filter(attachment => attachment.documentType === type).map(attachment =>
              <li key={attachment.attachmentId}><div>{attachment.originalFile ? <a download href={originalFileUrl(attachment)}>{attachment.fileName}</a> : <span>{attachment.fileName}</span>}</div></li>)}</ul> : <p className="muted">未提供</p>}</div>)}
        </section>
      </> : loaded && <div className="empty"><h2>{apps.length ? '当前分类没有融资申请' : '暂无融资申请'}</h2>
        {!apps.length && <button className="primary" onClick={() => setEdit('new')}>录入申请</button>}</div>}
    </section>
    {edit && <ApplicationForm existing={edit === 'edit' ? selected : undefined} saved={replace} close={() => setEdit(null)} />}
    {upload && selected && <AttachmentForm app={selected} type={upload} tencentOcr={tencentOcr} close={() => setUpload(null)} saved={() => {
      setUpload(null); setNotice('附件已保存。'); void reload();
    }} />}
  </main>;
}
