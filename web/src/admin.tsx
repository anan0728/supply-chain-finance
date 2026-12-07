import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, DemoLabel, errorMessage } from './shared';
import type { EvalCase, EvalScope } from '../../server/src/contracts';
import { EvalCasePicker } from './eval-case-picker';

function ConfiguredRuntimeLabel() {
  const [modes, setModes] = useState<{ ocrMode?: string; llmMode?: string } | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    api<{ ocrMode?: string; llmMode?: string }>('/applications', { signal: controller.signal })
      .then(setModes)
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, []);
  if (!modes) return <p className="demo-label" role="status">{error ? '无法读取系统配置' : '正在读取系统配置…'}</p>;
  return <DemoLabel verification tencentOcr={modes.ocrMode === 'tencent'} deepseek={modes.llmMode === 'deepseek'} />;
}

type Sample = { sampleId: string; status: string; taskId?: string; difference?: string; error?: string; failedVerificationItems?: string[] };
type EvalTask = { evalTaskId: string; status: string; sampleResults: Sample[]; summary?: { total: number; completed: number; failed: number; metrics: Record<string, number> };
  evaluation?: { sampleScope?: EvalScope; sampleIds?: string[]; baselineDecision: string; baselineEvalTaskId?: string; datasetVersion: string; metricDefinitions?: Record<string, string> } };
const metricNames: Array<[string, string]> = [['字段抽取准确率', 'fieldExtractionAccuracy'], ['核验项一致率', 'itemAgreementRate'],
  ['异常召回率', 'crossVerificationRecall'], ['误报率', 'falsePositiveRate'], ['无证据结论占比', 'noEvidenceConclusionRate'], ['工具失败率', 'toolFailureRate']];
