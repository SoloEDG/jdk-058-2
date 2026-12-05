import { DOCK, distance, type Point } from '../../../shared/geometry';
import { HARDWARE, type Trajectory } from './physics';

/** 母船（潮痕号）的作业参数：自有移动范围、航速、滑道作业与每次整备时间。 */
export type ShipParams = {
  range: number;       // 以母船锚点为中心的最大活动半径 (m)
  speed: number;       // 巡航速度 (m/s，海图 1px=1m)
  recover: number;     // 单只信标滑道回收作业时长 (s)
  turnaround: number;   // 每次回收后的整备时长 (s)，整备完成才能回收下一只
  zoneRadius: number;  // 等待区（站位圈）半径 (m)
};

export const SHIP_DEFAULT: ShipParams = {
  range: 460,
  speed: 4.4,
  recover: 110,
  turnaround: 240,
  zoneRadius: 82,
};

/** 一只出水信标的最宽回收窗：从出水时刻起，到表面漂移超出母船活动范围或表面工作寿命止。 */
export type RecoveryWindow = {
  id: string;
  start: number;        // 出水时刻（任务时钟秒，相对各自释放）
  end: number;          // 窗尾
  width: number;
  driftU: number;       // 表层流 m/s
  driftV: number;
  startPos: Point;      // 出水位置
  endPos: Point;        // 窗尾漂移位置
  zone: Point;          // 等待区中心（窗中点位置）
};

export function recoveryWindow(id: string, traj: Trajectory, ship: ShipParams): RecoveryWindow | null {
  if (!traj.surface) return null;
  const nodes = traj.nodes;
  const u = nodes[0].u;
  const v = nodes[0].v;
  const s = traj.surface.p;
  const t0 = traj.surface.t;
  const posAt = (tau: number): Point => ({ x: s.x + u * tau, y: s.y + v * tau });
  const inRange = (tau: number) => distance(posAt(tau), DOCK) <= ship.range;
  let end = HARDWARE.surfaceLife;
  if (!inRange(end)) {
    let lo = 0;
    let hi = end;
    for (let i = 0; i < 48; i++) {
      const mid = (lo + hi) / 2;
      if (inRange(mid)) lo = mid;
      else hi = mid;
    }
    end = lo;
  }
  const endPos = posAt(end);
  const zone = posAt(end / 2);
  return { id, start: t0, end: t0 + end, width: end, driftU: u, driftV: v, startPos: { ...s }, endPos, zone };
}

export type PlanLeg = {
  id: string;
  from: Point;
  to: Point;
  depart: number;
  arrive: number;
  distance: number;
  duration: number; // 换区/航渡耗时
};
export type PlanOp = {
  id: string;
  kind: 'recover' | 'turnaround';
  start: number;
  end: number;
  pos?: Point;
};
export type RecoveryPlan = {
  order: string[];
  feasible: boolean;
  reason: string | null;
  legs: PlanLeg[];
  ops: PlanOp[];
  finish: number;
  totalTransit: number;
};
export type PlanTarget = { id: string; win: RecoveryWindow };

/**
 * 求母船从 (shipPos, now) 出发，以 ship.speed 拦截随表层流漂移的信标的最早回收时刻。
 * 解移动目标相遇二次方程；回收作业必须完整落在回收窗内，且拦截点在母船活动范围内。
 */
function earliestIntercept(
  win: RecoveryWindow,
  shipPos: Point,
  tStart: number,
  ship: ShipParams,
): { T: number; pos: Point } | null {
  const sx = win.startPos.x;
  const sy = win.startPos.y;
  const u = win.driftU;
  const v = win.driftV;
  const t0 = win.start;
  const rmin = Math.max(tStart, win.start);
  // 目标在绝对时刻 T 的位置 = (sx + u(T-t0), sy + v(T-t0))
  const A = sx - u * t0 - shipPos.x;
  const B = sy - v * t0 - shipPos.y;
  const a = u * u + v * v - ship.speed * ship.speed;
  const b = 2 * (A * u + B * v + ship.speed * ship.speed * tStart);
  const c = A * A + B * B - ship.speed * ship.speed * tStart * tStart;
  const candidates: number[] = [rmin];
  const disc = b * b - 4 * a * c;
  if (Math.abs(a) > 1e-9 && disc >= 0) {
    const sq = Math.sqrt(disc);
    candidates.push((-b - sq) / (2 * a), (-b + sq) / (2 * a));
  } else if (Math.abs(a) <= 1e-9 && Math.abs(b) > 1e-9) {
    candidates.push(-c / b);
  }
  // 升序去重，取第一个同时满足：不早于最早时刻、作业落在窗内、航行可达、拦截点在活动范围内
  const unique = [...new Set(candidates.filter(T => Number.isFinite(T)))].sort((x, y) => x - y);
  for (const T of unique) {
    if (T < rmin - 1e-6) continue;
    if (T + ship.recover > win.end + 1e-6) continue;
    const pos = { x: sx + u * (T - t0), y: sy + v * (T - t0) };
    if (distance(pos, DOCK) > ship.range + 1) continue;
    const travelNeed = distance(shipPos, pos);
    const travelHave = ship.speed * (T - tStart);
    if (travelNeed > travelHave + 0.5) continue;
    return { T, pos };
  }
  return null;
}

