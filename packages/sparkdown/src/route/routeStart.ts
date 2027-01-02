import type { Vm } from "../vm";
import { nextRouteId } from "./routeCandidates";
import { extendTrail } from "./routeTrail";
import type {
  RouteResumePoint,
  RouteStart,
  SearchNode,
  SearchOptions,
} from "./routeTypes";
import { enterStart, type SearchStates } from "./searchStates";

const makeStartNode = (
  vm: Vm,
  states: SearchStates,
  from: string,
  start?: RouteStart,
): SearchNode => {
  enterStart(vm, from, start);
  const { state } = states.fork();
  states.hold(state);
  return {
    state,
    seq: "",
    steps: null,
    decisions: null,
    conditions: null,
    choices: null,
    overrides: [],
    forced: 0,
    playedLeft: 0,
    route: nextRouteId(),
    work: -1,
  };
};

const makeResumeNode = (resumeFrom: RouteResumePoint): SearchNode => ({
  state: resumeFrom.state,
  seq: resumeFrom.steps.at(-1)?.seq ?? "",
  steps: extendTrail(null, resumeFrom.steps),
  decisions: extendTrail(null, resumeFrom.decisions),
  conditions: extendTrail(null, resumeFrom.conditions),
  choices: extendTrail(null, resumeFrom.choices),
  overrides: [],
  forced: 0,
  playedLeft: 0,
  route: nextRouteId(),
  work:
    resumeFrom.charge === undefined || resumeFrom.charge.work < 0
      ? -1
      : Math.max(0, resumeFrom.charge.work - 1),
});

export const firstNode = (
  vm: Vm,
  states: SearchStates,
  from: string,
  options: SearchOptions | undefined,
): SearchNode =>
  options?.resumeFrom
    ? makeResumeNode(options.resumeFrom)
    : makeStartNode(vm, states, from, options?.start);
