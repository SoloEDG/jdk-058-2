import { Anchor, Play, Radio, RotateCcw, Settings2 } from 'lucide-react';
import { location } from '../../../shared/format';
import { CTD_STATIONS } from '../model/ctd';
import { EVIDENCE_META, HARDWARE, type Trajectory } from '../model/physics';
import { PRESETS, type PresetId } from '../model/batch';
import { seabed } from '../../terrain/model/field';
import type { BeaconMissionApi } from './useBeaconMission';
import { SLOT_COLOR } from './BeaconChart';
import type { SlotId, SlotStages } from '../model/mission';

export type PickMode = 'release' | 'measure' | null;

function fateText(traj: Trajectory): { text: string; tone: string } {
  if (traj.surface) {
    const osc = traj.reversals >= 3 ? ` · 跃层升沉 ${traj.reversals} 次后穿出` : '';
    return { text: `预测出水 · ${Math.round(traj.surface.t)}s · ${location(traj.surface.p.x, traj.surface.p.y)}${osc}`, tone: EVIDENCE_META.surfaced.color };
  }
  if (traj.classKind === 'trapped-layer' || (traj.outcome === 'out-of-area' && traj.reversals >= 3)) {
    return { text: `预测层内反复升沉 ${traj.reversals} 次 · 驻留 ${traj.bandDwell}s · 带内 ${traj.bandRange[0]}–${traj.bandRange[1]}m`, tone: EVIDENCE_META.trapped.color };
  }
  if (traj.outcome === 'ridge') return { text: `预测被横流带入海脊 · ${Math.round(traj.duration)}s 止于脊缘`, tone: EVIDENCE_META.insufficient.color };
  if (traj.outcome === 'bottom') return { text: '预测配重过重 · 沉底', tone: EVIDENCE_META.insufficient.color };
  return { text: `推演 ${Math.round(traj.duration)}s 未决 · ${traj.classKind}`, tone: '#9bbbbf' };
}

function StageSlider({ label, value, min, max, color, disabled, onChange }: {
  label: string; value: number; min: number; max: number; color: string; disabled?: boolean; onChange: (v: number) => void;
}) {
  return (
    <label className="bc-stage">
      <span><i style={{ background: color }} />{label} <strong>{value} m</strong><em>≈{Math.round(value * 1.006)} dbar</em></span>
      <input type="range" min={min} max={max} step={5} value={Math.min(value, max)} disabled={disabled}
        style={{ accentColor: color }}
        onChange={e => onChange(+e.target.value)} />
    </label>
  );
}

function SlotCard({ api, id }: { api: BeaconMissionApi; id: SlotId }) {
  const { state, draftTrajs, actions } = api;
  const slot = state.slots[id];
  const color = SLOT_COLOR[id];
  const rb = slot.released;
  const traj = rb ? rb.traj : draftTrajs[id];
  const fate = fateText(traj);
  const depth = state.release.depth;
  const d1Max = Math.max(120, depth - 20);
  const stages: SlotStages = rb ? { d1: rb.config.d1, d2: rb.config.d2 } : slot.stages;
  const evidence = rb ? rb.evidence : null;
  const statusText = rb
    ? rb.recovered ? '已回收' : EVIDENCE_META[evidence ?? 'pending'].short
    : '待释放';
  const statusColor = rb ? EVIDENCE_META[evidence ?? 'pending'].color : color;

  return (
    <div className={`bc-slot ${rb ? 'released' : ''}`} style={{ ['--slot' as string]: color }}>
      <div className="bc-slot-head">
        <div><Radio size={16} /><strong>信标 {id}</strong><span className="bc-slot-status" style={{ color: statusColor, borderColor: statusColor + '66' }}>{statusText}</span></div>
        {rb && <span className="bc-lock">锁定 CTD v{rb.surveyVersion} · {rb.config.depth}m</span>}
      </div>
      <div className="bc-fate" style={{ color: fate.tone }}>{rb ? `实测轨迹：${fate.text}` : `方案推演：${fate.text}`}</div>
      <div className="bc-bladder">
        软浮囊（玻意耳压缩）：释放深度 {((traj.samples[0]?.bladder ?? HARDWARE.bladderV0) * 1000).toFixed(3)} L
        → 海面 {(HARDWARE.bladderV0 * 1000).toFixed(2)} L · 压力下压缩约
        {' '}{(HARDWARE.bladderV0 / (traj.samples[0]?.bladder ?? HARDWARE.bladderV0)).toFixed(0)}×
      </div>
      <div className="bc-stages">
        <StageSlider label="第一脱离档（深·先触发）" value={stages.d1} min={120} max={d1Max} color={color} disabled={!!rb}
          onChange={v => actions.onStages(id, { ...stages, d1: v, d2: Math.min(stages.d2, v - 10) })} />
        <StageSlider label="第二脱离档（浅·后触发）" value={stages.d2} min={30} max={Math.max(40, stages.d1 - 10)} color={color} disabled={!!rb}
          onChange={v => actions.onStages(id, { ...stages, d2: v })} />
      </div>
      {!rb ? (
        <button className="action bc-release-one" style={{ borderColor: color + '99', color }} onClick={() => actions.onRelease(id)}>
          <Play size={14} /> 在选定深度释放信标 {id}
        </button>
      ) : (
        <div className="bc-released-note">
          {rb.recovered ? `回收完成 @ ${Math.round(rb.recoveryAt ?? 0)}s` : `已释放 @ 任务时钟 ${Math.round(rb.releaseT)}s · 按真实释放条件推进`}
        </div>
      )}
    </div>
  );
}