/** 按指定顺序编排单滑道串行回收计划（含换区航渡与整备）。 */
export function buildPlan(
  targets: PlanTarget[],
  ship: ShipParams,
  now = 0,
  shipPos: Point = DOCK,
  order?: string[],
): RecoveryPlan {
  const available = targets.filter(t => t.win);
  const ids = order ?? available.map(t => t.id);
  const byId = new Map(available.map(t => [t.id, t]));
  const legs: PlanLeg[] = [];
  const ops: PlanOp[] = [];
  let t = now;
  let pos: Point = { ...shipPos };
  let feasible = true;
  let reason: string | null = null;
  let totalTransit = 0;

  for (const id of ids) {
    const target = byId.get(id);
    if (!target) continue;
    const hit = earliestIntercept(target.win, pos, t, ship);
    if (!hit) {
      feasible = false;
      reason = `信标 ${id} 的最宽回收窗 [${Math.round(target.win.start)}–${Math.round(target.win.end)} s] 内，单船无法完成拦截与 ${ship.recover} s 滑道作业`;
      break;
    }
    const legDist = distance(pos, hit.pos);
    const legDur = legDist / ship.speed;
    totalTransit += legDur;
    const depart = Math.max(t, hit.T - legDur);
    legs.push({
      id, from: { ...pos }, to: { ...hit.pos },
      depart: +depart.toFixed(0), arrive: +hit.T.toFixed(0),
      distance: Math.round(legDist), duration: Math.round(legDur),
    });
    ops.push({ id, kind: 'recover', start: +hit.T.toFixed(0), end: +(hit.T + ship.recover).toFixed(0), pos: { ...hit.pos } });
    t = hit.T + ship.recover + ship.turnaround;
    ops.push({ id, kind: 'turnaround', start: +(hit.T + ship.recover).toFixed(0), end: +t.toFixed(0) });
    pos = { ...hit.pos };
  }
  return { order: ids, feasible, reason, legs, ops, finish: Math.round(t), totalTransit: Math.round(totalTransit) };
}

/** 自动顺序：按实际/预测出水时刻先后。 */
export function autoOrder(targets: PlanTarget[]): string[] {
  return [...targets].sort((a, b) => a.win.start - b.win.start).map(t => t.id);
}

export function planAllOrders(targets: PlanTarget[], ship: ShipParams, now = 0, shipPos: Point = DOCK) {
  const auto = buildPlan(targets, ship, now, shipPos, autoOrder(targets));
  const permutations: string[][] = [];
  if (targets.length === 2) {
    const [a, b] = targets.map(t => t.id);
    permutations.push([a, b], [b, a]);
  } else {
    permutations.push(auto.order);
  }
  const byOrder = new Map<string, RecoveryPlan>();
  for (const o of permutations) byOrder.set(o.join('→'), buildPlan(targets, ship, now, shipPos, o));
  return { auto, byOrder };
}

/** 执行中的母船位置：按计划航段在任务时钟上插值。 */
export function shipPositionAt(plan: RecoveryPlan | null, clock: number): { pos: Point; heading: number; phase: string } {
  if (!plan || plan.legs.length === 0) return { pos: { ...DOCK }, heading: -0.16, phase: '母船锚点待命' };
  for (const leg of plan.legs) {
    if (clock < leg.depart) return { pos: { ...leg.from }, heading: Math.atan2(leg.to.y - leg.from.y, leg.to.x - leg.from.x), phase: `待命 · 准备前往 ${leg.id} 等待区` };
    if (clock <= leg.arrive) {
      const f = leg.arrive === leg.depart ? 1 : (clock - leg.depart) / (leg.arrive - leg.depart);
      const pos = { x: leg.from.x + (leg.to.x - leg.from.x) * f, y: leg.from.y + (leg.to.y - leg.from.y) * f };
      return { pos, heading: Math.atan2(leg.to.y - leg.from.y, leg.to.x - leg.from.x), phase: `换区航渡 → 信标 ${leg.id}` };
    }
  }
  const lastRecover = [...plan.ops].reverse().find(o => o.kind === 'recover');
  if (lastRecover && clock >= lastRecover.start && clock <= lastRecover.end) {
    return { pos: lastRecover.pos ?? DOCK, heading: 0, phase: `滑道回收 ${lastRecover.id}` };
  }
  const last = plan.legs[plan.legs.length - 1];
  return { pos: { ...last.to }, heading: 0, phase: '本次部署完成' };
}

/** 双船并行的理论 makespan（用于说明“等待区不重叠 ≠ 需要两艘船”）。 */
export function dualShipMakespan(targets: PlanTarget[], ship: ShipParams): number {
  return Math.round(Math.max(...targets.map(t => t.win.start + ship.recover)));
}
