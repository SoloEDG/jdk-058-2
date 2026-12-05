import type { Point } from '../../../shared/geometry';
import { blocked, seabed } from '../../terrain/model/field';
import { CTD_NODES, PYCNOLINE, profileAt, type CtdNode } from './ctd';

const G = 9.81;
const PATm = 101325;

/** 信标硬件常量：两只信标载重完全相同，只有两个压力脱离档的设定不同。 */
export type Hardware = {
  dryMass: number;   // 信标体 + 仪器 + 同一载荷 (kg)
  ballast1: number;  // 第一档（较深压力 latch）配重 (kg)
  ballast2: number;  // 第二档（较浅压力 latch）配重 (kg)
  hullVolume: number;// 刚性浮力模块排水体积 (m³)
  bladderV0: number; // 软浮囊在海面压力下的体积 (m³)
  dragK: number;     // 垂直二次阻力系数 0.5·ρ·Cd·A (kg/m)
  linearDrag: number;
  releaseKick: number;// 释放时的微小上升初速 (m/s)
  substep: number;   // 积分子步长 (s)
  sampleDt: number;  // 轨迹采样间隔 (s)
  maxTime: number;    // 推演最长时间 (s)
  surfaceLife: number;// 出水后信标表面工作/漂移窗上限 (s)
};

export const HARDWARE: Hardware = {
  dryMass: 6.05,
  ballast1: 0.07,
  ballast2: 0.05,
  hullVolume: 0.006,
  bladderV0: 0.00022,
  dragK: 0.25,
  linearDrag: 0.005,
  releaseKick: 0.2,
  substep: 0.25,
  sampleDt: 8,
  maxTime: 6000,
  surfaceLife: 2400,
};

/** 玩家可设置的投放条件：选定释放点、释放深度，以及两个压力触发档（以等效深度 m / dbar 表示）。 */
export type BeaconConfig = {
  point: Point;
  depth: number;
  d1: number; // 第一档触发深度（较深，上升时先触发）
  d2: number; // 第二档触发深度（较浅），要求 d2 < d1
};

export type TrajSample = {
  t: number; z: number; x: number; y: number; v: number; mass: number; bladder: number;
};
export type TrajEventKind = 'jettison' | 'surface' | 'bottom' | 'ridge' | 'out-of-area';
export type TrajEvent = {
  t: number;
  kind: TrajEventKind;
  stage?: 1 | 2;
  z: number;
  depth?: number;
  mass?: number;
  p?: Point;
};
export type OutcomeKind = 'surface' | 'ridge' | 'bottom' | 'out-of-area' | 'timeout';
/** 模型对轨迹终态的预测分类（证据等级在 mission 层另行映射）。 */
export type PredictedClass =
  | 'surface'
  | 'surface-after-oscillation'
  | 'trapped-layer'
  | 'ridge'
  | 'bottom'
  | 'out-of-area'
  | 'timeout';

export type Trajectory = {
  config: BeaconConfig;
  outcome: OutcomeKind;
  classKind: PredictedClass;
  reversals: number;
  reversalLog: { t: number; z: number }[];
  bandDwell: number;
  coreDwell: number;
  bandRange: [number | null, number | null];
  duration: number;
  endPos: Point;
  events: TrajEvent[];
  samples: TrajSample[];
  surface: { t: number; p: Point } | null;
  firedStages: [boolean, boolean];
  nodes: CtdNode[];
};

/** 软浮囊体积随环境压力按玻意耳定律压缩：V(z)=V0·Patm/(Patm+ρgz)。 */
export function bladderVolumeAt(z: number, nodes: CtdNode[] = CTD_NODES, hw: Hardware = HARDWARE): number {
  const rho = profileAt(nodes, Math.max(0, z), 'rho');
  const pr = (PATm + rho * G * Math.max(0, z)) / PATm;
  return hw.bladderV0 / pr;
}

/**
 * 确定性积分一条上升轨迹。
 * 垂直方向：刚性浮体 + 压缩软囊的浮力 − 总重 − 二次/线性阻力；
 * 水平方向：按当前深度层的横流矢量逐子步平流；
 * 两个压力档在上升穿越设定深度时各抛一次配重，不可逆。
 */
