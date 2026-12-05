import { useEffect, useRef, useState } from 'react';
import { Crosshair, Layers, MapPin } from 'lucide-react';
import { DOCK, WORLD, type Point } from '../../../shared/geometry';
import { relief } from '../../terrain/lib/drawRelief';
import { rock } from '../../terrain/model/field';
import { CTD_STATIONS } from '../model/ctd';
import { EVIDENCE_META, type Trajectory } from '../model/physics';
import { shipPositionAt, type RecoveryPlan } from '../model/recovery';
import type { BatchTrack } from '../model/batch';
import type { BeaconMissionState, SlotId } from '../model/mission';
import type { EffectiveTarget } from './useBeaconMission';

const RIDGE_NAMES = ['北沟西脊', '东海脊'];

export const SLOT_COLOR: Record<SlotId, string> = { A: '#7cf3d3', B: '#f1c589' };

function chip(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, align: CanvasTextAlign = 'left') {
  ctx.font = '11px "IBM Plex Mono", monospace';
  const w = ctx.measureText(text).width + 12;
  const bx = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
  ctx.fillStyle = '#0a1a22dd';
  ctx.strokeStyle = color + '66';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(bx, y - 11, w, 20, 3);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, bx + 6, y);
}

function strokeTrack(ctx: CanvasRenderingContext2D, traj: Trajectory, color: string, width: number, alpha: number, dash: number[] = [], untilT?: number) {
  const pts = traj.samples;
  if (pts.length < 2) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.lineJoin = 'round';
  ctx.beginPath();
  let started = false;
  for (const s of pts) {
    if (untilT !== undefined && s.t > untilT) break;
    if (!started) { ctx.moveTo(s.x, s.y); started = true; } else ctx.lineTo(s.x, s.y);
  }
  ctx.stroke();
  ctx.restore();
}

function bandCentroid(traj: Trajectory): Point {
  const inside = traj.samples.filter(s => s.z >= 90 && s.z <= 210);
  const list = inside.length > 8 ? inside : traj.samples.slice(-40);
  const n = list.length || 1;
  return { x: list.reduce((a, s) => a + s.x, 0) / n, y: list.reduce((a, s) => a + s.y, 0) / n };
}

function evidenceStyle(target: EffectiveTarget, state: BeaconMissionState): { cls: keyof typeof EVIDENCE_META; color: string; label: string; pos: Point } {
  const id = target.id;
  const color = SLOT_COLOR[id];
  const rb = state.slots[id].released;
  if (rb) {
    const ev = rb.evidence;
    if (ev === 'surfaced' && target.traj.surface) {
      return { cls: 'surfaced', color: EVIDENCE_META.surfaced.color, label: `${id} 已回收/出水`, pos: target.traj.surface.p };
    }
    if (ev === 'trapped') {
      const c = bandCentroid(target.traj);
      return { cls: 'trapped', color: EVIDENCE_META.trapped.color, label: `${id} 层内困阻 z≈${Math.round((target.traj.bandRange[0] ?? 150) + 30)}m`, pos: c };
    }
    if (ev === 'insufficient') {
      const lastEv = [...target.traj.events].reverse().find(e => e.p);
      return { cls: 'insufficient', color: EVIDENCE_META.insufficient.color, label: `${id} 证据不足`, pos: lastEv?.p ?? target.traj.endPos };
    }
    const tau = state.clock - rb.releaseT;
    const s = [...target.traj.samples].reverse().find(q => q.t <= tau) ?? target.traj.samples[0];
    return { cls: 'pending', color, label: `${id} 追踪中`, pos: { x: s.x, y: s.y } };
  }
  // 未释放：模型预测端点（证据不足的预案标记）
  const k = target.traj.classKind;
  if (target.traj.surface) return { cls: 'surfaced', color, label: `${id} 预测出水`, pos: target.traj.surface.p };
  if (k === 'trapped-layer' || (target.traj.outcome === 'out-of-area' && target.traj.reversals >= 3)) {
    return { cls: 'trapped', color: EVIDENCE_META.trapped.color, label: `${id} 预测层困`, pos: bandCentroid(target.traj) };
  }
  return { cls: 'insufficient', color: EVIDENCE_META.insufficient.color, label: `${id} 预测${k === 'ridge' ? '撞脊' : '无定论'}`, pos: target.traj.endPos };
}

