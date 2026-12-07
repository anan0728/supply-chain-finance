import { useEffect, useMemo, useRef, useState } from 'react';
import { maxTextBytes, recognizedText, textRevision, textSizeMessage } from '../../server/src/attachment-text';
import { api, errorMessage, originalFileUrl, type Attachment } from './shared';

const sourceLabels = { mock_ocr: '模拟识别', future_ocr_api: 'OCR 接口', tencent_ocr: '腾讯云 OCR', manual: '人工录入', manual_correction: '人工校对' };
export function bodyLabel(file: Attachment, snapshot = false) {
  if (snapshot && !file.textRevision) return '历史快照 · 版本未记录';
  const revision = textRevision(file);
  return 'V' + revision.version + ' · ' + sourceLabels[revision.source];
}

type Props = { file: Attachment; initialQuery?: string; close: () => void; saved?: (changed: boolean) => void };
export function AttachmentReader({ file, initialQuery = '', close, saved }: Props) {
  const dialog = useRef<HTMLDialogElement>(null), found = useRef<HTMLElement>(null), editor = useRef<HTMLTextAreaElement>(null);
  const [tab, setTab] = useState<'working' | 'raw'>('working'), [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(file.extractedText), [operator, setOperator] = useState('');
  const [maximized, setMaximized] = useState(false), [confirmClose, setConfirmClose] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [query, setQuery] = useState(initialQuery), [index, setIndex] = useState(0);
  const raw = recognizedText(file), text = tab === 'raw' ? raw : draft;
  const isEditor = editing && tab === 'working', dirty = draft !== file.extractedText, revision = textRevision(file);
  const matches = useMemo(() => {
    const offsets: number[] = [];
    if (query.length) {
      let position = text.indexOf(query);
      while (position >= 0) { offsets.push(position); position = text.indexOf(query, position + query.length); }
    }
    return offsets;
  }, [query, text]);
  const active = Math.min(index, matches.length - 1), offset = matches[active];
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => { found.current?.scrollIntoView({ block: 'center' }); }, [offset, query, tab, isEditor]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const requestClose = () => { if (!busy) { if (dirty) setConfirmClose(true); else close(); } };
  const jump = (step: number) => {
    const target = (active + step + matches.length) % matches.length;
    setIndex(target);
    if (isEditor && editor.current) {
      editor.current.focus(); editor.current.setSelectionRange(matches[target], matches[target] + query.length);
    }
  };
  const save = async () => {
    if (!saved || busy) return;
    if (!dirty) { saved(false); return; }
    if (new TextEncoder().encode(draft).length > maxTextBytes) { setError(textSizeMessage); return; }
    setBusy(true); setError('');
    try {
      const url = '/applications/' + encodeURIComponent(file.applicationId) + '/attachments/' + encodeURIComponent(file.attachmentId) + '/text';
      const response = await api<{ changed: boolean }>(url, { method: 'PUT', body: JSON.stringify({
        text: draft, expectedVersion: revision.version, operator: operator.trim() || undefined
      }) });
      saved(response.changed);
    } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  };
  return <dialog className={'body-reader' + (maximized ? ' maximized' : '')} ref={dialog} aria-labelledby="body-reader-title"
    onCancel={event => { event.preventDefault(); requestClose(); }}>
    <div className="reader-head"><div><h2 id="body-reader-title">{file.fileName}</h2>
      <small>{saved ? '附件正文' : '本次核验快照'} · {bodyLabel(file, !saved)}
        {revision.source === 'manual_correction' && ' · 初始来源 ' + sourceLabels[file.source]}
        {revision.updatedAt && ' · ' + new Date(revision.updatedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}
        {revision.updatedBy && ' · 校对人 ' + revision.updatedBy}</small></div>
      <div className="actions">{file.originalFile && <a href={originalFileUrl(file)} download>下载原件</a>}
        <button className="maximize-reader" aria-pressed={maximized} onClick={() => setMaximized(!maximized)}>{maximized ? '还原窗口' : '最大化'}</button>
        <button disabled={busy} onClick={requestClose}>关闭</button></div></div>
    <div className="reader-tabs" role="group" aria-label="正文类型">
      <button aria-pressed={tab === 'working'} onClick={() => { setTab('working'); setIndex(0); }}>核验用正文{dirty ? '（未保存）' : ''}</button>
      <button aria-pressed={tab === 'raw'} onClick={() => { setTab('raw'); setIndex(0); }}>识别原文（只读）</button>
    </div>
    <div className="reader-find"><input aria-label="查找正文关键词" type="search" placeholder="查找关键词" value={query}
      onChange={event => { setQuery(event.target.value); setIndex(0); }} onKeyDown={event => {
        if (event.key === 'Enter' && matches.length) { event.preventDefault(); jump(event.shiftKey ? -1 : 1); }
      }} />
      {query && <small role="status">{matches.length ? (active + 1) + ' / ' + matches.length : '无匹配'}</small>}
      <button disabled={!matches.length} onClick={() => jump(-1)}>上一个</button><button disabled={!matches.length} onClick={() => jump(1)}>下一个</button>
    </div>
    {isEditor ? <textarea className="body-editor" aria-label="编辑核验用正文" ref={editor} value={draft} disabled={busy}
      onChange={event => { setDraft(event.target.value); setError(''); }} />
      : <div className="body-content" tabIndex={0} aria-label={tab === 'raw' ? '识别原文内容' : '核验用正文内容'}>{!text
        ? <span className="muted">{tab === 'raw' ? '暂无识别原文' : '暂无核验用正文'}</span>
        : offset === undefined ? text : <>{text.slice(0, offset)}<mark ref={found}>{text.slice(offset, offset + query.length)}</mark>{text.slice(offset + query.length)}</>}</div>}
    {error && <p role="alert" className="error">{error}</p>}
    {confirmClose ? <div className="reader-foot discard" role="alert"><strong>正文尚未保存，要放弃修改吗？</strong><div className="actions">
      <button onClick={() => setConfirmClose(false)}>继续编辑</button><button onClick={close}>放弃修改并关闭</button></div></div>
      : <div className="reader-foot">
        {saved && editing ? <label>校对人（可选）<input value={operator} maxLength={100} onChange={event => setOperator(event.target.value)} /></label>
          : <small>{tab === 'raw' ? '识别原文只读' : (saved ? '当前保存的核验用正文' : '任务执行时保存的核验用正文')}</small>}
        <div className="actions">{saved && editing && <><button disabled={busy} onClick={requestClose}>取消</button>
          <button className="primary" disabled={busy} onClick={() => void save()}>{busy ? '保存中…' : '保存正文'}</button></>}
          {saved && !editing && <button className="primary" onClick={() => { setTab('working'); setEditing(true); }}>编辑正文</button>}</div>
      </div>}
  </dialog>;
}
