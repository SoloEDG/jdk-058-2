import type { Point } from '../../../shared/geometry';
import { DOCK } from '../../../shared/geometry';

/** 潜航器 ROV-07 在北沟调查航次实际记录的 CTD 水层剖面（18 个层位）。
 *  z：深度 m（海面 0，向下为正）；rho：密度 kg/m³；temp：水温 °C；
 *  u：东向横流 m/s（海图 +x）；v：南向横流 m/s（海图 +y，正北朝上故 y 向下为南）。 */
export type CtdNode = { z: number; rho: number; temp: number; u: number; v: number };

export const CTD_NODES: CtdNode[] = [
  { z: 0,    rho: 1022.80, temp: 21.0, u: 0.30, v: 0.06 },
  { z: 15,   rho: 1022.90, temp: 19.5, u: 0.28, v: 0.05 },
  { z: 35,   rho: 1023.15, temp: 15.0, u: -0.16, v: -0.08 },
  { z: 60,   rho: 1023.70, temp: 11.0, u: -0.18, v: -0.06 },
  { z: 90,   rho: 1024.20, temp: 8.0,  u: 0.20, v: 0.07 },
  { z: 105,  rho: 1024.90, temp: 6.8,  u: 0.34, v: 0.10 },
  { z: 118,  rho: 1026.40, temp: 5.6,  u: 0.42, v: 0.07 },
  { z: 128,  rho: 1028.20, temp: 4.9,  u: 0.44, v: 0.05 },
  { z: 140,  rho: 1029.00, temp: 4.4,  u: 0.40, v: 0.04 },
  { z: 155,  rho: 1029.40, temp: 4.0,  u: 0.34, v: 0.03 },
  { z: 175,  rho: 1029.45, temp: 3.6,  u: 0.28, v: 0.02 },
  { z: 200,  rho: 1029.42, temp: 3.3,  u: 0.20, v: 0.02 },
  { z: 240,  rho: 1029.40, temp: 3.1,  u: 0.10, v: 0.08 },
  { z: 300,  rho: 1029.42, temp: 2.9,  u: 0.04, v: 0.12 },
  { z: 420,  rho: 1029.46, temp: 2.8,  u: -0.20, v: 0.10 },
  { z: 600,  rho: 1029.55, temp: 2.6,  u: 0.08, v: -0.04 },
  { z: 900,  rho: 1029.65, temp: 2.5,  u: 0.08, v: -0.04 },
  { z: 1200, rho: 1029.72, temp: 2.4,  u: 0.06, v: -0.03 },
  { z: 1500, rho: 1029.80, temp: 2.3,  u: 0.06, v: -0.02 },
];

export type LayerBand = { id: string; name: string; z0: number; z1: number; hint: string };
export const LAYERS: LayerBand[] = [
  { id: 'surface', name: '表层混合层', z0: 0, z1: 35, hint: '暖水 · 表层流' },
  { id: 'upper', name: '上层水', z0: 35, z1: 90, hint: '温降 · 逆流' },
  { id: 'pycno', name: '强密度跃层', z0: 90, z1: 210, hint: '密度急升 · 横流核心' },
  { id: 'mid', name: '中层水', z0: 210, z1: 420, hint: '密度趋稳' },
  { id: 'deep', name: '深层水', z0: 420, z1: 900, hint: '近底层流' },
  { id: 'bottom', name: '近底水', z0: 900, z1: 1500, hint: '低温高密度' },
];

export const PYCNOLINE = { lo: 90, hi: 210, coreLo: 108, coreHi: 178 };
export const PROFILE_Z_MAX = 1500;

