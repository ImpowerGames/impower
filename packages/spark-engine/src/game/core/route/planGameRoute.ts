import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import { START_FLOW_NAME } from "@impower/sparkdown/src/program/ProgramSymbols";
import {
  startSettingKey,
  type StartSetting,
} from "@impower/sparkdown/src/program/startingValueLiterals";
import {
  planRoute,
  type RoutePlan,
  type RouteStart,
  type SearchOptions,
} from "@impower/sparkdown/src/route";
import type { Vm } from "@impower/sparkdown/src/vm";
import { storyPositions } from "../utils/storyPositions";

export type RouteBudget = Pick<
  SearchOptions,
  | "maxSteps"
  | "maxNodes"
  | "searchTimeout"
  | "callerResetsStory"
  | "resumeFrom"
  | "levelZeroStore"
  | "pins"
  | "played"
  | "callDepthLimit"
> & {
  startPlans?: (from: string) => StartSetting | undefined;
};

const routeStart = (
  root: ProgramRoot,
  from: string,
  plan: StartSetting,
): RouteStart => ({
  key: startSettingKey(plan),
  enter: (vm) => {
    if (
      from === START_FLOW_NAME &&
      !plan.args?.length &&
      !vm.reseed(plan.seed).ok
    ) {
      vm.reset(plan.seed);
    }
    if (storyPositions(vm, root).startFlow(from, plan.args, plan)) {
      throw new Error(`Path not found: '${from}'`);
    }
  },
});

export const planGameRoute = (
  vm: Vm,
  root: ProgramRoot,
  from: string,
  to: ProgramAddress,
  budget?: RouteBudget,
): RoutePlan | null => {
  const { startPlans, ...rest } = budget ?? {};
  const plan = startPlans?.(from);
  return planRoute(vm, root, from, to, {
    ...rest,
    ...(plan ? { start: routeStart(root, from, plan) } : {}),
    stayWithinKnot: true,
  });
};