export function EvalPage() {
  const [task, setTask] = useState<EvalTask | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [cases, setCases] = useState<EvalCase[] | null>(null), [catalogError, setCatalogError] = useState(''), [refresh, setRefresh] = useState(0);
  const [scope, setScope] = useState<EvalScope>('all'), [selected, setSelected] = useState<string[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    setCatalogError('');
    api<{ cases: EvalCase[] }>('/eval/cases', { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setCases(data.cases); })
      .catch(cause => { if (!controller.signal.aborted) setCatalogError(errorMessage(cause)); });
    return () => controller.abort();
  }, [refresh]);
  const execute = async () => {
    if (busy || (scope === 'selected' && !selected.length)) return;
    setBusy(true); setError('');
    try {
      const created = await api<{ evalTaskId: string }>('/eval', { method: 'POST', body: JSON.stringify({
        name: 'V2 离线评测', datasetRef: 'data/cases/standard_answers.json',
        configuration: { promptVersion: 'prompt_v0.4', rulesVersion: 'rules_v0.3', sampleScope: scope,
          ...(scope === 'selected' ? { sampleIds: selected } : {}) }
      }) });
      const result = await api<EvalTask>('/eval/' + created.evalTaskId);
      setTask(result);
      setRefresh(value => value + 1);
    } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  };
  const failed = task?.sampleResults.filter(sample => sample.status === 'failed' || sample.failedVerificationItems?.length) ?? [];
  const table = (samples: Sample[]) => <div className="table-scroll"><table><caption className="sr-only">逐样本评测结果</caption><thead><tr><th>样本编号</th><th>执行状态</th><th>核验差异</th><th>关联核验任务</th></tr></thead>
    <tbody>{samples.map(sample => <tr key={sample.sampleId}><td>{sample.sampleId}</td><td>{sample.status === 'completed' ? '已完成' : sample.status === 'failed' ? '执行失败' : sample.status}</td>
      <td>{sample.difference ?? sample.error ?? '—'}{sample.failedVerificationItems?.length ? <small>{sample.failedVerificationItems.join('、')}</small> : null}</td>
      <td>{sample.taskId ? <Link to={'/case/' + sample.taskId}>查看证据链</Link> : '暂无关联任务'}</td></tr>)}</tbody></table></div>;
  const runIds = task?.evaluation?.sampleIds ?? task?.sampleResults.map(sample => sample.sampleId) ?? [];
  const runScope = task?.evaluation?.sampleScope === 'all' ? '全部案例' : task?.evaluation?.sampleScope === 'selected' ? '部分案例' : '已记录案例';
  return <main className="admin"><ConfiguredRuntimeLabel /><div className="pagehead"><div><p>离线评测管理</p><h1>版本冻结与评测结果</h1><small>系统当前配置见上方。离线评测使用本地合成样本、模拟识别和模拟工具，腾讯云 OCR 与 DeepSeek 不参与评测。</small></div>
    <div className="selectors"><label>Prompt 版本<select aria-label="Prompt 版本" disabled={busy}><option>prompt_v0.4</option></select></label>
      <label>规则版本<select aria-label="规则版本" disabled={busy}><option>rules_v0.3</option></select></label></div></div>
    {catalogError && <p role="alert" className="error">读取案例列表失败。{catalogError}<button onClick={() => setRefresh(value => value + 1)}>重新读取</button></p>}
    {cases ? <EvalCasePicker cases={cases} scope={scope} onScope={setScope} selected={selected} onSelection={setSelected} busy={busy} onRun={() => void execute()} />
      : !catalogError && <p role="status">正在读取评测案例…</p>}
    {error && <div role="alert" className="error">{error}</div>}
    {busy && <p role="status" className="pending">正在运行本地离线评测{task ? '，下方保留上次运行结果' : ''}。</p>}
    {!task && !busy && <p className="pending">当前浏览器会话尚未运行评测，指标将在实际完成后展示。</p>}
    {task && <><div className="eval-status">评测任务 {task.evalTaskId}<p>本次范围：{runScope} · {runIds.length} 笔</p>
      <details><summary>查看本次案例编号</summary><p>{runIds.join('、')}</p></details>
      <p>{task.status !== 'completed' ? '存在执行失败' : failed.length ? '执行完成，存在标准答案差异' : '执行完成，与标准答案一致'} · {task.summary?.completed ?? 0} / {task.summary?.total ?? 0} 个样本完成</p></div>
      <div className="metric-grid">{metricNames.map(([name, key]) => <div key={key}><small>{name}</small><b>{typeof task.summary?.metrics[key] === 'number' ? (task.summary.metrics[key] * 100).toFixed(1) + '%' : '暂无指标'}</b></div>)}</div>
      <div className="baseline">{task.evaluation?.baselineDecision === 'established' ? '已建立首次成功基线。' : task.evaluation?.baselineDecision === 'compared' ? '已比较内容与样本集合兼容的成功基线：' + task.evaluation.baselineEvalTaskId : '暂无可比较基线。'}<p>数据集：{task.evaluation?.datasetVersion ?? '历史记录未注明'}</p></div>
      <details className="metric-definitions"><summary>查看指标定义与演示边界</summary><dl>{metricNames.map(([name, key]) => <div key={key}><dt>{name}</dt><dd>{task.evaluation?.metricDefinitions?.[key] ?? '此历史任务未记录指标定义。'}</dd></div>)}</dl><p>指标仅描述本地合成样本与预先编写的标准答案之间的一致性。</p></details>
      <h2>本次失败样本</h2>{failed.length ? table(failed) : <p className="empty">本次运行没有失败或答案不一致的样本。</p>}
      <details><summary>查看本次全部 {task.sampleResults.length} 笔结果</summary>{table(task.sampleResults)}</details>
    </>}
  </main>;
}
type Artifact = { id: string; path: string; download: string };
export function Artifacts() {
  const [files, setFiles] = useState<Artifact[]>([]), [loading, setLoading] = useState(true), [error, setError] = useState(''), [copied, setCopied] = useState(false), [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError('');
    api<{ files: Artifact[] }>('/artifacts', { signal: controller.signal }).then(response => setFiles(response.files))
      .catch(cause => { if (!controller.signal.aborted) setError(errorMessage(cause)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [retry]);
  const copy = async () => {
    try { await navigator.clipboard.writeText('npm run eval:run --workspace server -- --version prompt_v0.4 --rules rules_v0.3'); setCopied(true); }
    catch { setError('无法访问剪贴板，可从下方手动复制命令。'); }
  };
  return <main className="admin"><ConfiguredRuntimeLabel /><div className="pagehead"><div><p>离线交付物</p><h1>评测脚本与必要依赖</h1><small>系统当前配置见上方。离线评测包使用 13 笔合成样本、模拟识别和工具数据。</small></div>
    <button className="primary" onClick={() => void copy()}>{copied ? '已复制命令' : '复制评测命令'}</button></div>
    <pre>npm run eval:run --workspace server -- --version prompt_v0.4 --rules rules_v0.3</pre>
    <p className="artifact-note">执行 <code>npm run eval:bundle --workspace server</code> 更新离线包，再复制 artifacts/offline-eval 到目标目录，并按包内 README 安装依赖。评测运行不需要 LLM Key 或外部服务。</p>
    {error && <p role="alert" className="error">{error}<button onClick={() => setRetry(current => current + 1)}>重新读取清单</button></p>}
    {loading ? <p role="status">正在读取交付物清单…</p> : files.length ? <div className="artifact-list">{files.map(file => <div key={file.id}><b>{file.path}</b><a href={file.download}>下载文件</a></div>)}</div> : !error && <p className="empty">暂无交付物。</p>}
    <details><summary>交付物范围</summary><p>包含评测入口、固定 FSM、OCR/结构化提取适配层、Mock MCP、规则检索、13 笔申请及标准答案、OCR/MCP 数据和版本配置。完整文件依赖以包内 manifest.json 为准。</p></details>
  </main>;
}
