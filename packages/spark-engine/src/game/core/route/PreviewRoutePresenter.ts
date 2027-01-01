import { alternatorSiteOf } from "@impower/sparkdown/src/program/alternatorSiteOf";
import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import {
  pinnedNotOffered,
  routeDecisions,
  type AlternatorOf,
  type PinnedOptions,
  type RoutePin,
  type RoutePlan,
  type ScriptStructure,
} from "@impower/sparkdown/src/route";
import type { ProgramView } from "../program/ProgramView";
import type { DocumentLocation } from "../types/DocumentLocation";
import type {
  PreviewRoute,
  PreviewRouteDecision,
  PreviewRouteOption,
  RunMeeting,
  RunMenu,
  ScriptSource,
} from "../types/PreviewRoute";
import { conditionText } from "../utils/conditionText";
import { lineRanges } from "../utils/executedLineRanges";

type RouteLocations = Pick<
  ProgramView,
  | "program"
  | "scriptLocationOf"
  | "statementLineOf"
  | "documentLocationOf"
  | "flowDocumentLocationOf"
  | "scriptUri"
>;

type RouteDecision = ReturnType<typeof routeDecisions>[number];

const lineLocation = (uri: string, line: number): DocumentLocation => ({
  uri,
  range: {
    start: { line, character: 0 },
    end: { line, character: 0 },
  },
});

export const forcedLinesOf = (
  view: Pick<RouteLocations, "scriptLocationOf" | "statementLineOf" | "scriptUri">,
  route: Pick<RoutePlan, "decisions" | "steps">,
  override: number | undefined,
): Record<string, number[]> | undefined => {
  const decision = override === undefined ? undefined : route.decisions[override];
  if (override === undefined || !decision) {
    return undefined;
  }
  const lineKeys = (address: ProgramAddress): string[] => {
    const at = view.scriptLocationOf(address);
    const keys: string[] = [];
    for (let line = at?.[1] ?? 0; at && line <= at[3]; line++) {
      keys.push(`${at[0]}:${line}`);
    }
    return keys;
  };
  const before = new Set<string>(lineKeys(decision.site));
  const statement = view.statementLineOf(decision.site);
  if (statement) {
    before.add(`${statement.script}:${statement.line}`);
  }
  const after = new Set<string>();
  for (const step of route.steps) {
    for (const key of lineKeys(step.address)) {
      (step.decision < override ? before : after).add(key);
    }
  }
  const lines = new Map<number, number[]>();
  for (const key of after) {
    if (before.has(key)) {
      continue;
    }
    const [script, line] = key.split(":").map(Number) as [number, number];
    const list = lines.get(script) ?? [];
    list.push(line);
    lines.set(script, list);
  }
  if (lines.size === 0) {
    return undefined;
  }
  const ranges: Record<string, number[]> = {};
  for (const [script, list] of lines) {
    ranges[view.scriptUri(script)] = lineRanges(list);
  }
  return ranges;
};

const routeStart = (
  view: RouteLocations,
  route: RoutePlan,
  target: DocumentLocation,
): PreviewRoute["start"] => {
  const scene = view.flowDocumentLocationOf(route.from);
  if (scene) {
    return { scene: route.from, location: scene };
  }
  const firstStep = route.steps.find(
    (step) => view.scriptLocationOf(step.address) !== undefined,
  );
  return {
    location:
      (firstStep && view.documentLocationOf(firstStep.address)) ??
      lineLocation(target.uri, 0),
  };
};

const structureReader = (view: RouteLocations, source: ScriptSource) => {
  const structures = new Map<number, ScriptStructure>();
  return (script: number): ScriptStructure => {
    let found = structures.get(script);
    if (!found) {
      found = source.structure(view.scriptUri(script));
      structures.set(script, found);
    }
    return found;
  };
};

const alternatorReader = (
  view: RouteLocations,
  source: ScriptSource,
): AlternatorOf => {
  const found = new Map<ProgramAddress, ReturnType<AlternatorOf>>();
  return (site) => {
    if (!found.has(site)) {
      const root = view.program.chunks;
      const at = root && alternatorSiteOf(root, site);
      const script = view.scriptLocationOf(site)?.[0];
      found.set(
        site,
        at && script !== undefined
          ? {
              script,
              key: `${at.uri}:${at.line}:${at.column}`,
              read: () =>
                source.alternator(view.scriptUri(script), at.line, at.column),
            }
          : undefined,
      );
    }
    return found.get(site);
  };
};

const optionsOf = (
  view: RouteLocations,
  decision: RouteDecision,
): PreviewRouteOption[] => {
  const options: PreviewRouteOption[] = [];
  for (const option of decision.options ?? []) {
    const at = view.documentLocationOf(option.site);
    if (at) {
      options.push({
        location: at,
        text: option.text,
        offer: option.offer,
        ...(option.pinned ? { pinned: true as const } : {}),
        ...(option.played ? { played: true as const } : {}),
      });
    }
  }
  return options;
};

