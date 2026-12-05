import { useEffect, useRef } from 'react';
import { ArrowUpFromLine } from 'lucide-react';
import { LAYERS, PYCNOLINE } from '../model/ctd';
import type { Trajectory } from '../model/physics';
import { clock } from '../../../shared/format';

export type AscentSeries = {
  key: string;
  label: string;
  color: string;
  traj: Trajectory;
  width?: number;
  alpha?: number;
  dash?: number[];
  playedTo?: number; // 回放进行到的相对时间；给定后已走段实心、未走段淡显
  highlight?: boolean;
};

const W = 960;
const H = 300;
const ML = 46;
const MR = 18;
const MT = 14;
const MB = 30;

export function AscentChart({ series, zMax }: { series: AscentSeries[]; zMax: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const tMax = Math.max(600, ...series.map(s => s.traj.duration));
  const tNice = Math.ceil(tMax / 300) * 300;

  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);
    const xOf = (t: number) => ML + (t / tNice) * (W - ML - MR);
    const yOf = (z: number) => MT + (Math.min(z, zMax) / zMax) * (H - MT - MB);

    // 分层带
    for (const layer of LAYERS) {
      const z0 = Math.max(0, layer.z0);
      const z1 = Math.min(zMax, layer.z1);
      if (z1 <= z0) continue;
      ctx.fillStyle = layer.id === 'pycno' ? '#f1c5891a' : '#1d3f4c1c';
      ctx.fillRect(ML, yOf(z0), W - ML - MR, yOf(z1) - yOf(z0));
    }
    // 跃层边界
    ctx.strokeStyle = '#f1c58955';
    ctx.setLineDash([3, 4]);
    for (const z of [PYCNOLINE.lo, PYCNOLINE.hi]) {
      if (z <= zMax) { ctx.beginPath(); ctx.moveTo(ML, yOf(z)); ctx.lineTo(W - MR, yOf(z)); ctx.stroke(); }
    }
    ctx.setLineDash([]);

    // 网格与坐标轴
    ctx.font = '10px "IBM Plex Mono", monospace';
    ctx.fillStyle = '#9bbbbf';
    ctx.textAlign = 'right';
    const zStep = zMax <= 500 ? 100 : zMax <= 1000 ? 200 : 250;
    for (let z = 0; z <= zMax + 1; z += zStep) {
      const y = yOf(z);
      ctx.strokeStyle = '#8db9cc1c';
      ctx.beginPath(); ctx.moveTo(ML, y); ctx.lineTo(W - MR, y); ctx.stroke();
      ctx.fillText(String(z), ML - 6, y);
    }
    ctx.textAlign = 'center';
    for (let t = 0; t <= tNice; t += 300) {
      const x = xOf(t);
      ctx.strokeStyle = '#8db9cc18';
      ctx.beginPath(); ctx.moveTo(x, MT); ctx.lineTo(x, H - MB); ctx.stroke();
      ctx.fillStyle = '#9bbbbf';
      ctx.fillText(clock(t), x, H - 12);
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = '#7fa6ad';
    ctx.fillText('深度 m ↓', 6, MT + 2);
    ctx.textAlign = 'right';
    ctx.fillText('上升时间 →', W - MR, H - 0);

    const drawPath = (s: AscentSeries, untilT?: number, alphaOverride?: number) => {
      const pts = s.traj.samples;
      if (pts.length < 2) return;
      ctx.save();
      ctx.globalAlpha = alphaOverride ?? s.alpha ?? 0.9;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width ?? 2;
      ctx.lineJoin = 'round';
      if (s.dash) ctx.setLineDash(s.dash);
      ctx.beginPath();
      let started = false;
      for (const p of pts) {
        if (untilT !== undefined && p.t > untilT) break;
        const x = xOf(p.t);
        const y = yOf(p.z);
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    };

    // 批次先画（细淡），高亮系列后画
    for (const s of series) {
      if (s.highlight) continue;
      drawPath(s);
    }
    for (const s of series) {
      if (!s.highlight) continue;
      if (s.playedTo !== undefined) {
        drawPath(s, undefined, 0.22);
        drawPath(s, s.playedTo, 1);
      } else {
        drawPath(s);
      }
      // 脱档事件三角
      for (const ev of s.traj.events) {
        if (ev.kind !== 'jettison') continue;
        const x = xOf(ev.t);
        const y = yOf(ev.z);
        ctx.beginPath();
        ctx.moveTo(x, y - 5); ctx.lineTo(x + 5, y + 4); ctx.lineTo(x - 5, y + 4); ctx.closePath();
        ctx.fillStyle = s.color; ctx.fill();
        ctx.strokeStyle = '#0a1a22'; ctx.lineWidth = 1; ctx.stroke();
      }
      // 终点标记
      const end = s.traj.surface ? { t: s.traj.surface.t, z: 0 } : { t: s.traj.duration, z: s.traj.endPos ? depthOf(s.traj) : 0 };
      const ex = xOf(end.t);
      const ey = yOf(end.z);
      ctx.beginPath(); ctx.arc(ex, ey, s.highlight ? 5 : 3.5, 0, Math.PI * 2);
      ctx.fillStyle = s.color; ctx.fill();
      if (s.label) {
        ctx.font = '10px "PingFang SC", sans-serif';
        ctx.fillStyle = s.color;
        ctx.textAlign = ex > W - 130 ? 'right' : 'left';
        ctx.fillText(s.label, ex + (ex > W - 130 ? -8 : 8), ey - 6);
        ctx.textAlign = 'left';
      }
    }
  }, [series, zMax, tNice]);

  return (
    <section className="panel bc-ascent-panel">
      <header className="panel-head">
        <div><ArrowUpFromLine size={17} /><h2>允许上升轨迹 · 深度–时间</h2></div>
        <span className="instrument">脱档 ▲ 压力触发</span>
      </header>
      <div className="panel-body bc-canvas-wrap">
        <canvas ref={ref} width={W} height={H} aria-label="一批信标上升轨迹的深度时间图" />
      </div>
    </section>
  );
}

function depthOf(traj: Trajectory): number {
  const last = traj.samples[traj.samples.length - 1];
  return last ? last.z : traj.config.depth;
}
