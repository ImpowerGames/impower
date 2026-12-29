import * as fs from "node:fs";
import { performance } from "node:perf_hooks";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { lastSearchStats } from "@impower/sparkdown/src/route";
import { Game } from "../../packages/spark-engine/src/game/core/classes/Game";
import { MAIN_URI, benchSystem, choicesLine, configurePlayerCompiler, loadProjectFiles, routeChoices, setRouteMarks, silenceConsole, stats, type RouteMarks } from "./benchProject";

interface RouteSearchBenchConfig extends RouteMarks {
  project: string;
  line: number;
  samples: number;
  warmup: number;
  json?: string;
}

const config: RouteSearchBenchConfig = JSON.parse(process.argv[2] ?? "null");
if (!config?.project) throw new Error("run through scripts/bench/engine-bench.mjs");

function main() {
  const realLog = silenceConsole();
  const startFrom = { file: MAIN_URI, line: config.line - 1 };
  const compiler = new SparkdownCompiler();
  configurePlayerCompiler(compiler, loadProjectFiles(config.project), startFrom);
  const program: any = compiler.compile({ textDocument: { uri: MAIN_URI }, startFrom } as any).program;
  if (!program.chunks) throw new Error("the project did not compile");
  const game = new Game({ program, ...benchSystem } as any);
  setRouteMarks(game, config);
  game.setStartFrom(startFrom, "last");
  const to = game.startAddress;
  if (to == null) throw new Error(`line ${config.line} of main.sd has no address`);
  const from = game.routeStartOf(to);
  const times: number[] = [];
  let steps = 0;
  let stepsUsed = 0;
  let playedSearch = lastSearchStats.playedSearch;
  let choices = routeChoices(game, null);
  let found = false;
  for (let i = 0; i < config.warmup + config.samples; i++) {
    game.vm.reset();
    const t0 = performance.now();
    const route = game.searchRoute(from, to, { callerResetsStory: true, pins: game.pinnedOptions, played: game.playedOptions });
    const ms = performance.now() - t0;
    if (i >= config.warmup) times.push(ms);
    found = route != null;
    steps = route?.steps.length ?? 0;
    stepsUsed = lastSearchStats.stepsUsed;
    playedSearch = lastSearchStats.playedSearch;
    choices = routeChoices(game, route);
  }
  const report = {
    project: config.project,
    line: config.line,
    from,
    to,
    found,
    routeSteps: steps,
    stepsUsed,
    playedSearch,
    pins: config.pins ?? [],
    played: config.played ?? [],
    choices,
    warmup: config.warmup,
    samples: times.length,
    searchMs: stats(times),
  };
  if (config.json) fs.writeFileSync(config.json, JSON.stringify(report, null, 2));
  const f = (n: number) => n.toFixed(1).padStart(9);
  realLog(
    [
      `mode search: a full route search from the top of ${from} to main.sd line ${config.line} (address ${to}); ${report.samples} samples after ${report.warmup} warm-up`,
      `  ${found ? "found" : "found no route"}: ${steps} route steps, ${stepsUsed} story advances`,
      `  choices: ${choicesLine(choices)}; the search for the played choices ${playedSearch ? `took ${playedSearch.stepsUsed} of the story advances${playedSearch.cut ? " and was cut short" : ""}` : "did not run"}`,
      `  ${"".padEnd(28)} ${"min".padStart(9)} ${"median".padStart(9)} ${"max".padStart(9)}`,
      `  ${"game/planRoute (ms)".padEnd(28)} ${f(report.searchMs.min)} ${f(report.searchMs.median)} ${f(report.searchMs.max)}`,
    ].join("\n"),
  );
}

try {
  main();
  process.exit(0);
} catch (error) {
  process.stdout.write(`route search bench failed: ${(error as Error)?.stack ?? error}\n`);
  process.exit(1);
}