const unofferedPinsOf = (
  view: RouteLocations,
  decision: RouteDecision,
): RoutePin[] => {
  const pins: RoutePin[] = [];
  for (const { site, offer } of decision.unoffered ?? []) {
    const at = view.documentLocationOf(site);
    if (at) {
      pins.push({
        uri: at.uri,
        line: at.range.start.line,
        offer,
      });
    }
  }
  return pins;
};

const placedDecision = (
  view: RouteLocations,
  decision: RouteDecision,
  source: ScriptSource | undefined,
): PreviewRouteDecision | null => {
  const { forcedArm } = decision;
  const line = decision.loop ?? forcedArm;
  const location = line
    ? lineLocation(view.scriptUri(line.script), line.line)
    : view.documentLocationOf(decision.site);
  if (!location) {
    return null;
  }
  const options = optionsOf(view, decision);
  const menu =
    decision.menu !== undefined ? view.documentLocationOf(decision.menu) : null;
  const unofferedPins = unofferedPinsOf(view, decision);
  return {
    kind: decision.kind,
    location,
    text:
      decision.option !== undefined
        ? decision.option
        : (forcedArm?.head ??
          conditionText(
            source?.lineText(location.uri, location.range.start.line) ?? "",
          )),
    ...(decision.meeting !== undefined ? { meeting: decision.meeting } : {}),
    ...(decision.options ? { options } : {}),
    ...(menu ? { menu } : {}),
    ...(decision.notFollowed ? { notFollowed: true as const } : {}),
    ...(decision.playedNotFollowed
      ? { playedNotFollowed: decision.playedNotFollowed }
      : {}),
    ...(unofferedPins.length > 0 ? { unofferedPins } : {}),
    ...(decision.verdict !== undefined ? { verdict: decision.verdict } : {}),
    ...(forcedArm ? { arm: forcedArm.arm } : {}),
    ...(decision.passes !== undefined ? { passes: decision.passes } : {}),
  };
};

export const previewRouteOf = (
  view: RouteLocations,
  route: RoutePlan,
  pinned: PinnedOptions,
  tunnelEnds: boolean,
  source?: ScriptSource,
  played?: PinnedOptions,
): PreviewRoute => {
  const lineOf = (address: ProgramAddress) => {
    const location = view.scriptLocationOf(address);
    return location ? { script: location[0], line: location[1] } : undefined;
  };
  const target =
    view.documentLocationOf(route.to) ?? lineLocation(view.program.uri, 0);
  const reported = routeDecisions(
    route,
    lineOf,
    source && structureReader(view, source),
    pinned,
    source && alternatorReader(view, source),
    played,
  );
  const forcedLines = forcedLinesOf(
    view,
    route,
    reported.find((decision) => decision.kind === "forced")?.override,
  );
  return {
    start: routeStart(view, route, target),
    target,
    decisions: reported.flatMap(
      (decision) => placedDecision(view, decision, source) ?? [],
    ),
    valuesStart: route.from,
    ...(tunnelEnds ? { tunnelEnds: true as const } : {}),
    ...(pinned.unresolved.length > 0
      ? { unresolvedPins: [...pinned.unresolved] }
      : {}),
    ...(forcedLines ? { forcedLines } : {}),
  };
};

export const routeMenus = (route: Pick<RoutePlan, "choices">): RunMenu[] => {
  const menus: RunMenu[] = [];
  for (const choice of route.choices) {
    const taken = choice.sources?.[choice.selected];
    if (choice.sources && taken !== undefined) {
      menus.push({ sources: [...choice.sources], taken });
    }
  }
  return menus;
};

export const runMenus = (
  route: readonly RunMenu[],
  playedMenus: readonly RunMenu[],
): RunMenu[] => [
  ...route,
  ...playedMenus.map((menu) => ({
    sources: [...menu.sources],
    taken: menu.taken,
  })),
];

export const runMeetings = (
  view: Pick<RouteLocations, "documentLocationOf">,
  menus: readonly RunMenu[],
  pinned: PinnedOptions,
): RunMeeting[] | null => {
  const counts = new Map<string, number>();
  const lines = new Map<string, Omit<RoutePin, "offer"> | null>();
  const lineOf = (source: string) => {
    let at = lines.get(source);
    if (at === undefined) {
      const location = view.documentLocationOf(Number(source));
      at = location
        ? { uri: location.uri, line: location.range.start.line }
        : null;
      lines.set(source, at);
    }
    return at;
  };
  const meetings: RunMeeting[] = [];
  for (const menu of menus) {
    let pin: RoutePin | undefined;
    const others: RoutePin[] = [];
    for (const source of menu.sources) {
      const at = lineOf(source);
      if (!at) {
        return null;
      }
      const offer = (counts.get(source) ?? 0) + 1;
      counts.set(source, offer);
      if (source === menu.taken) {
        pin = { ...at, offer };
      } else {
        others.push({ ...at, offer });
      }
    }
    for (const { source, offer } of pinnedNotOffered(
      pinned,
      menu.sources,
      counts,
    )) {
      const at = lineOf(source);
      if (at) {
        others.push({ ...at, offer });
      }
    }
    if (!pin) {
      return null;
    }
    meetings.push({ pin, others });
  }
  return meetings;
};
