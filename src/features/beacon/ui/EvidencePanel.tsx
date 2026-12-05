import { useMemo, useState } from 'react';
import { ClipboardList, Download, FileQuestion, LifeBuoy, Waves, CheckCircle2 } from 'lucide-react';
import { clock, location } from '../../../shared/format';
import { EVIDENCE_META, evidenceOf } from '../model/physics';
import type { MissionLog, SlotId } from '../model/mission';
import type { BeaconMissionApi } from './useBeaconMission';
import { SLOT_COLOR } from './BeaconChart';

type Filter = 'all' | 'surfaced' | 'trapped' | 'insufficient';

const KIND_COLOR: Record<MissionLog['kind'], string> = {
  system: '#7fa6ad', release: '#96eed4', jettison: '#b9a7e8', surface: '#86ffd9',
  trap: '#f1c589', ridge: '#e88a7a', bottom: '#e88a7a', measure: '#9fc7d6',
  plan: '#f5c584', ship: '#f5c584', recover: '#86ffd9',
};

function matches(log: MissionLog, f: Filter): boolean {
  if (f === 'all') return true;
  if (f === 'surfaced') return log.evidence === 'surfaced' || log.kind === 'surface' || log.kind === 'recover';
  if (f === 'trapped') return log.kind === 'trap' || log.evidence === 'trapped';
  return log.evidence === 'insufficient' || log.kind === 'ridge' || log.kind === 'bottom';
}

function LedgerCard({ api, id }: { api: BeaconMissionApi; id: SlotId }) {
  const { state, draftTrajs } = api;
  const slot = state.slots[id];
  const rb = slot.released;
  const color = SLOT_COLOR[id];
  const evClass = rb ? rb.evidence : evidenceOf(draftTrajs[id]);
  const meta = EVIDENCE_META[evClass];
  const traj = rb ? rb.traj : draftTrajs[id];
  return (
    <div className="bc-ledger-card" style={{ borderColor: meta.color + '55' }}>
      <div className="bc-ledger-head">
        <span className="bc-ledger-id" style={{ color }}>信标 {id}</span>
        <span className="bc-ev-badge" style={{ color: meta.color, borderColor: meta.color + '77', background: meta.color + '14' }}>
          {evClass === 'surfaced' && <CheckCircle2 size={12} />}
          {evClass === 'trapped' && <Waves size={12} />}
          {evClass === 'insufficient' && <FileQuestion size={12} />}
          {evClass === 'pending' && <LifeBuoy size={12} />}
          {rb ? meta.label : `预案预测 · ${meta.label}`}
        </span>
      </div>
      <dl className="bc-ledger-dl">
        <dt>投放</dt><dd>{location(traj.config.point.x, traj.config.point.y)} · {traj.config.depth} m{rb ? ` · 锁定 CTD v${rb.surveyVersion}` : ` · 当前 CTD v${state.surveyVersion}`}</dd>
        <dt>脱离档</dt><dd>第一档 {traj.config.d1} m / 第二档 {traj.config.d2} m{rb && rb.traj.events.filter(e => e.kind === 'jettison').length === 2 ? '（均已触发）' : rb ? '（按遥测触发）' : '（待释放）'}</dd>
        {traj.surface && <>
          <dt>出水位置</dt><dd style={{ color: EVIDENCE_META.surfaced.color }}>{location(traj.surface.p.x, traj.surface.p.y)} · {clock(traj.surface.t)}{rb?.recovered ? ` · 已回收 @${clock(rb.recoveryAt ?? 0)}` : ''}</dd>
        </>}
        {evClass === 'trapped' && <>
          <dt>困层证据</dt><dd style={{ color: EVIDENCE_META.trapped.color }}>{traj.bandRange[0]}–{traj.bandRange[1]} m 内升沉 {traj.reversals} 次 · 驻留 {traj.bandDwell} s</dd>
        </>}
        {evClass === 'insufficient' && !traj.surface && <>
          <dt>最后航迹</dt><dd style={{ color: EVIDENCE_META.insufficient.color }}>终态 {traj.outcome} · {location(traj.endPos.x, traj.endPos.y)}</dd>
        </>}
      </dl>
    </div>
  );
}

export function EvidencePanel({ api }: { api: BeaconMissionApi }) {
  const { state, actions } = api;
  const [filter, setFilter] = useState<Filter>('all');
  const logs = useMemo(() => state.logs.filter(l => matches(l, filter)), [state.logs, filter]);
  const counts = useMemo(() => {
    const c = { surfaced: 0, trapped: 0, insufficient: 0, pending: 0 };
    for (const id of ['A', 'B'] as SlotId[]) {
      const rb = state.slots[id].released;
      const cls = rb ? rb.evidence : 'pending';
      if (cls === 'surfaced') c.surfaced++;
      else if (cls === 'trapped') c.trapped++;
      else if (cls === 'insufficient') c.insufficient++;
      else c.pending++;
    }
    return c;
  }, [state.slots]);

  return (
    <section className="panel bc-evidence-panel">
      <header className="panel-head">
        <div><ClipboardList size={17} /><h2>海图证据与任务记录</h2></div>
        <button className="icon" title="下载信标任务 JSON" aria-label="下载信标任务记录" onClick={actions.onExport}><Download size={16} /></button>
      </header>
      <div className="panel-body">
        <div className="bc-ev-counts">
          <span style={{ color: EVIDENCE_META.surfaced.color }}><b>{counts.surfaced}</b> 可证出水</span>
          <span style={{ color: EVIDENCE_META.trapped.color }}><b>{counts.trapped}</b> 可证困层</span>
          <span style={{ color: EVIDENCE_META.insufficient.color }}><b>{counts.insufficient}</b> 证据不足</span>
          {counts.pending > 0 && <span style={{ color: EVIDENCE_META.pending.color }}><b>{counts.pending}</b> 追踪中</span>}
        </div>
        <LedgerCard api={api} id="A" />
        <LedgerCard api={api} id="B" />
        <p className="bc-hint">批次中的其余轨迹为模型推演，其端点在海图上以空心/虚线标记，统一属于「证据不足」的预案；只有已释放信标的遥测与回收记录才能升级为出水或困层的实证。</p>

        <div className="bc-log-filters">
          {([['all', '全部'], ['surfaced', '出水'], ['trapped', '层困'], ['insufficient', '存疑']] as [Filter, string][]).map(([f, label]) => (
            <button key={f} className={filter === f ? 'on' : ''} aria-pressed={filter === f} onClick={() => setFilter(f)}>{label}</button>
          ))}
        </div>
        <ol className="event-list bc-log-list">
          {logs.map(log => (
            <li key={log.id}>
              <time>{clock(log.t)}</time>
              <i className="bc-log-dot" style={{ background: KIND_COLOR[log.kind] }} />
              <span>{log.text}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
