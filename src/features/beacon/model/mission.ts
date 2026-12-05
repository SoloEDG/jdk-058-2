import { DOCK, type Point } from '../../../shared/geometry';
import {
  BASE_SURVEY_VERSION, DEFAULT_RELEASE_DEPTH, DEFAULT_RELEASE_POINT,
  measureDensity, resolveProfile, type CtdNode, type Remeasure,
} from './ctd';
import {
  evidenceOf, simulateBeacon, type BeaconConfig, type EvidenceClass, type Trajectory,
} from './physics';
import { SHIP_DEFAULT, type RecoveryPlan, type ShipParams, type RecoveryWindow } from './recovery';
import { PRESETS, type PresetId } from './batch';

export type SlotId = 'A' | 'B';
export const SLOT_IDS: SlotId[] = ['A', 'B'];
export type SlotStages = { d1: number; d2: number };

export type LogKind =
  | 'system' | 'release' | 'jettison' | 'surface' | 'trap' | 'ridge' | 'bottom'
  | 'measure' | 'plan' | 'ship' | 'recover';

export type MissionLog = {
  id: string;
  t: number;
  kind: LogKind;
  text: string;
  pos?: Point;
  evidence?: EvidenceClass;
};

export type ReleasedBeacon = {
  id: SlotId;
  releaseT: number;
  config: BeaconConfig;
  surveyVersion: number;
  nodes: CtdNode[];
  traj: Trajectory;
  flushedEvents: number;
  evidence: EvidenceClass | 'pending';
  recovered: boolean;
  recoveryAt?: number;
};

export type SlotState = {
  stages: SlotStages;
  released: ReleasedBeacon | null;
};

export type BeaconMissionState = {
  clock: number;
  playing: boolean;
  speed: number;
  release: { point: Point; depth: number };
  slots: Record<SlotId, SlotState>;
  remeasures: Remeasure[];
  surveyVersion: number;
  ship: ShipParams;
  orderMode: 'auto' | SlotId[];
  activePlan: RecoveryPlan | null;
  executing: boolean;
  logs: MissionLog[];
  logSeq: number;
};

export function createInitialState(): BeaconMissionState {
  const std = PRESETS[0];
  return {
    clock: 0,
    playing: false,
    speed: 60,
    release: { point: { ...std.release.point }, depth: std.release.depth },
    slots: {
      A: { stages: { ...std.slots.A }, released: null },
      B: { stages: { ...std.slots.B }, released: null },
    },
    remeasures: [],
    surveyVersion: BASE_SURVEY_VERSION,
    ship: { ...SHIP_DEFAULT },
    orderMode: 'auto',
    activePlan: null,
    executing: false,
    logs: [{
      id: 'L0', t: 0, kind: 'system',
      text: '信标回收工位就绪 · 依据 ROV-07 实测 CTD 剖面设定投放深度与两档压力脱离档',
    }],
    logSeq: 1,
  };
}

function makeLog(seq: number, t: number, kind: LogKind, text: string, pos?: Point, evidence?: EvidenceClass): MissionLog {
  return { id: `L${seq}`, t, kind, text, pos, evidence };
}

/** 把相对释放的回收窗平移到任务时钟轴（已释放信标可能在 clock>0 时投放）。 */
export function shiftWindow(win: RecoveryWindow, offset: number): RecoveryWindow {
  if (offset === 0) return win;
  return { ...win, start: win.start + offset, end: win.end + offset };
}