/** 潜航器记录/复测站位（海图坐标，1 px = 1 m）。 */
export type CtdStation = { id: string; name: string; point: Point; note: string };
export const CTD_STATIONS: CtdStation[] = [
  { id: 'st-dock', name: '母船锚点站', point: { ...DOCK }, note: 'ROV-07 出航剖面 CTD-07' },
  { id: 'st-mid', name: '北沟中站', point: { x: 232, y: 452 }, note: '默认信标投放基准' },
  { id: 'st-west-ridge', name: '西脊站', point: { x: 120, y: 280 }, note: '横流指向西脊南缘' },
  { id: 'st-east-ridge', name: '东海脊站', point: { x: 640, y: 360 }, note: '东海脊外缘水道' },
];
export const DEFAULT_RELEASE_POINT: Point = { x: 232, y: 452 };
export const DEFAULT_RELEASE_DEPTH = 320;

/** 一次密度复测记录。 */
export type Remeasure = {
  id: string;
  time: number;        // 任务时钟（秒）
  point: Point;
  z: number;           // 复测深度
  rho: number;         // 实测密度
  temp: number;
  version: number;     // 复测后的剖面版本
};

export function profileAt(nodes: CtdNode[], z: number, key: 'rho' | 'temp' | 'u' | 'v'): number {
  if (z <= nodes[0].z) return nodes[0][key];
  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i];
    const b = nodes[i + 1];
    if (z <= b.z) {
      const f = (z - a.z) / (b.z - a.z);
      return a[key] + (b[key] - a[key]) * f;
    }
  }
  return nodes[nodes.length - 1][key];
}

function hash01(n: number): number {
  const h = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return h - Math.floor(h);
}

/** 确定性的局部密度异常场：西脊附近存在高密度水团，热泉羽流上方偏暖偏轻。 */
export function densityAnomaly(p: Point, z: number): number {
  const westLens = Math.exp(-(((p.x - 120) / 260) ** 2 + ((p.y - 280) / 220) ** 2));
  const coreDepth = Math.exp(-(((z - 128) / 55) ** 2));
  const ventWarm = Math.exp(-(((p.x - 700) / 180) ** 2 + ((p.y - 229) / 160) ** 2));
  const upperDepth = Math.exp(-(((z - 60) / 120) ** 2));
  return 0.9 * westLens * coreDepth - 0.7 * ventWarm * upperDepth;
}

/** 模拟 CTD 现场复测：基准剖面 + 局部异常 + 固定仪器噪声（无随机数，结果可复现）。 */
export function measureDensity(p: Point, z: number): { rho: number; temp: number } {
  const noise = (hash01(p.x * 1.7 + p.y * 2.3 + z * 0.31) - 0.5) * 0.12;
  const rho = profileAt(CTD_NODES, z, 'rho') + densityAnomaly(p, z) + noise;
  const temp = profileAt(CTD_NODES, z, 'temp') + (densityAnomaly(p, z) < 0 ? 0.6 : -0.2) + (hash01(z + p.x) - 0.5) * 0.1;
  return { rho: Number(rho.toFixed(3)), temp: Number(temp.toFixed(2)) };
}

/**
 * 依据复测记录解析某投放点使用的剖面：
 * 每条复测按水平距离（320 m 尺度）与深度高斯核（45 m 尺度）把密度修正扩散到层位上。
 * 已释放信标保存的是释放时刻解析出的节点快照，不再受后续复测影响。
 */
export function resolveProfile(remeasures: Remeasure[], point: Point): CtdNode[] {
  const nodes = CTD_NODES.map(n => ({ ...n }));
  for (const rm of remeasures) {
    const baseRho = profileAt(CTD_NODES, rm.z, 'rho');
    const delta = rm.rho - baseRho;
    const dH = Math.hypot(rm.point.x - point.x, rm.point.y - point.y);
    const wH = Math.exp(-(dH * dH) / (2 * 320 * 320));
    if (wH < 0.02) continue;
    for (const n of nodes) {
      const wZ = Math.exp(-(((n.z - rm.z) / 45) ** 2));
      n.rho = Number((n.rho + delta * wH * wZ).toFixed(4));
    }
  }
  return nodes;
}

export const BASE_SURVEY_VERSION = 1;
