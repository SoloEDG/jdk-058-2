import type { Point } from '../../../shared/geometry';
import { CTD_STATIONS, type CtdNode } from './ctd';
import { HARDWARE, simulateBeacon, type Trajectory } from './physics';

export type BatchTrack = {
  key: string;
  label: string;
  tag: 'grid' | 'scenario';
  predicted: Trajectory['classKind'];
  color: string;
  traj: Trajectory;
};

export function classColor(kind: Trajectory['classKind']): string {
  switch (kind) {
    case 'surface': return '#6fe3c2';
    case 'surface-after-oscillation': return '#a9f5d8';
    case 'trapped-layer': return '#f1c589';
    case 'ridge': return '#e88a7a';
    case 'bottom': return '#9aa7ad';
    case 'out-of-area': return '#b9a7e8';
    default: return '#8aa0a8';
  }
}

const D1_GRID = [700, 520, 380, 280, 210, 170, 140, 115, 95];
const D2_GRID = [620, 460, 340, 250, 190, 150, 120, 95, 75, 55, 35];

/**
 * 用实测水层资料绘出一批“允许的上升轨迹”：
 * 固定投放点/深度与同一载重，遍历两个压力脱离档的设定网格，
 * 另附三个标定情景（深档穿跃 / 浅档层困 / 西脊撞流）。
 */
export function buildBatch(release: { point: Point; depth: number }, nodes: CtdNode[]): BatchTrack[] {
  const tracks: BatchTrack[] = [];
  let gi = 0;
  for (const d1 of D1_GRID) {
    if (d1 >= release.depth - 10) continue;
    for (const d2 of D2_GRID) {
      if (d2 >= d1 - 10) continue;
      const traj = simulateBeacon({ point: release.point, depth: release.depth, d1, d2 }, nodes);
      gi++;
      tracks.push({
        key: `grid-${gi}`,
        label: `档 ${d1}/${d2}`,
        tag: 'grid',
        predicted: traj.classKind,
        color: classColor(traj.classKind),
        traj,
      });
    }
  }
  const westStation = CTD_STATIONS.find(s => s.id === 'st-west-ridge')!.point;
  const scenarios: { key: string; label: string; cfg: { point: Point; depth: number; d1: number; d2: number } }[] = [
    { key: 'scn-punch', label: '情景 · 深档穿跃', cfg: { point: { ...release.point }, depth: release.depth, d1: 262, d2: 182 } },
    { key: 'scn-trap', label: '情景 · 浅档层困', cfg: { point: { ...release.point }, depth: release.depth, d1: 80, d2: 50 } },
    { key: 'scn-ridge', label: '情景 · 西脊撞流', cfg: { point: { ...westStation }, depth: 320, d1: 80, d2: 50 } },
  ];
  for (const s of scenarios) {
    // 情景轨迹始终基于当前解析剖面（复测后批次方案同步更新）
    const traj = simulateBeacon(s.cfg, nodes, HARDWARE);
    tracks.push({ key: s.key, label: s.label, tag: 'scenario', predicted: traj.classKind, color: classColor(traj.classKind), traj });
  }
  return tracks;
}

/** 可一键载入 A/B 槽位的预置方案。 */
export type PresetId = 'standard' | 'diverge' | 'ridge';
export type Preset = {
  id: PresetId;
  name: string;
  description: string;
  release: { point: Point; depth: number };
  slots: { A: { d1: number; d2: number }; B: { d1: number; d2: number } };
};
export const PRESETS: Preset[] = [
  {
    id: 'standard',
    name: '标准回收演练',
    description: 'A 深档早穿（西区出水）；B 跃层内迟档、经升沉后晚出水（东区漂移）。',
    release: { point: { x: 232, y: 452 }, depth: 320 },
    slots: { A: { d1: 262, d2: 182 }, B: { d1: 118, d2: 64 } },
  },
  {
    id: 'diverge',
    name: '跃层分歧',
    description: '同点同深同载重：A 双深档穿出密度跃层；B 双浅档在层内反复升沉、无法出水。',
    release: { point: { x: 232, y: 452 }, depth: 320 },
    slots: { A: { d1: 262, d2: 182 }, B: { d1: 80, d2: 50 } },
  },
  {
    id: 'ridge',
    name: '西脊撞流',
    description: '投放点移至西脊站；B 浅档滞留强横流层，被带入西脊，最后信号止于脊缘。',
    release: { point: { x: 120, y: 280 }, depth: 320 },
    slots: { A: { d1: 240, d2: 170 }, B: { d1: 80, d2: 50 } },
  },
];