export function simulateBeacon(
  cfg: BeaconConfig,
  nodes: CtdNode[] = CTD_NODES,
  hw: Hardware = HARDWARE,
): Trajectory {
  const point = { ...cfg.point };
  let z = cfg.depth;
  let v = hw.releaseKick; // 向上为正
  let p: Point = { ...point };
  let mass = hw.dryMass + hw.ballast1 + hw.ballast2;
  const fired: [boolean, boolean] = [false, false];
  const stageDepth = [cfg.d1, cfg.d2];
  const stageMass = [hw.ballast1, hw.ballast2];

  const events: TrajEvent[] = [];
  const samples: TrajSample[] = [];
  const reversalLog: { t: number; z: number }[] = [];
  let t = 0;
  let reversals = 0;
  let lastDir = 0;
  let bandDwell = 0;
  let coreDwell = 0;
  let zLo = Infinity;
  let zHi = -Infinity;
  let sampleAcc = 0;
  let outcome: OutcomeKind | null = null;
  let endPos: Point = { ...p };
  const h = hw.substep;

  const pushSample = () => {
    samples.push({
      t: +t.toFixed(1), z: +z.toFixed(2), x: +p.x.toFixed(1), y: +p.y.toFixed(1),
      v: +v.toFixed(3), mass: +mass.toFixed(3), bladder: +bladderVolumeAt(z, nodes, hw).toFixed(7),
    });
  };

  while (t < hw.maxTime) {
    // 压力触发档（上升穿越阈值即动作；振荡后回沉不会复位——不可逆）
    for (let i = 0; i < 2; i++) {
      if (!fired[i] && z <= stageDepth[i]) {
        fired[i] = true;
        mass -= stageMass[i];
        events.push({
          t: +t.toFixed(1), kind: 'jettison', stage: (i + 1) as 1 | 2,
          z: +z.toFixed(1), depth: stageDepth[i], mass: +mass.toFixed(3),
        });
      }
    }

    sampleAcc += h;
    if (sampleAcc >= hw.sampleDt - 1e-9) {
      sampleAcc -= hw.sampleDt;
      pushSample();
    }

    const rho = profileAt(nodes, z, 'rho');
    const pratio = (PATm + rho * G * Math.max(0, z)) / PATm;
    const bladderV = hw.bladderV0 / pratio;
    const buoyMass = rho * (hw.hullVolume + bladderV);
    const acc = G * (buoyMass - mass) / mass
      - (hw.dragK / mass) * v * Math.abs(v)
      - (hw.linearDrag / mass) * v;
    v += acc * h;
    z -= v * h;

    const cu = profileAt(nodes, Math.max(0, z), 'u');
    const cv = profileAt(nodes, Math.max(0, z), 'v');
    p = { x: p.x + cu * h, y: p.y + cv * h };
    t += h;

    // 跃层内的反复升沉统计（方向反转 + 层内驻留）
    const dir = v > 0.05 ? 1 : v < -0.05 ? -1 : 0;
    const inBand = z <= PYCNOLINE.hi && z >= PYCNOLINE.lo;
    const inCore = z <= PYCNOLINE.coreHi && z >= PYCNOLINE.coreLo;
    if (inBand) {
      bandDwell += h;
      zLo = Math.min(zLo, z);
      zHi = Math.max(zHi, z);
      if (dir !== 0) {
        if (lastDir !== 0 && dir !== lastDir) {
          reversals++;
          reversalLog.push({ t: +t.toFixed(0), z: +z.toFixed(0) });
        }
        lastDir = dir;
      }
    }
    if (inCore) coreDwell += h;

    if (z <= 0) {
      z = 0;
      outcome = 'surface';
      endPos = { ...p };
      events.push({ t: +t.toFixed(1), kind: 'surface', z: 0, p: { ...p } });
      samples.push({ t: +t.toFixed(1), z: 0, x: +p.x.toFixed(1), y: +p.y.toFixed(1), v: 0, mass: +mass.toFixed(3), bladder: hw.bladderV0 });
      break;
    }
    if (z >= seabed(p) - 2) {
      outcome = 'bottom';
      endPos = { ...p };
      events.push({ t: +t.toFixed(1), kind: 'bottom', z: +z.toFixed(0), p: { ...p } });
      break;
    }
    if (blocked(p)) {
      outcome = 'ridge';
      endPos = { ...p };
      events.push({ t: +t.toFixed(1), kind: 'ridge', z: +z.toFixed(0), p: { ...p } });
      break;
    }
    // 仿真域比海图略大；飞出海图作业区仍保留轨迹用于证据判定
    if (p.x < -260 || p.x > 1220 || p.y < -260 || p.y > 820) {
      outcome = 'out-of-area';
      endPos = { ...p };
      events.push({ t: +t.toFixed(1), kind: 'out-of-area', z: +z.toFixed(0), p: { ...p } });
      break;
    }
  }
  if (!outcome) {
    outcome = 'timeout';
    endPos = { ...p };
  }

  const oscillated = reversals >= 3 && bandDwell >= 900;
  let classKind: PredictedClass;
  if (outcome === 'surface') classKind = oscillated ? 'surface-after-oscillation' : 'surface';
  else if (outcome === 'ridge') classKind = 'ridge';
  else if (outcome === 'bottom') classKind = 'bottom';
  else if (outcome === 'out-of-area') classKind = oscillated ? 'trapped-layer' : 'out-of-area';
  else classKind = oscillated ? 'trapped-layer' : 'timeout';

  const surfaceEv = events.find(e => e.kind === 'surface');
  return {
    config: { ...cfg, point: { ...point } },
    outcome,
    classKind,
    reversals,
    reversalLog,
    bandDwell: +bandDwell.toFixed(0),
    coreDwell: +coreDwell.toFixed(0),
    bandRange: [isFinite(zLo) ? +zLo.toFixed(0) : null, isFinite(zHi) ? +zHi.toFixed(0) : null],
    duration: +t.toFixed(0),
    endPos: { x: +endPos.x.toFixed(1), y: +endPos.y.toFixed(1) },
    events,
    samples,
    surface: surfaceEv ? { t: surfaceEv.t, p: surfaceEv.p! } : null,
    firedStages: fired,
    nodes,
  };
}

/** 证据三分类：有可证出水位置 / 可证困在水层 / 证据不足。 */
export type EvidenceClass = 'surfaced' | 'trapped' | 'insufficient';
export function evidenceOf(traj: Trajectory): EvidenceClass {
  if (traj.outcome === 'surface') return 'surfaced';
  if (traj.classKind === 'trapped-layer') return 'trapped';
  if (traj.outcome === 'out-of-area' && traj.reversals >= 3) return 'trapped';
  return 'insufficient';
}

export const EVIDENCE_META: Record<EvidenceClass | 'pending', { label: string; color: string; short: string }> = {
  surfaced: { label: '有可证出水位置', color: '#86ffd9', short: '已出水' },
  trapped: { label: '可证困在水层', color: '#f1c589', short: '层内困阻' },
  insufficient: { label: '证据不足', color: '#c3ccd2', short: '证据不足' },
  pending: { label: '遥测追踪中', color: '#7fb6c4', short: '追踪中' },
};
