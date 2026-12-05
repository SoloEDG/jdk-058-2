import { Gauge, Ship, SlidersHorizontal, TriangleAlert, CheckCircle2, Play, Square, Route as RouteIcon } from 'lucide-react';
import { clock } from '../../../shared/format';
import { distance } from '../../../shared/geometry';
import { dualShipMakespan } from '../model/recovery';
import type { BeaconMissionApi } from './useBeaconMission';
import { SLOT_COLOR } from './BeaconChart';
import type { RecoveryPlan } from '../model/recovery';

function ShipSlider({ label, value, min, max, step, unit, disabled, onChange }: {
  label: string; value: number; min: number; max: number; step: number; unit: string; disabled?: boolean; onChange: (v: number) => void;
}) {
  return (
    <label className="bc-stage bc-ship-slider">
      <span>{label} <strong>{value}{unit}</strong></span>
      <input type="range" min={min} max={max} step={step} value={value} disabled={disabled} style={{ accentColor: '#f5c584' }}
        onChange={e => onChange(+e.target.value)} />
    </label>
  );
}

function Gantt({ api, plan }: { api: BeaconMissionApi; plan: RecoveryPlan | null }) {
  const { state, targets } = api;
  const wins = targets.flatMap(t => (t.win ? [t.win] : []));
  const horizon = Math.max(900, ...wins.map(w => w.end), plan?.finish ?? 0, state.clock);
  const H = Math.ceil(horizon / 300) * 300;
  const pct = (t: number) => `${Math.max(0, Math.min(100, (t / H) * 100))}%`;
  const ticks = Array.from({ length: Math.floor(H / 600) + 1 }, (_, i) => i * 600);
  return (
    <div className="bc-gantt">
      <div className="bc-gantt-axis">
        <span className="bc-gantt-row-label">任务时钟</span>
        <div className="bc-gantt-track">
          {ticks.map(t => <i key={t} style={{ left: pct(t) }}>{clock(t)}</i>)}
        </div>
      </div>
      {(['A', 'B'] as const).map(id => {
        const t = targets.find(x => x.id === id);
        const win = t?.win;
        return (
          <div className="bc-gantt-row" key={id}>
            <span className="bc-gantt-row-label" style={{ color: SLOT_COLOR[id] }}>信标 {id}</span>
            <div className="bc-gantt-track">
              {win ? (
                <>
                  <div className="bc-win-bar" style={{ left: pct(win.start), width: pct(win.end - win.start), borderColor: SLOT_COLOR[id], background: SLOT_COLOR[id] + '22' }}
                    title={`最宽回收窗 ${clock(win.start)}–${clock(win.end)}`}>
                    <span style={{ color: SLOT_COLOR[id] }}>{clock(win.start)}–{clock(win.end)}</span>
                  </div>
                  <i className="bc-surface-tick" style={{ left: pct(win.start), background: SLOT_COLOR[id] }} title="浮出时刻" />
                </>
              ) : (
                <div className="bc-no-win">无出水回收窗（困层 / 撞脊 / 证据不足）</div>
              )}
              {state.playing && <i className="bc-clock-line" style={{ left: pct(state.clock) }} />}
            </div>
          </div>
        );
      })}
      <div className="bc-gantt-row bc-slip-row">
        <span className="bc-gantt-row-label">单滑道</span>
        <div className="bc-gantt-track">
          {plan?.ops.map((op, i) => (
            <div key={i} className={`bc-op-bar ${op.kind}`}
              style={{
                left: pct(op.start), width: pct(op.end - op.start),
                background: op.kind === 'recover' ? SLOT_COLOR[op.id as 'A' | 'B'] : undefined,
                borderColor: op.kind === 'recover' ? SLOT_COLOR[op.id as 'A' | 'B'] : '#6b858d',
              }}
              title={`${op.kind === 'recover' ? `回收 ${op.id}` : '整备'} ${clock(op.start)}–${clock(op.end)}`}>
              {op.kind === 'recover' ? `回收${op.id}` : '整备'}
            </div>
          ))}
          {state.playing && <i className="bc-clock-line" style={{ left: pct(state.clock) }} />}
        </div>
      </div>
    </div>
  );
}

