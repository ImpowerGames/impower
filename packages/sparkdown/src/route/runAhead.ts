import type { Beat, Diagnostic, Vm } from "../vm";
import type { RunAhead, RunAheadOptions } from "./routeTypes";
import { DEFAULT_MAX_STEPS, overranBy } from "./searchRunner";

export const showsBeatAhead = (vm: Vm, options?: RunAheadOptions): boolean =>
  runAhead(vm, options).kind === "beat";

export const callDepthExceededMessage = (limit: number): string =>
  `Calls nested more than ${limit} deep: stack overflow, possible infinite recursion`;

const beatHasContent = (beat: Beat | null): boolean =>
  beat !== null && (beat.parts.length > 0 || beat.display.length > 0);

const errorAhead = (firstError: Diagnostic | null): RunAhead | null =>
  firstError
    ? { kind: "error", message: firstError.message, at: firstError.address }
    : null;

export const runAhead = (vm: Vm, options: RunAheadOptions = {}): RunAhead => {
  const maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
  let spent = 0;
  let firstError: Diagnostic | null = null;
  for (;;) {
    if (spent >= maxSteps) {
      return { kind: "unknown" };
    }
    const allowed = maxSteps - spent;
    const run = vm.run({
      steps: allowed,
      callbackSteps: allowed,
      history: "skip",
      tunnelAtBase: options.tunnelAtBase ?? "error",
      ...(options.callDepthLimit !== undefined
        ? { callDepth: options.callDepthLimit }
        : {}),
    });
    spent += run.steps;
    if (overranBy(run, allowed)) {
      return { kind: "unknown" };
    }
    firstError ??= run.diagnostics.find((d) => d.severity === "error") ?? null;
    const stop = run.stop;
    if (stop.kind === "beat") {
      if (beatHasContent(stop.beat)) {
        return { kind: "beat" };
      }
      const stopped = errorAhead(firstError);
      if (stopped) {
        return stopped;
      }
      continue;
    }
    if (stop.kind === "choices" || stop.kind === "chose") {
      return { kind: "beat" };
    }
    if (stop.kind === "depthLimit") {
      return (
        errorAhead(firstError) ?? {
          kind: "error",
          message: callDepthExceededMessage(options.callDepthLimit!),
          at: run.standing.previous,
        }
      );
    }
    if (stop.kind === "ended") {
      if (beatHasContent(stop.last)) {
        return { kind: "beat" };
      }
      if (stop.ending === "error") {
        return errorAhead(firstError) ?? { kind: "error", message: null, at: null };
      }
      const at = stop.address ?? run.standing.previous;
      return { kind: stop.ending ?? "out", at };
    }
    const stopped = errorAhead(firstError);
    if (stopped) {
      return stopped;
    }
  }
};
