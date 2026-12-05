import { useMemo, useState } from 'react';
import { Navigation, Pause, Play, RotateCcw, Waves } from 'lucide-react';
import { clock } from '../../../shared/format';
import { useBeaconMission } from './useBeaconMission';
import { BeaconChart, SLOT_COLOR } from './BeaconChart';
import { AscentChart, type AscentSeries } from './AscentChart';
import { ReleasePanel, type PickMode } from './ReleasePanel';
import { CtdPanel } from './CtdPanel';
import { RecoveryPanel } from './RecoveryPanel';
import { EvidencePanel } from './EvidencePanel';
import './beacon.css';

const SPEEDS = [10, 30, 60, 120];

export function BeaconWorkspace({ onBack }: { onBack: () => void }) {
  const api = useBeaconMission();
  const { state, batch, targets, displayPlan, actions } = api;
  const [pickMode, setPickMode] = useState<PickMode>(null);
  const [measureZ, setMeasureZ] = useState(128);

  const arm = (m: PickMode) => setPickMode(m);
  const handlePick = (p: { x: number; y: number }) => {
    if (pickMode === 'release') actions.onReleasePoint(p);
    else if (pickMode === 'measure') actions.onRemeasure(p, measureZ);
    setPickMode(null);
  };

  const zMax = useMemo(() => Math.ceil(Math.max(state.release.depth, 320) / 200) * 200, [state.release.depth]);

  const ascentSeries = useMemo<AscentSeries[]>(() => {
    const series: AscentSeries[] = batch.map(b => ({
      key: b.key,
      label: b.tag === 'scenario' ? b.label : '',
      color: b.color,
      traj: b.traj,
      width: b.tag === 'scenario' ? 1.4 : 1,
      alpha: b.tag === 'scenario' ? 0.5 : 0.16,
      dash: b.tag === 'scenario' ? [5, 4] : [],
    }));
    for (const t of targets) {
      const rb = state.slots[t.id].released;
      series.push({
        key: `slot-${t.id}`,
        label: `${t.id}${rb?.recovered ? ' · 已回收' : rb ? '' : ' · 方案'}`,
        color: SLOT_COLOR[t.id],
        traj: t.traj,
        width: 2.8,
        alpha: 1,
        highlight: true,
        playedTo: rb ? state.clock - rb.releaseT : undefined,
      });
    }
    return series;
  }, [batch, targets, state.clock, state.slots]);

  const releasedCount = (['A', 'B'] as const).filter(id => state.slots[id].released).length;

  return (
    <main className="workspace bc-workspace">
      <header className="bc-topbar">
        <div className="bc-brand">
          <button className="bc-back" onClick={onBack} title="返回潜航探测工位"><Navigation size={18} /> 潜航探测</button>
          <div className="bc-title-mark"><Waves size={22} /></div>
          <div>
            <span className="bc-eyebrow">TIDE MARK / RECOVERY BEACON</span>
            <h1>水下回收信标 <small>北沟水层 · 双压力脱离档</small></h1>
          </div>
        </div>
        <div className="bc-playbar">
          <span className="bc-clock"><strong>{clock(state.clock)}</strong><small>任务时钟 · 已放 {releasedCount}/2</small></span>
          <div className="bc-speed" role="group" aria-label="回放速度">
            {SPEEDS.map(s => (
              <button key={s} aria-pressed={state.speed === s} className={state.speed === s ? 'on' : ''} onClick={() => actions.onSpeed(s)}>{s}×</button>
            ))}
          </div>
          <button className="bc-play-btn" onClick={actions.onTogglePlay} disabled={releasedCount === 0 && !state.activePlan}
            title={state.playing ? '暂停' : '播放'}>
            {state.playing ? <Pause size={17} /> : <Play size={17} />}
          </button>
          <button className="icon bc-reset" onClick={actions.onReset} title="重置整个信标任务"><RotateCcw size={16} /></button>
        </div>
      </header>

      <div className="bc-grid">
        <div className="bc-main-col">
          <BeaconChart state={state} batch={batch} targets={targets} plan={state.activePlan ?? displayPlan} pickMode={pickMode} onPick={handlePick} />
          <AscentChart series={ascentSeries} zMax={zMax} />
        </div>
        <aside className="bc-side-col">
          <ReleasePanel api={api} pickMode={pickMode} onArm={arm} />
          <CtdPanel api={api} pickMode={pickMode} onArm={arm} measureZ={measureZ} setMeasureZ={setMeasureZ} />
          <RecoveryPanel api={api} />
          <EvidencePanel api={api} />
        </aside>
      </div>
      <footer className="ship bc-footer">
        <span>母船「潮痕号」· 北沟调查航次 · 一条回收滑道</span>
        <span>水层资料来源：ROV-07 CTD 实测剖面 · 复测仅更新未释放方案</span>
      </footer>
    </main>
  );
}