export function RecoveryPanel({ api }: { api: BeaconMissionApi }) {
  const { state, targets, planTargets, orders, previewPlan, displayPlan, actualOrder, predictedOrder, actions } = api;
  const executing = state.executing;
  const plan = displayPlan;
  const releasedCount = (['A', 'B'] as const).filter(id => state.slots[id].released).length;
  const winA = targets.find(t => t.id === 'A')?.win;
  const winB = targets.find(t => t.id === 'B')?.win;
  const zoneDist = winA && winB ? distance(winA.zone, winB.zone) : null;
  const zoneTransit = zoneDist !== null ? Math.round(zoneDist / state.ship.speed) : null;

  const observed = (['A', 'B'] as const).filter(id => {
    const rb = state.slots[id].released;
    return rb?.traj.surface && state.clock >= rb.releaseT + rb.traj.surface.t;
  });
  const observedOrder = observed.sort((a, b) => {
    const ra = state.slots[a].released!; const rb = state.slots[b].released!;
    return (ra.releaseT + ra.traj.surface!.t) - (rb.releaseT + rb.traj.surface!.t);
  });

  const orderButtons: { key: 'auto' | string; label: string; plan: RecoveryPlan }[] = [
    { key: 'auto', label: '自动 · 按浮出顺序', plan: orders.auto },
    ...[['A', 'B'] as const, ['B', 'A'] as const].map(o => ({
      key: o.join('→'), label: o.join(' → '), plan: orders.byOrder.get(o.join('→')) ?? orders.auto,
    })),
  ];
  const activeKey = state.orderMode === 'auto' ? 'auto' : state.orderMode.join('→');

  return (
    <section className="panel bc-recovery-panel">
      <header className="panel-head">
        <div><Ship size={17} /><h2>母船回收部署</h2></div>
        <span className="instrument">一条滑道 · 整备后再回收</span>
      </header>
      <div className="panel-body">
        <div className="bc-ship-params">
          <ShipSlider label="移动范围半径" value={state.ship.range} min={240} max={720} step={20} unit=" m" disabled={executing}
            onChange={v => actions.onShip({ range: v })} />
          <ShipSlider label="巡航航速" value={state.ship.speed} min={2} max={10} step={0.2} unit=" m/s" disabled={executing}
            onChange={v => actions.onShip({ speed: Math.round(v * 10) / 10 })} />
          <ShipSlider label="滑道回收作业" value={state.ship.recover} min={30} max={240} step={10} unit=" s" disabled={executing}
            onChange={v => actions.onShip({ recover: v })} />
          <ShipSlider label="回收后整备" value={state.ship.turnaround} min={60} max={480} step={10} unit=" s" disabled={executing}
            onChange={v => actions.onShip({ turnaround: v })} />
        </div>

        <div className="bc-order-row">
          <span className="bc-order-label"><RouteIcon size={13} /> 回收顺序</span>
          <div className="segmented bc-order-seg">
            {orderButtons.map(o => (
              <button key={o.key} aria-pressed={activeKey === o.key} className={activeKey === o.key ? 'on' : ''}
                disabled={executing}
                onClick={() => actions.onOrderMode(o.key === 'auto' ? 'auto' : o.key.split('→') as ('A' | 'B')[])}>
                {o.label}
              </button>
            ))}
          </div>
        </div>
        <div className="bc-order-note">
          预测浮出顺序 <strong>{predictedOrder.join(' → ') || '—'}</strong>
          {observedOrder.length > 0 && <> · 实际已观测 <strong style={{ color: '#86ffd9' }}>{observedOrder.join(' → ')}</strong>
            <button className="bc-link-btn" onClick={() => actions.onOrderMode('auto')}>按实际顺序重排</button>
          </>}
        </div>

        <Gantt api={api} plan={plan} />

        {plan && (
          <div className={`bc-plan-verdict ${plan.feasible ? 'ok' : 'bad'}`} role="status">
            {plan.feasible
              ? <><CheckCircle2 size={15} /> 单船方案可行 · 顺序 {plan.order.join(' → ')} · 全部完成约 {clock(plan.finish)}</>
              : <><TriangleAlert size={15} /> {plan.reason}</>}
          </div>
        )}

        {plan?.legs.map((leg, i) => (
          <div className="bc-leg" key={i}>
            <Gauge size={13} />
            <span>{leg.id} 换区航渡：{leg.distance} m · 航速 {state.ship.speed} m/s · 换区耗时 <strong>{leg.duration} s</strong>（{clock(leg.depart)}–{clock(leg.arrive)}）</span>
          </div>
        ))}

        {zoneDist !== null && (
          <p className="bc-zone-note">
            两个等待区中心相距 <strong>{zoneDist} m</strong>，换区约 <strong>{zoneTransit} s</strong>；
            等待区即使不交叠，一条滑道的母船按顺序航渡即可完成两只回收，无需两艘船。
          </p>
        )}

        <div className="bc-order-compare">
          {orderButtons.filter(o => o.key !== 'auto').map(o => {
            const p = orders.byOrder.get(o.key);
            return (
              <div key={o.key} className={`bc-order-card ${p?.feasible ? 'ok' : 'bad'}`}>
                <span>{o.label}</span>
                <strong>{p?.feasible ? `可行 · ${clock(p.finish)}` : '窗冲突'}</strong>
              </div>
            );
          })}
        </div>
        {planTargets.length > 0 && (
          <p className="bc-zone-note">
            运力对比：假设各派一艘船并行回收，约 {clock(dualShipMakespan(planTargets, state.ship))} 完成；
            本工位只有一条滑道，单船串行方案 {plan?.feasible ? `约 ${clock(plan.finish)} 完成` : '当前顺序不可行'}——
            等待区不交叠时，换区耗时已计入串行计划，通常无需增派第二艘船。
          </p>
        )}

        <div className="bc-execute-row">
          {!executing ? (
            <button className="action full" onClick={actions.onExecute} disabled={releasedCount === 0 || !planTargets.length || (!!plan && !plan.feasible)}>
              <Play size={15} /> {releasedCount === 0 ? '先释放信标，再下达回收部署' : '生成并下达回收部署（按当前顺序）'}
            </button>
          ) : (
            <button className="action bc-stop" onClick={actions.onStopExecution}><Square size={14} /> 中止执行（保留方案航线）</button>
          )}
        </div>
        <p className="bc-hint">甘特图为任务时钟：信标窗来自轨迹表面漂移与母船活动范围；滑道条严格串行，两次回收之间含整备时间。{previewPlan.feasible ? '' : ' 当前顺序无可行窗，可切换顺序、调整母船参数或更改未释放方案。'}</p>
      </div>
    </section>
  );
}
