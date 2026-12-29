import { newestLocal, newestLocals } from "../../program/localPlaces";
import type { CallStack } from "../CallStack";
import type { InkObject } from "../Object";
import { PushPopType } from "../PushPop";
import { VariablePointerValue } from "../Value";
import type {
  Done,
  Failed,
  Frame,
  Literal,
  SetVariableFailure,
  ThreadInfo,
  Variable,
  VariableScope,
} from "../../vm";
import type { ProgramStory } from "../ProgramStory";
import { valueOfLiteral } from "../startingValues";
import { refOut } from "./storyValues";
import type { StoryRefs } from "./StoryRefs";

const FRAME_KINDS: Record<PushPopType, Frame["kind"]> = {
  [PushPopType.Tunnel]: "tunnel",
  [PushPopType.Function]: "function",
  [PushPopType.FunctionEvaluationFromGame]: "call",
};

const isCompilerName = (name: string): boolean => name.includes("$");

const isCompilerGlobal = (name: string): boolean => name.indexOf("$") > 0;

export const threadsOf = (story: ProgramStory): ThreadInfo[] => {
  const callStack = story.state.callStack;
  return callStack._threads.map((thread) => ({
    id: thread.threadIndex,
    current: thread === callStack.currentThread,
  }));
};

export const framesOf = (story: ProgramStory, thread: number): Frame[] | null => {
  const frames = story.debugFrames(thread);
  return frames
    ? frames.map((frame) => ({
        kind: FRAME_KINDS[frame.type],
        name: frame.name,
        scope: frame.scope,
        address: frame.address >= 0 ? frame.address : null,
      }))
    : null;
};

const elementOf = (
  story: ProgramStory,
  thread: number,
  frame: number,
): { thread: CallStack.Thread; element: CallStack.Element } | null => {
  const found = story.state.callStack.ThreadWithIndex(thread);
  const element = found?.callstack[frame];
  return found && element ? { thread: found, element } : null;
};

const valueInThread = (
  story: ProgramStory,
  thread: CallStack.Thread,
  pointer: VariablePointerValue,
): InkObject | null => {
  const variables = story.state.variablesState;
  const visited = new Set<VariablePointerValue>();
  let at = pointer;
  while (!visited.has(at)) {
    visited.add(at);
    if (at.isClosed) {
      return at.closedValue;
    }
    const name = at.variableName;
    const contextIndex = at.contextIndex === -1 ? thread.callstack.length : at.contextIndex;
    const scopes = story.state.callStack.ElementAt(
      contextIndex,
      at.contextIndex === -1 ? null : at,
      thread,
    )?.temporaryScopes;
    let found: InkObject | null | undefined;
    if (scopes && name !== null) {
      if (at.scopeIndex >= 0 && scopes[at.scopeIndex]?.has(name)) {
        found = scopes[at.scopeIndex]!.get(name) ?? null;
      } else {
        for (let s = scopes.length - 1; s >= 0 && found === undefined; s -= 1) {
          if (scopes[s]!.has(name)) {
            found = scopes[s]!.get(name) ?? null;
          }
        }
      }
    }
    if (found === undefined) {
      return at.contextIndex <= 0 ? variables.GetVariableWithName(name, 0) : null;
    }
    if (!(found instanceof VariablePointerValue)) {
      return found;
    }
    at = found;
  }
  return null;
};

export const variablesOf = (
  story: ProgramStory,
  scope: VariableScope,
  refs: StoryRefs,
): Variable[] | null => {
  const variables = story.state.variablesState;
  if (scope.kind === "globals") {
    const listed: Variable[] = [];
    for (const name of variables.globalEntries.keys()) {
      if (isCompilerGlobal(name)) {
        continue;
      }
      const held = variables.GetGlobalVariableValue(name);
      const value =
        held instanceof VariablePointerValue ? variables.ValueAtVariablePointer(held) : held;
      listed.push({ name, value: refOut(value, refs) });
    }
    return listed;
  }
  const found = elementOf(story, scope.thread, scope.frame);
  if (!found) {
    return null;
  }
  const listed: Variable[] = [];
  const seen = new Set<string>();
  const scopes = found.element.temporaryScopes;
  for (let s = scopes.length - 1; s >= 0; s -= 1) {
    for (const [name, key] of newestLocals(scopes[s]!)) {
      if (seen.has(name)) {
        continue;
      }
      seen.add(name);
      const held = scopes[s]!.get(key)!;
      const value =
        held instanceof VariablePointerValue ? valueInThread(story, found.thread, held) : held;
      listed.push({ name, value: refOut(value, refs) });
    }
  }
  return listed;
};

export const setVariableIn = (
  story: ProgramStory,
  scope: VariableScope,
  name: string,
  value: Literal,
): Done | Failed<SetVariableFailure> => {
  const variables = story.state.variablesState;
  if (scope.kind === "globals") {
    if (isCompilerName(name) || !variables.GlobalVariableExistsWithName(name)) {
      return { ok: false, failure: { kind: "unknownVariable" } };
    }
    if (variables.constantNames.has(name)) {
      return { ok: false, failure: { kind: "constant" } };
    }
    variables.SetGlobal(name, valueOfLiteral(value, story.context, story));
    return { ok: true };
  }
  const found = elementOf(story, scope.thread, scope.frame);
  if (!found) {
    return { ok: false, failure: { kind: "noSuchFrame" } };
  }
  const held = isCompilerName(name)
    ? undefined
    : found.element.temporaryScopes.findLast((scoped) => newestLocal(scoped, name) !== undefined);
  const key = held && newestLocal(held, name);
  if (!held || key === undefined) {
    return { ok: false, failure: { kind: "unknownVariable" } };
  }
  if (held.get(key) instanceof VariablePointerValue) {
    return { ok: false, failure: { kind: "boundElsewhere" } };
  }
  held.set(key, valueOfLiteral(value, story.context, story));
  return { ok: true };
};
