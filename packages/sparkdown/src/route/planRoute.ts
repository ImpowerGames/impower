import {
  TOP_LEVEL_START,
  type ProgramAddress,
} from "../compiler/types/programAddress";
import type { ProgramRoot } from "../program/ProgramRoot";
import type { Vm } from "../vm";
import { planRouteFaithful } from "./planRouteFaithful";
import { planRouteFallback } from "./planRouteFallback";
import { NO_PINS, playedLeftOn } from "./routePins";
import { forcedOn } from "./routeTrail";
import type { RoutePlan, SearchOptions } from "./routeTypes";
import { resetSearchStats } from "./searchRunner";

const searchRoute = (
  vm: Vm,
  root: ProgramRoot,
  from: string,
  to: ProgramAddress,
  options?: SearchOptions,
): RoutePlan | null => {
  if (to === TOP_LEVEL_START) {
    resetSearchStats();
    vm.setDecisions([]);
    if (!vm.standing().untouched) {
      vm.reset();
    }
    return null;
  }
  if (options?.resumeFrom && !options.resumeFrom.charge) {
    const route = planRouteFallback(vm, root, from, to, options);
    return route ? { ...route, fallback: true } : null;
  }
  const faithful = planRouteFaithful(vm, root, from, to, options);
  if (faithful || options?.resumeFrom) {
    return faithful;
  }
  const route = planRouteFallback(vm, root, from, to, options);
  return route ? { ...route, fallback: true } : null;
};

const costsMoreThanResumed = (
  route: RoutePlan,
  { resumeFrom, played = NO_PINS }: SearchOptions,
): boolean => {
  const cost = resumeFrom?.resumedCost;
  return (
    cost !== undefined &&
    (forcedOn(route.decisions) > cost.forced ||
      playedLeftOn(route.choices, played) > cost.playedLeft)
  );
};

export const planRoute = (
  vm: Vm,
  root: ProgramRoot,
  from: string,
  to: ProgramAddress,
  options?: SearchOptions,
): RoutePlan | null => {
  const route = searchRoute(vm, root, from, to, options);
  if (!route || !options) {
    return route;
  }
  if (costsMoreThanResumed(route, options)) {
    return null;
  }
  const pins = options.pins?.key;
  const played = options.played?.key;
  return {
    ...route,
    ...(pins ? { pins } : {}),
    ...(played ? { played } : {}),
  };
};
