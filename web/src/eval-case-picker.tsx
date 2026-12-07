import { useState } from 'react';
import type { EvalCase, EvalOutcome, EvalScope } from '../../server/src/contracts';
import { Badge, statuses } from './shared';
import './eval-case-picker.css';

const outcomes: EvalOutcome[] = ['与答案一致', '存在差异', '执行失败', '未评测'];
const emptyFilters = { query: '', topic: '', status: '', last: '' };
type Props = {
  cases: EvalCase[]; scope: EvalScope; onScope: (scope: EvalScope) => void;
  selected: string[]; onSelection: (ids: string[]) => void; busy: boolean; onRun: () => void;
};
export function EvalCasePicker({ cases, scope, onScope, selected, onSelection, busy, onRun }: Props) {
  const [filters, setFilters] = useState<typeof emptyFilters | null>(emptyFilters);
  const { query, topic, status, last } = filters ?? emptyFilters;
  const changeFilter = (key: keyof typeof emptyFilters, value: string) => {
    setFilters(current => ({ ...(current ?? emptyFilters), [key]: value }));
  };
  const topics = [...new Set(cases.flatMap(sample => sample.focus.map(check => check.topic)))];
  const keyword = query.trim().toLowerCase();
  const visible = filters ? cases.filter(sample =>
    sample.focus.some(check => (!topic || check.topic === topic) && (!status || check.status === status)) &&
    (!last || sample.lastResult === last) &&
    [sample.applicationId, sample.scenarioName, sample.description, ...sample.focus.map(check => check.topic)]
      .some(text => text.toLowerCase().includes(keyword))) : [];
  const count = scope === 'all' ? cases.length : selected.length;
  return <section className="eval-picker" aria-label="评测案例选择">
    <fieldset disabled={busy}>
      <legend>本次评测范围</legend>
      <div className="scope-options">{([['all', '全部案例'], ['selected', '部分案例']] as const).map(([value, label]) =>
        <label key={value}><input type="radio" name="eval-scope" value={value} checked={scope === value} onChange={() => onScope(value)} />{label}</label>)}</div>
      {scope === 'selected' && <>
        <div className="eval-filters">
          <label>编号或关键词<input type="search" placeholder="搜索案例" value={query} onChange={e => changeFilter('query', e.target.value)} /></label>
          <label>业务主题<select value={topic} onChange={e => changeFilter('topic', e.target.value)}><option value="">全部主题</option>{topics.map(v => <option key={v}>{v}</option>)}</select></label>
          <label>预期核验状态<select value={status} onChange={e => changeFilter('status', e.target.value)}><option value="">全部状态</option>{statuses.map(v => <option key={v}>{v}</option>)}</select></label>
          <label>上次评测结果<select value={last} onChange={e => changeFilter('last', e.target.value)}><option value="">全部结果</option>{outcomes.map(v => <option key={v}>{v}</option>)}</select></label>
        </div>
        <p className="muted">预期核验状态来自各主题对应的标准答案。上次评测结果反映该案例最近一次执行是否成功、是否与答案一致。</p>
        <div className="selection-tools"><span>筛选结果 {visible.length} 笔</span>
          <button type="button" disabled={!visible.some(s => !selected.includes(s.applicationId))}
            onClick={() => onSelection([...new Set([...selected, ...visible.map(s => s.applicationId)])])}>全选当前筛选结果</button>
          <button type="button" disabled={!filters} onClick={() => { onSelection([]); setFilters(null); }}>清空已选</button>
          {!filters && <button type="button" onClick={() => setFilters(emptyFilters)}>显示全部案例</button>}
        </div>
        {visible.length ? <div className="table-scroll"><table><caption className="sr-only">可选评测案例</caption>
          <thead><tr><th>申请编号</th><th>场景名称</th><th>业务主题 / 预期核验状态</th><th>上次评测结果</th></tr></thead>
          <tbody>{visible.map(sample => <tr key={sample.applicationId}>
            <td><label className="eval-case-id"><input type="checkbox" checked={selected.includes(sample.applicationId)}
              onChange={e => onSelection(e.target.checked ? [...selected, sample.applicationId] : selected.filter(id => id !== sample.applicationId))} />{sample.applicationId}</label></td>
            <td>{sample.scenarioName}</td>
            <td>{sample.focus.map(check => <div className="eval-focus" key={check.topic}><span>{check.topic}</span><Badge status={check.status} /></div>)}</td>
            <td>{sample.lastResult}</td>
          </tr>)}</tbody></table></div> : <p className="empty">{filters ? '没有符合筛选条件的案例。' : '筛选结果已清空。可重新筛选或显示全部案例。'}</p>}
      </>}
    </fieldset>
    <div className="eval-run"><strong aria-live="polite">{scope === 'all' ? '将运行全部' : '已选'} {count} 笔{scope === 'selected' && !count ? '，请至少选择一笔案例' : ''}</strong>
      <button className="primary" disabled={busy || !count} onClick={onRun}>{busy ? '评测执行中…' : '运行评测'}</button>
    </div>
  </section>;
}