/** 释放一只信标：锁定当前解析剖面快照，之后复测不再影响它。 */
export function releaseSlot(s: BeaconMissionState, id: SlotId): BeaconMissionState {
  const slot = s.slots[id];
  if (slot.released) return s;
  const nodes = resolveProfile(s.remeasures, s.release.point);
  const config: BeaconConfig = {
    point: { ...s.release.point },
    depth: s.release.depth,
    d1: slot.stages.d1,
    d2: slot.stages.d2,
  };
  const traj = simulateBeacon(config, nodes);
  const rb: ReleasedBeacon = {
    id,
    releaseT: s.clock,
    config,
    surveyVersion: s.surveyVersion,
    nodes,
    traj,
    flushedEvents: 0,
    evidence: 'pending',
    recovered: false,
  };
  const log = makeLog(
    s.logSeq, s.clock, 'release',
    `信标 ${id} 于 E ${Math.round(config.point.x)} · N ${Math.round(560 - config.point.y)}、深度 ${config.depth} m 释放 · 锁定 CTD v${s.surveyVersion} · 脱离档 ${config.d1}/${config.d2} m`,
    config.point,
  );
  return {
    ...s,
    playing: true,
    slots: { ...s.slots, [id]: { ...slot, released: rb } },
    logs: [log, ...s.logs],
    logSeq: s.logSeq + 1,
  };
}

export function releaseBoth(s: BeaconMissionState): BeaconMissionState {
  let next = releaseSlot(s, 'A');
  next = releaseSlot(next, 'B');
  return next;
}

export function applyPreset(s: BeaconMissionState, presetId: PresetId): BeaconMissionState {
  const preset = PRESETS.find(p => p.id === presetId) ?? PRESETS[0];
  if (SLOT_IDS.some(id => s.slots[id].released)) return s; // 已放出的信标按真实条件推进，不可改方案
  const logs = [makeLog(s.logSeq, s.clock, 'plan', `载入预置方案「${preset.name}」· ${preset.description}`), ...s.logs];
  return {
    ...s,
    release: { point: { ...preset.release.point }, depth: preset.release.depth },
    slots: {
      A: { stages: { ...preset.slots.A }, released: null },
      B: { stages: { ...preset.slots.B }, released: null },
    },
    activePlan: null,
    executing: false,
    logs,
    logSeq: s.logSeq + 1,
  };
}

export function addRemeasure(s: BeaconMissionState, point: Point, z: number): BeaconMissionState {
  const measured = measureDensity(point, z);
  const version = s.surveyVersion + 1;
  const rm: Remeasure = {
    id: `R${s.logSeq}`, time: s.clock, point: { ...point }, z,
    rho: measured.rho, temp: measured.temp, version,
  };
  const log = makeLog(
    s.logSeq, s.clock, 'measure',
    `CTD 复测 E ${Math.round(point.x)} · N ${Math.round(560 - point.y)}、${z} m：ρ=${measured.rho.toFixed(2)} kg/m³ · T=${measured.temp.toFixed(1)} °C · 剖面更新至 v${version}（未释放方案已重算）`,
    point,
  );
  return {
    ...s,
    surveyVersion: version,
    remeasures: [rm, ...s.remeasures],
    logs: [log, ...s.logs],
    logSeq: s.logSeq + 1,
    activePlan: s.executing ? s.activePlan : null,
  };
}

export function clearRemeasures(s: BeaconMissionState): BeaconMissionState {
  const log = makeLog(s.logSeq, s.clock, 'measure', '恢复 ROV-07 原始实测 CTD 剖面（清除全部复测修正）');
  return {
    ...s,
    surveyVersion: BASE_SURVEY_VERSION,
    remeasures: [],
    logs: [log, ...s.logs],
    logSeq: s.logSeq + 1,
    activePlan: s.executing ? s.activePlan : null,
  };
}

export function setStages(s: BeaconMissionState, id: SlotId, stages: SlotStages): BeaconMissionState {
  const slot = s.slots[id];
  if (slot.released) return s;
  return { ...s, slots: { ...s.slots, [id]: { ...slot, stages } } };
}

export function setRelease(s: BeaconMissionState, patch: Partial<{ point: Point; depth: number }>): BeaconMissionState {
  if (SLOT_IDS.some(id => s.slots[id].released)) return s;
  return { ...s, release: { ...s.release, ...patch } };
}