export function BeaconChart({ state, batch, targets, plan, pickMode, onPick }: {
  state: BeaconMissionState;
  batch: BatchTrack[];
  targets: EffectiveTarget[];
  plan: RecoveryPlan | null;
  pickMode: 'release' | 'measure' | null;
  onPick: (p: Point) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const baseRef = useRef<HTMLCanvasElement | null>(null);
  const [showBatch, setShowBatch] = useState(true);
  const [showZones, setShowZones] = useState(true);
  const [showRange, setShowRange] = useState(true);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    baseRef.current ??= relief();
    ctx.drawImage(baseRef.current, 0, 0);

    // 经纬网格与坐标
    ctx.strokeStyle = '#8db9cc26';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < WORLD.width; i += 80) { ctx.moveTo(i, 0); ctx.lineTo(i, WORLD.height); }
    for (let i = 0; i < WORLD.height; i += 80) { ctx.moveTo(0, i); ctx.lineTo(WORLD.width, i); }
    ctx.stroke();
    ctx.font = '10px "IBM Plex Mono", monospace';
    ctx.fillStyle = '#b1ced199';
    for (let i = 80; i < WORLD.width; i += 160) ctx.fillText(String(i).padStart(3, '0'), i + 5, 14);
    for (let i = 80; i < WORLD.height; i += 160) ctx.fillText(String(560 - i).padStart(3, '0'), 6, i - 5);
    const scaleY = WORLD.height - 27;
    ctx.fillStyle = '#b1ced1';
    ctx.fillText('100 m', WORLD.width - 125, scaleY);
    ctx.strokeStyle = '#b1ced1';
    ctx.strokeRect(WORLD.width - 125, scaleY + 7, 100, 2);

    // 母船活动范围
    if (showRange) {
      ctx.beginPath(); ctx.arc(DOCK.x, DOCK.y, state.ship.range, 0, Math.PI * 2);
      ctx.fillStyle = '#86dddb0a'; ctx.fill();
      ctx.setLineDash([6, 6]); ctx.strokeStyle = '#86dddb55'; ctx.lineWidth = 1.2; ctx.stroke(); ctx.setLineDash([]);
      chip(ctx, `母船活动半径 ${state.ship.range} m`, DOCK.x + 12, DOCK.y - state.ship.range + 14, '#86dddb');
    }

    // CTD 站位
    for (const st of CTD_STATIONS) {
      ctx.beginPath(); ctx.arc(st.point.x, st.point.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#9fc7d6'; ctx.fill();
      ctx.strokeStyle = '#0a1a22'; ctx.lineWidth = 1.5; ctx.stroke();
      chip(ctx, st.name, st.point.x + 8, st.point.y - 8, '#9fc7d6');
    }
    // 海脊名称
    rock.forEach((r, i) => chip(ctx, RIDGE_NAMES[i] ?? '海脊', r.x - r.rx * 0.4, r.y - r.ry - 8, '#d8a08a'));

    // 等待区与表面漂移走廊
    if (showZones) {
      for (const t of targets) {
        if (!t.win) continue;
        const color = SLOT_COLOR[t.id];
        const z = t.win.zone;
        ctx.beginPath(); ctx.arc(z.x, z.y, state.ship.zoneRadius, 0, Math.PI * 2);
        ctx.fillStyle = color + '14'; ctx.fill();
        ctx.setLineDash([4, 5]); ctx.strokeStyle = color + '88'; ctx.lineWidth = 1.2; ctx.stroke(); ctx.setLineDash([]);
        ctx.beginPath(); ctx.moveTo(t.win.startPos.x, t.win.startPos.y); ctx.lineTo(t.win.endPos.x, t.win.endPos.y);
        ctx.strokeStyle = color + '55'; ctx.lineWidth = 1.5; ctx.setLineDash([2, 4]); ctx.stroke(); ctx.setLineDash([]);
        chip(ctx, `${t.id} 等待区`, z.x, z.y - state.ship.zoneRadius - 6, color, 'center');
      }
    }

    // 批次轨迹
    if (showBatch) {
      for (const b of batch) {
        const alpha = b.tag === 'scenario' ? 0.85 : 0.22;
        const width = b.tag === 'scenario' ? 1.8 : 1;
        strokeTrack(ctx, b.traj, b.color, width, alpha, b.tag === 'scenario' ? [5, 4] : []);
      }
    }

    // 回收部署航线
    if (plan && plan.legs.length) {
      ctx.save();
      ctx.strokeStyle = '#f5c584'; ctx.lineWidth = 2; ctx.setLineDash([8, 6]);
      ctx.beginPath(); ctx.moveTo(DOCK.x, DOCK.y);
      for (const leg of plan.legs) ctx.lineTo(leg.to.x, leg.to.y);
      ctx.stroke(); ctx.restore();
      for (const leg of plan.legs) {
        const mid = { x: (leg.from.x + leg.to.x) / 2, y: (leg.from.y + leg.to.y) / 2 };
        chip(ctx, `换区 ${leg.distance}m · ${leg.duration}s`, mid.x, mid.y - 8, '#f5c584', 'center');
        ctx.beginPath(); ctx.arc(leg.to.x, leg.to.y, 6, 0, Math.PI * 2);
        ctx.strokeStyle = '#f5c584'; ctx.lineWidth = 1.6; ctx.stroke();
      }
    }

    // A/B 槽位轨迹与证据标记
    for (const t of targets) {
      const id = t.id;
      const color = SLOT_COLOR[id];
      const rb = state.slots[id].released;
      if (rb) {
        const tau = state.clock - rb.releaseT;
        strokeTrack(ctx, t.traj, color, 1.4, 0.22);
        strokeTrack(ctx, t.traj, color, 2.6, 0.95, [], tau);
      } else {
        strokeTrack(ctx, t.traj, color, 2, 0.85, [7, 5]);
      }
      const es = evidenceStyle(t, state);
      if (es.cls === 'pending') {
        const pulse = 10 + 4 * Math.sin(state.clock * 4);
        ctx.beginPath(); ctx.arc(es.pos.x, es.pos.y, pulse, 0, Math.PI * 2);
        ctx.strokeStyle = color + '88'; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.beginPath(); ctx.arc(es.pos.x, es.pos.y, 5, 0, Math.PI * 2);
        ctx.fillStyle = color; ctx.fill();
      } else if (es.cls === 'surfaced') {
        ctx.save(); ctx.translate(es.pos.x, es.pos.y); ctx.rotate(Math.PI / 4);
        ctx.fillStyle = es.color; ctx.fillRect(-6, -6, 12, 12);
        ctx.strokeStyle = '#06131b'; ctx.lineWidth = 2; ctx.strokeRect(-6, -6, 12, 12); ctx.restore();
        ctx.beginPath(); ctx.arc(es.pos.x, es.pos.y, 13, 0, Math.PI * 2);
        ctx.strokeStyle = es.color + '99'; ctx.lineWidth = 1.2; ctx.stroke();
      } else if (es.cls === 'trapped') {
        for (const r of [7, 13, 19]) {
          ctx.beginPath(); ctx.arc(es.pos.x, es.pos.y, r, 0, Math.PI * 2);
          ctx.strokeStyle = es.color + (r === 19 ? '55' : 'aa'); ctx.lineWidth = 1.4; ctx.stroke();
        }
        ctx.beginPath(); ctx.arc(es.pos.x, es.pos.y, 4, 0, Math.PI * 2); ctx.fillStyle = es.color; ctx.fill();
      } else {
        ctx.beginPath(); ctx.arc(es.pos.x, es.pos.y, 12, 0, Math.PI * 2);
        ctx.setLineDash([3, 4]); ctx.strokeStyle = es.color; ctx.lineWidth = 1.6; ctx.stroke(); ctx.setLineDash([]);
        ctx.font = 'bold 13px monospace'; ctx.fillStyle = es.color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('?', es.pos.x, es.pos.y + 0.5); ctx.textAlign = 'left';
      }
      chip(ctx, es.label, es.pos.x + 14, es.pos.y - 12, es.color);
    }

    // 共同投放基准点
    const rp = state.release.point;
    ctx.save();
    ctx.translate(rp.x, rp.y);
    ctx.strokeStyle = '#e6fbff'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(9, 0); ctx.lineTo(0, 9); ctx.lineTo(-9, 0); ctx.closePath(); ctx.stroke();
    ctx.restore();
    chip(ctx, `投放基准 z=${state.release.depth}m`, rp.x + 12, rp.y + 18, '#e6fbff');

    // 母船：存在已下达/执行过的计划时沿其航线插值（完成后停在末点），否则在锚点待命
    const ship = state.activePlan
      ? shipPositionAt(state.activePlan, state.clock)
      : { pos: { x: DOCK.x, y: DOCK.y }, heading: -0.16, phase: '' };
    ctx.beginPath(); ctx.arc(DOCK.x, DOCK.y, 10, 0, Math.PI * 2); ctx.fillStyle = '#86dddb33'; ctx.fill();
    dot(ctx, DOCK, 5, '#86dddb');
    chip(ctx, '母船 · 单滑道', DOCK.x + 14, DOCK.y + 6, '#b5e1df');
    ctx.save(); ctx.translate(ship.pos.x, ship.pos.y); ctx.rotate(ship.heading);
    ctx.beginPath(); ctx.moveTo(13, 0); ctx.lineTo(-9, -7); ctx.lineTo(-5, 0); ctx.lineTo(-9, 7); ctx.closePath();
    ctx.fillStyle = '#f5c584'; ctx.fill(); ctx.strokeStyle = '#06131b'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.restore();

    // 拾取模式十字提示
    if (pickMode) {
      ctx.fillStyle = '#96eed4';
      ctx.font = '12px monospace';
      ctx.fillText(pickMode === 'release' ? '点击海图选定投放点' : '点击海图选择密度复测点', 14, WORLD.height - 40);
    }
  }, [state, batch, targets, plan, pickMode, showBatch, showZones, showRange]);

  const handlePick = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const r = event.currentTarget.getBoundingClientRect();
    onPick({
      x: (event.clientX - r.left) * WORLD.width / r.width,
      y: (event.clientY - r.top) * WORLD.height / r.height,
    });
  };

  return (
    <section className="panel bc-chart-panel">
      <header className="panel-head">
        <div><MapPin size={17} /><h2>信标作业海图</h2></div>
        <div className="bc-layer-toggles">
          <button className={showBatch ? 'on' : ''} onClick={() => setShowBatch(v => !v)} aria-pressed={showBatch}><Layers size={13} />批次轨迹</button>
          <button className={showZones ? 'on' : ''} onClick={() => setShowZones(v => !v)} aria-pressed={showZones}>等待区</button>
          <button className={showRange ? 'on' : ''} onClick={() => setShowRange(v => !v)} aria-pressed={showRange}>母船范围</button>
        </div>
      </header>
      <div className="chart-screen">
        <canvas
          ref={canvasRef} width={WORLD.width} height={WORLD.height}
          aria-label="信标轨迹与母船回收海图"
          style={{ cursor: pickMode ? 'crosshair' : 'default' }}
          onPointerDown={handlePick}
        />
        <div className="bc-chart-hint"><Crosshair size={12} /> {pickMode === 'release' ? '投放点选择中：点击海图' : pickMode === 'measure' ? '复测点选择中：点击海图' : '点击「选投放点」或「CTD 复测」后可在图上定点'}</div>
      </div>
      <footer className="chart-footer bc-legend">
        <span><i style={{ background: SLOT_COLOR.A }} />信标 A</span>
        <span><i style={{ background: SLOT_COLOR.B }} />信标 B</span>
        <span><i style={{ background: EVIDENCE_META.surfaced.color }} />可证出水</span>
        <span><i style={{ background: EVIDENCE_META.trapped.color }} />层内困阻</span>
        <span><i style={{ background: EVIDENCE_META.insufficient.color }} />证据不足/预测</span>
        <span><i style={{ background: '#f5c584' }} />母船航线</span>
      </footer>
    </section>
  );
}

function dot(ctx: CanvasRenderingContext2D, p: Point, r: number, color: string) {
  ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
}