export function ReleasePanel({ api, pickMode, onArm }: { api: BeaconMissionApi; pickMode: PickMode; onArm: (m: PickMode) => void }) {
  const { state, actions } = api;
  const p = state.release.point;
  const bottom = Math.round(seabed(p));
  const anyReleased = (['A', 'B'] as SlotId[]).some(id => state.slots[id].released);

  return (
    <section className="panel bc-release-panel">
      <header className="panel-head">
        <div><Anchor size={17} /><h2>投放设定与脱离档</h2></div>
        <span className="instrument">同载重 · 双压力档 · 不可逆</span>
      </header>
      <div className="panel-body">
        <div className="bc-release-common">
          <div className="bc-field-row">
            <label>释放点 <strong>{location(p.x, p.y)}</strong><small>当地海底 {bottom} m</small></label>
            <button className={`icon bc-pick-btn ${pickMode === 'release' ? 'armed' : ''}`} onClick={() => onArm(pickMode === 'release' ? null : 'release')}>
              <Settings2 size={15} /> {pickMode === 'release' ? '点击海图定点中…' : '海图选点'}
            </button>
          </div>
          <div className="bc-station-chips">
            {CTD_STATIONS.map(st => (
              <button key={st.id} className={p.x === st.point.x && p.y === st.point.y ? 'on' : ''}
                disabled={anyReleased}
                title={st.note}
                onClick={() => actions.onReleasePoint({ ...st.point })}>{st.name}</button>
            ))}
          </div>
          <label className="bc-stage bc-depth">
            <span>选定释放深度 <strong>{state.release.depth} m</strong><em>压力 ≈ {Math.round(state.release.depth * 1.006)} dbar</em></span>
            <input type="range" min={120} max={1400} step={10} value={state.release.depth} disabled={anyReleased}
              style={{ accentColor: '#96eed4' }} onChange={e => actions.onReleaseDepth(+e.target.value)} />
          </label>
        </div>

        <div className="bc-preset-row">
          <span>预置方案</span>
          {PRESETS.map((pr: { id: PresetId; name: string }) => (
            <button key={pr.id} className="bc-preset-btn" disabled={anyReleased} title={PRESETS.find(x => x.id === pr.id)?.description}
              onClick={() => actions.onPreset(pr.id)}>{pr.name}</button>
          ))}
        </div>

        <SlotCard api={api} id="A" />
        <SlotCard api={api} id="B" />

        <button className="action full bc-release-both" disabled={!!(state.slots.A.released && state.slots.B.released)}
          onClick={actions.onReleaseBoth}>
          <Play size={15} /> 同时释放 A / B（同一水层变化）
        </button>
        {anyReleased && <p className="bc-hint"><RotateCcw size={12} /> 已释放信标的方案已冻结；调整档位/复测仅影响未释放方案，或用右上「重置任务」重新演练。</p>}
      </div>
    </section>
  );
}