export function setShip(s: BeaconMissionState, patch: Partial<ShipParams>): BeaconMissionState {
  return { ...s, ship: { ...s.ship, ...patch } };
}

export function setOrderMode(s: BeaconMissionState, mode: 'auto' | SlotId[]): BeaconMissionState {
  return { ...s, orderMode: mode };
}

export function setSpeed(s: BeaconMissionState, speed: number): BeaconMissionState {
  return { ...s, speed };
}

export function togglePlay(s: BeaconMissionState): BeaconMissionState {
  return { ...s, playing: !s.playing };
}

export function executePlan(s: BeaconMissionState, plan: RecoveryPlan): BeaconMissionState {
  const log = makeLog(s.logSeq, s.clock, 'ship',
    `下达回收部署 · 顺序 ${plan.order.join(' → ')} · 单滑道串行 + 整备 ${s.ship.turnaround}s · 母船航速 ${s.ship.speed} m/s`,
    DOCK,
  );
  return { ...s, activePlan: plan, executing: true, playing: true, logs: [log, ...s.logs], logSeq: s.logSeq + 1 };
}

export function stopExecution(s: BeaconMissionState): BeaconMissionState {
  return { ...s, executing: false };
}

export function resetMission(): BeaconMissionState {
  return createInitialState();
}

/** 时钟推进：回放已释放信标遥测事件、判定证据、执行母船回收。 */
export function tickMission(s: BeaconMissionState, dtSim: number): BeaconMissionState {
  if (!s.playing) return s;
  const clock = s.clock + dtSim;
  let logs = s.logs;
  let logSeq = s.logSeq;
  const slots = { ...s.slots };
  const push = (kind: LogKind, text: string, pos?: Point, evidence?: EvidenceClass) => {
    logs = [makeLog(logSeq, clock, kind, text, pos, evidence), ...logs];
    logSeq++;
  };

  for (const id of SLOT_IDS) {
    const slot = s.slots[id];
    const rb = slot.released;
    if (!rb) continue;
    const tau = clock - rb.releaseT;
    let flushed = rb.flushedEvents;
    let evidence = rb.evidence;
    let recovered = rb.recovered;
    let recoveryAt = rb.recoveryAt;

    while (flushed < rb.traj.events.length && rb.traj.events[flushed].t <= tau) {
      const ev = rb.traj.events[flushed];
      flushed++;
      if (ev.kind === 'jettison') {
        push('jettison', `信标 ${id} 第 ${ev.stage} 档配重不可逆脱离 · 触发压力档 ${ev.depth} m（实际深度 ${Math.round(ev.z)} m）· 剩余质量 ${ev.mass?.toFixed(2)} kg`);
      } else if (ev.kind === 'surface' && ev.p) {
        evidence = 'surfaced';
        push('surface', `信标 ${id} 已出水 · 可证位置 E ${Math.round(ev.p.x)} · N ${Math.round(560 - ev.p.y)} · 上升用时 ${Math.round(ev.t)} s`, ev.p, 'surfaced');
      } else if (ev.kind === 'ridge' && ev.p) {
        evidence = 'insufficient';
        push('ridge', `信标 ${id} 航迹止于海脊（E ${Math.round(ev.p.x)} · N ${Math.round(560 - ev.p.y)}，深度 ${Math.round(ev.z)} m）· 撞击后信号中断，出水与层困均无法证实`, ev.p, 'insufficient');
      } else if (ev.kind === 'bottom' && ev.p) {
        evidence = 'insufficient';
        push('bottom', `信标 ${id} 沉底（E ${Math.round(ev.p.x)} · N ${Math.round(560 - ev.p.y)}）· 证据不足`, ev.p, 'insufficient');
      } else if (ev.kind === 'out-of-area' && ev.p) {
        if (rb.traj.reversals >= 3) {
          evidence = 'trapped';
          push('trap', `信标 ${id} 遥测在密度跃层内反复升沉 ${rb.traj.reversals} 次、层内驻留 ${rb.traj.bandDwell} s 后漂移出测绘区 · 判定可证困在水层`, ev.p, 'trapped');
        } else {
          evidence = 'insufficient';
          push('ridge', `信标 ${id} 漂移出测绘区（最后位置 E ${Math.round(ev.p.x)} · N ${Math.round(560 - ev.p.y)}）· 证据不足`, ev.p, 'insufficient');
        }
      }
    }

    // 推演结束仍无终态事件（timeout）：按升沉统计判定
    if (evidence === 'pending' && tau >= rb.traj.duration) {
      evidence = evidenceOf(rb.traj);
      if (evidence === 'trapped') {
        push('trap', `信标 ${id} 深度遥测显示在 ${rb.traj.bandRange[0]}–${rb.traj.bandRange[1]} m 层内反复升沉 ${rb.traj.reversals} 次 · 判定可证困在水层`, rb.traj.endPos, 'trapped');
      } else if (evidence === 'surfaced') {
        evidence = 'surfaced';
      } else {
        evidence = 'insufficient';
        push('system', `信标 ${id} 遥测结束，终态证据不足`, rb.traj.endPos, 'insufficient');
      }
    }

    // 母船滑道回收完成
    if (s.executing && s.activePlan && !recovered) {
      const op = s.activePlan.ops.find(o => o.id === id && o.kind === 'recover');
      if (op && clock >= op.end) {
        recovered = true;
        recoveryAt = op.end;
        if (evidence === 'pending') evidence = 'surfaced';
        push('recover', `母船一条回收滑道完成信标 ${id} 回收 · 位置 E ${Math.round(op.pos?.x ?? 0)} · N ${Math.round(560 - (op.pos?.y ?? 0))} · 随后整备 ${s.ship.turnaround} s`, op.pos, 'surfaced');
      }
    }

    if (flushed !== rb.flushedEvents || evidence !== rb.evidence || recovered !== rb.recovered) {
      slots[id] = { ...slot, released: { ...rb, flushedEvents: flushed, evidence, recovered, recoveryAt } };
    }
  }

  let executing = s.executing;
  if (s.executing && s.activePlan && clock >= s.activePlan.finish) {
    executing = false;
    push('ship', `回收部署完成 · 单滑道串行回收 ${s.activePlan.order.join('、')} · 总航渡 ${s.activePlan.totalTransit} s`);
  }

  const playing = clock >= 7200 ? false : s.playing;
  return { ...s, clock, playing, logs, logSeq, slots, executing };
}

