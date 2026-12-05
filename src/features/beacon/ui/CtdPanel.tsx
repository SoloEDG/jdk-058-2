import { Droplets, MapPin, RotateCcw, Thermometer } from 'lucide-react';
import { clock, location } from '../../../shared/format';
import { ProfileChart } from './ProfileChart';
import type { BeaconMissionApi } from './useBeaconMission';
import type { PickMode } from './ReleasePanel';

export function CtdPanel({ api, pickMode, onArm, measureZ, setMeasureZ }: {
  api: BeaconMissionApi;
  pickMode: PickMode;
  onArm: (m: PickMode) => void;
  measureZ: number;
  setMeasureZ: (z: number) => void;
}) {
  const { state, planNodes, actions } = api;
  const p = state.release.point;
  const last = state.remeasures[0];

  return (
    <section className="panel bc-ctd-panel">
      <header className="panel-head">
        <div><Droplets size={17} /><h2>密度复测与水层更新</h2></div>
        <span className="instrument">剖面 v{state.surveyVersion}</span>
      </header>
      <div className="panel-body">
        <ProfileChart nodes={planNodes} releaseDepth={state.release.depth} remeasures={state.remeasures} />
        <label className="bc-stage bc-measure-z">
          <span>复测深度 <strong>{measureZ} m</strong></span>
          <input type="range" min={20} max={1400} step={10} value={measureZ} style={{ accentColor: '#f1c589' }}
            onChange={e => setMeasureZ(+e.target.value)} />
        </label>
        <div className="bc-measure-actions">
          <button className="action" onClick={() => actions.onRemeasure(p, measureZ)}>
            <Thermometer size={15} /> 在投放点复测密度
          </button>
          <button className={`icon ${pickMode === 'measure' ? 'armed' : ''}`} onClick={() => onArm(pickMode === 'measure' ? null : 'measure')}>
            <MapPin size={15} /> {pickMode === 'measure' ? '点击海图选点…' : '图上选点复测'}
          </button>
          <button className="icon" title="清除复测修正，恢复 ROV-07 原始剖面" onClick={actions.onClearRemeasures} disabled={state.remeasures.length === 0}>
            <RotateCcw size={15} />
          </button>
        </div>
        {last ? (
          <div className="bc-remeasure-list">
            {state.remeasures.slice(0, 4).map(rm => (
              <div key={rm.id} className="bc-rm-item">
                <span className="bc-rm-v">v{rm.version}</span>
                <span>{clock(rm.time)} · {location(rm.point.x, rm.point.y)} · {rm.z}m</span>
                <strong>ρ {rm.rho.toFixed(2)}</strong>
              </div>
            ))}
          </div>
        ) : (
          <p className="bc-hint">当前使用潜航器实测主剖面。重新测一处密度后，尚未释放的 A/B 方案与批次轨迹立即重算；已放出的信标仍按释放时锁定的剖面推进。</p>
        )}
      </div>
    </section>
  );
}
