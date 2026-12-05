import { useCallback, useEffect, useMemo, useState } from 'react';
import { DOCK, type Point } from '../../../shared/geometry';
import { resolveProfile } from '../model/ctd';
import { buildBatch } from '../model/batch';
import { simulateBeacon } from '../model/physics';
import {
  autoOrder, buildPlan, planAllOrders, recoveryWindow, type PlanTarget, type RecoveryPlan,
} from '../model/recovery';
import {
  addRemeasure, applyPreset, clearRemeasures, createInitialState, downloadMissionJson,
  executePlan, releaseBoth, releaseSlot, resetMission, setOrderMode, setRelease, setShip,
  setSpeed, setStages, stopExecution, tickMission, togglePlay, shiftWindow,
  type BeaconMissionState, type SlotId, type SlotStages,
} from '../model/mission';
import type { PresetId } from '../model/batch';

export type EffectiveTarget = {
  id: SlotId;
  win: ReturnType<typeof recoveryWindow>;
  traj: ReturnType<typeof simulateBeacon>;
  released: boolean;
  releaseT: number;
};

export function useBeaconMission() {
  const [state, setState] = useState<BeaconMissionState>(createInitialState);

  useEffect(() => {
    if (!state.playing) return;
    const id = window.setInterval(() => {
      setState(s => tickMission(s, 0.1 * s.speed));
    }, 100);
    return () => window.clearInterval(id);
  }, [state.playing]);

  // 当前解析剖面：复测后变化；已释放信标使用各自快照，不受影响。
  const planNodes = useMemo(
    () => resolveProfile(state.remeasures, state.release.point),
    [state.remeasures, state.release.point],
  );

  const batch = useMemo(() => buildBatch(state.release, planNodes), [state.release, planNodes]);

  // 未释放槽位按当前方案+当前剖面做预测推演。
  const draftTrajs = useMemo(() => ({
    A: simulateBeacon({ point: state.release.point, depth: state.release.depth, ...state.slots.A.stages }, planNodes),
    B: simulateBeacon({ point: state.release.point, depth: state.release.depth, ...state.slots.B.stages }, planNodes),
  }), [state.release, state.slots.A.stages, state.slots.B.stages, planNodes]);

  // 两个槽位的有效回收目标：已释放用快照轨迹（绝对时钟平移），未释放用预测。
  const targets = useMemo<EffectiveTarget[]>(() => (['A', 'B'] as SlotId[]).map(id => {
    const slot = state.slots[id];
    if (slot.released) {
      const win = recoveryWindow(id, slot.released.traj, state.ship);
      return {
        id,
        win: win ? shiftWindow(win, slot.released.releaseT) : null,
        traj: slot.released.traj,
        released: true,
        releaseT: slot.released.releaseT,
      };
    }
    const traj = draftTrajs[id];
    return { id, win: recoveryWindow(id, traj, state.ship), traj, released: false, releaseT: 0 };
  }), [state.slots, state.ship, draftTrajs]);

  const planTargets = useMemo<PlanTarget[]>(
    () => targets.flatMap(t => (t.win ? [{ id: t.id as string, win: t.win }] : [])),
    [targets],
  );

  const orders = useMemo(() => planAllOrders(planTargets, state.ship, 0), [planTargets, state.ship]);

  const previewPlan: RecoveryPlan = useMemo(() => {
    if (state.orderMode === 'auto') return orders.auto;
    const key = state.orderMode.join('→');
    return orders.byOrder.get(key) ?? buildPlan(planTargets, state.ship, 0, undefined, state.orderMode);
  }, [state.orderMode, orders, planTargets, state.ship]);

  const displayPlan: RecoveryPlan | null = state.executing && state.activePlan ? state.activePlan : previewPlan;

  const actualOrder = useMemo(
    () => [...targets].filter(t => t.win).sort((a, b) => a.win!.start - b.win!.start).map(t => t.id),
    [targets],
  );
  const predictedOrder = useMemo(() => autoOrder(planTargets), [planTargets]);

  // ---- actions ----
  const act = useCallback((fn: (s: BeaconMissionState) => BeaconMissionState) => setState(fn), []);
  const onRelease = useCallback((id: SlotId) => act(s => releaseSlot(s, id)), [act]);
  const onReleaseBoth = useCallback(() => act(releaseBoth), [act]);
  const onStages = useCallback((id: SlotId, stages: SlotStages) => act(s => setStages(s, id, stages)), [act]);
  const onReleasePoint = useCallback((p: Point) => act(s => setRelease(s, { point: p })), [act]);
  const onReleaseDepth = useCallback((depth: number) => act(s => setRelease(s, { depth })), [act]);
  const onRemeasure = useCallback((p: Point, z: number) => act(s => addRemeasure(s, p, z)), [act]);
  const onClearRemeasures = useCallback(() => act(clearRemeasures), [act]);
  const onPreset = useCallback((id: PresetId) => act(s => applyPreset(s, id)), [act]);
  const onShip = useCallback((patch: Partial<BeaconMissionState['ship']>) => act(s => setShip(s, patch)), [act]);
  const onOrderMode = useCallback((mode: 'auto' | SlotId[]) => act(s => setOrderMode(s, mode)), [act]);
  const onSpeed = useCallback((speed: number) => act(s => setSpeed(s, speed)), [act]);
  const onTogglePlay = useCallback(() => act(togglePlay), [act]);
  const onExecute = useCallback(() => {
    setState(s => {
      // 以当前时钟与所选顺序重建可执行计划；已释放用快照轨迹（平移到任务时钟），未释放用当前方案预测
      const nodes = resolveProfile(s.remeasures, s.release.point);
      const localTargets: PlanTarget[] = (['A', 'B'] as SlotId[]).flatMap(id => {
        const slot = s.slots[id];
        const traj = slot.released
          ? slot.released.traj
          : simulateBeacon({ point: s.release.point, depth: s.release.depth, ...slot.stages }, nodes);
        const win = recoveryWindow(id, traj, s.ship);
        if (!win) return [];
        const offset = slot.released ? slot.released.releaseT : 0;
        return [{ id, win: shiftWindow(win, offset) }];
      });
      const order = s.orderMode === 'auto' ? autoOrder(localTargets) : s.orderMode;
      const plan = buildPlan(localTargets, s.ship, s.clock, { ...DOCK }, order);
      return executePlan(s, plan);
    });
  }, []);
  const onStopExecution = useCallback(() => act(stopExecution), [act]);
  const onReset = useCallback(() => setState(resetMission()), []);
  const onExport = useCallback(() => {
    downloadMissionJson(state);
  }, [state]);

  return {
    state,
    planNodes,
    batch,
    draftTrajs,
    targets,
    planTargets,
    orders,
    previewPlan,
    displayPlan,
    actualOrder,
    predictedOrder,
    actions: {
      onRelease, onReleaseBoth, onStages, onReleasePoint, onReleaseDepth,
      onRemeasure, onClearRemeasures, onPreset, onShip, onOrderMode,
      onSpeed, onTogglePlay, onExecute, onStopExecution, onReset, onExport,
    },
  };
}

export type BeaconMissionApi = ReturnType<typeof useBeaconMission>;