export function exportMission(state: BeaconMissionState): string {
  const payload = {
    exportedAt: new Date().toISOString(),
    scenario: '潮痕 · 水下回收信标',
    clock: Math.round(state.clock),
    surveyVersion: state.surveyVersion,
    remeasures: state.remeasures,
    release: state.release,
    ship: state.ship,
    orderMode: state.orderMode,
    activePlan: state.activePlan,
    beacons: SLOT_IDS.map(id => {
      const slot = state.slots[id];
      const rb = slot.released;
      if (!rb) return { id, released: false, configuredStages: slot.stages };
      return {
        id, released: true, releaseT: rb.releaseT, surveyVersion: rb.surveyVersion,
        config: rb.config, evidence: rb.evidence, recovered: rb.recovered, recoveryAt: rb.recoveryAt,
        outcome: rb.traj.outcome, predictedClass: rb.traj.classKind,
        reversals: rb.traj.reversals, bandDwell: rb.traj.bandDwell, bandRange: rb.traj.bandRange,
        surface: rb.traj.surface, endPos: rb.traj.endPos,
        events: rb.traj.events, samples: rb.traj.samples,
        profile: rb.nodes,
      };
    }),
    logs: state.logs,
  };
  return JSON.stringify(payload, null, 2);
}

export function downloadMissionJson(state: BeaconMissionState) {
  const blob = new Blob([exportMission(state)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'tide-mark-beacon-recovery.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
