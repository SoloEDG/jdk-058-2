import { useEffect, useRef } from 'react';
import { Droplets } from 'lucide-react';
import { LAYERS, PYCNOLINE, profileAt, type CtdNode, type Remeasure } from '../model/ctd';

const W = 460;
const H = 290;
const ML = 46;
const MR = 60;
const MT = 16;
const MB = 26;
const Z_MAX = 1500;
const X_RHO_MIN = 1022.2;
const X_RHO_MAX = 1029.9;

export function ProfileChart({ nodes, releaseDepth, remeasures }: {
  nodes: CtdNode[];
  releaseDepth: number;
  remeasures: Remeasure[];
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);
    const yOf = (z: number) => MT + (Math.min(z, Z_MAX) / Z_MAX) * (H - MT - MB);
    const xOfRho = (rho: number) => ML + ((rho - X_RHO_MIN) / (X_RHO_MAX - X_RHO_MIN)) * (W - ML - MR - 70);
    const plotR = W - MR;

    // 分层色带
    for (const layer of LAYERS) {
      const y0 = yOf(layer.z0);
      const y1 = yOf(layer.z1);
      ctx.fillStyle = layer.id === 'pycno' ? '#f1c5891c' : layer.id === 'surface' ? '#2b6b7833' : '#1d3f4c22';
      ctx.fillRect(ML, y0, plotR - ML, y1 - y0);
      ctx.strokeStyle = '#29434c88';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(ML, y1); ctx.lineTo(plotR, y1); ctx.stroke();
      ctx.font = '10px "PingFang SC", sans-serif';
      ctx.fillStyle = layer.id === 'pycno' ? '#f1c589' : '#9bbbbf';
      ctx.textBaseline = 'middle';
      ctx.fillText(layer.name, ML + 6, (y0 + y1) / 2);
    }

    // 深度网格与刻度
    ctx.font = '10px "IBM Plex Mono", monospace';
    ctx.fillStyle = '#9bbbbf';
    ctx.textAlign = 'right';
    for (let z = 0; z <= Z_MAX; z += 200) {
      const y = yOf(z);
      ctx.strokeStyle = '#8db9cc1c';
      ctx.beginPath(); ctx.moveTo(ML, y); ctx.lineTo(plotR, y); ctx.stroke();
      ctx.fillText(String(z), ML - 6, y);
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = '#7fa6ad';
    ctx.fillText('深度 m', 6, MT + 4);

    // 密度轴刻度
    ctx.textAlign = 'center';
    for (const rho of [1023, 1025, 1027, 1029]) {
      const x = xOfRho(rho);
      ctx.strokeStyle = '#8db9cc22';
      ctx.beginPath(); ctx.moveTo(x, MT); ctx.lineTo(x, H - MB); ctx.stroke();
      ctx.fillStyle = '#9bbbbf';
      ctx.fillText(String(rho), x, H - 10);
    }
    ctx.fillStyle = '#96eed4';
    ctx.fillText('密度 kg/m³', (ML + plotR - 70) / 2, H - 0);

    // 密度曲线
    ctx.beginPath();
    nodes.forEach((n, i) => {
      const x = xOfRho(n.rho);
      const y = yOf(n.z);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = '#96eed4';
    ctx.lineWidth = 2;
    ctx.stroke();
    for (const n of nodes) {
      ctx.beginPath(); ctx.arc(xOfRho(n.rho), yOf(n.z), 2.4, 0, Math.PI * 2);
      ctx.fillStyle = '#96eed4'; ctx.fill();
    }

    // 横流矢量条（右侧）
    const arrowX = plotR + 22;
    ctx.strokeStyle = '#f1c589';
    ctx.fillStyle = '#f1c589';
    for (const n of nodes) {
      const y = yOf(n.z);
      const dx = n.u * 16;
      const dy = n.v * 16;
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(arrowX, y); ctx.lineTo(arrowX + dx, y + dy); ctx.stroke();
      const ang = Math.atan2(dy, dx);
      ctx.beginPath();
      ctx.moveTo(arrowX + dx, y + dy);
      ctx.lineTo(arrowX + dx - 5 * Math.cos(ang - 0.4), y + dy - 5 * Math.sin(ang - 0.4));
      ctx.lineTo(arrowX + dx - 5 * Math.cos(ang + 0.4), y + dy - 5 * Math.sin(ang + 0.4));
      ctx.closePath(); ctx.fill();
    }
    ctx.font = '9px "IBM Plex Mono", monospace';
    ctx.fillStyle = '#f1c589cc';
    ctx.textAlign = 'center';
    ctx.fillText('横流', arrowX, MT - 4);
    ctx.fillText('→东 ↓南', arrowX, H - 10);

    // 投放深度线
    const yd = yOf(releaseDepth);
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = '#e6fbffaa';
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(ML, yd); ctx.lineTo(plotR, yd); ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = '10px "IBM Plex Mono", monospace';
    ctx.fillStyle = '#e6fbff';
    ctx.textAlign = 'left';
    ctx.fillText(`投放 ${releaseDepth} m`, ML + 6, yd - 5);

    // 复测点
    for (const rm of remeasures) {
      const x = xOfRho(rm.rho);
      const y = yOf(rm.z);
      ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#f1c589'; ctx.fill();
      ctx.strokeStyle = '#0a1a22'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.font = '9px monospace'; ctx.fillStyle = '#f1c589';
      ctx.fillText(`v${rm.version}`, x + 7, y - 6);
    }

    // 跃层范围括注
    ctx.strokeStyle = '#f1c58988';
    ctx.beginPath();
    ctx.moveTo(ML - 10, yOf(PYCNOLINE.lo)); ctx.lineTo(ML - 14, yOf(PYCNOLINE.lo));
    ctx.moveTo(ML - 10, yOf(PYCNOLINE.hi)); ctx.lineTo(ML - 14, yOf(PYCNOLINE.hi));
    ctx.moveTo(ML - 12, yOf(PYCNOLINE.lo)); ctx.lineTo(ML - 12, yOf(PYCNOLINE.hi));
    ctx.stroke();
  }, [nodes, releaseDepth, remeasures]);

  return (
    <section className="panel bc-profile-panel">
      <header className="panel-head">
        <div><Droplets size={17} /><h2>CTD 水层剖面</h2></div>
        <span className="instrument">ROV-07 实测 · v{remeasures.length + 1}</span>
      </header>
      <div className="panel-body bc-canvas-wrap">
        <canvas ref={ref} width={W} height={H} aria-label="密度与横流随深度变化剖面" />
        <p className="bc-canvas-note">密度曲线（青）与各层横流矢量（琥珀，长度∝流速）；复测修正实时叠加。</p>
      </div>
    </section>
  );
}
