import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";
import {
  plainText,
  writtenRuns,
  type CarriedDirective,
  type DisplayRun,
} from "../../src/display/displayRuns";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { testCompiler, testStory, type TestStory } from "../engineUnderTest";

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURE_ROOT = join(__dirname, "fixtures");

export interface RuntimeTestContext {
  story: TestStory;
  errorMessages: string[];
  warningMessages: string[];
  root: ProgramRoot;
}

export function fixtureSource(feature: string, name: string): string {
  return readFileSync(join(FIXTURE_ROOT, feature, `${name}.sd`), "utf8");
}

export function makeRuntimeStoryFromFile(
  feature: string,
  name: string,
): RuntimeTestContext {
  return makeRuntimeStoryFromSource(
    fixtureSource(feature, name),
    `inmemory://${feature}/${name}.sd`,
  );
}

export function makeRuntimeStoryFromDirectory(
  feature: string,
  name: string,
): RuntimeTestContext {
  const baseUri = `inmemory://${feature}/${name}/`;
  const mainUri = `${baseUri}main.sd`;

  const compiler = testCompiler();
  compiler.configure({
    files: [...fixtureFiles(feature, name)].map(([relativePath, text]) => ({
      uri: `${baseUri}${relativePath}`,
      type: "script",
      name: relativePath.replace(/\.sd$/, ""),
      ext: "sd",
      text,
      version: 1,
      languageId: "sparkdown",
    })),
  });

  return runCompiledStory(compiler, mainUri);
}

export function fixtureFiles(feature: string, name: string): Map<string, string> {
  const root = join(FIXTURE_ROOT, feature, name);
  const files = new Map<string, string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const abs = join(dir, entry);
      if (statSync(abs).isDirectory()) {
        walk(abs);
      } else if (entry.endsWith(".sd")) {
        files.set(relative(root, abs).split(sep).join("/"), readFileSync(abs, "utf8"));
      }
    }
  };
  walk(root);
  return files;
}

export function makeRuntimeStoryFromSource(
  source: string,
  uri: string = "inmemory:///main.sd",
): RuntimeTestContext {
  const compiler = testCompiler();
  compiler.configure({
    files: [
      {
        uri,
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  });
  return runCompiledStory(compiler, uri);
}

export function compileMessages(program: SparkProgram): {
  errorMessages: string[];
  warningMessages: string[];
} {
  const errorMessages: string[] = [];
  const warningMessages: string[] = [];
  for (const docDiagnostics of Object.values(program.diagnostics ?? {})) {
    for (const diag of docDiagnostics) {
      let message: string;
      if (typeof diag === "string") {
        message = diag;
      } else {
        const raw = (diag as { message?: unknown }).message;
        if (typeof raw === "string") {
          message = raw;
        } else if (
          raw &&
          typeof (raw as { value?: unknown }).value === "string"
        ) {
          message = (raw as { value: string }).value;
        } else {
          message = JSON.stringify(diag);
        }
      }
      const severity = (diag as { severity?: number }).severity;
      if (severity === 1) errorMessages.push(message);
      else if (severity === 2) warningMessages.push(message);
      else if (severity === 3 || severity === 4) {
      } else errorMessages.push(message);
    }
  }
  return { errorMessages, warningMessages };
}

function runCompiledStory(
  compiler: SparkdownCompiler,
  uri: string,
): RuntimeTestContext {
  const program = compiler.compile({ textDocument: { uri } }).program;
  const { errorMessages, warningMessages } = compileMessages(program);

  if (!program.chunks) {
    throw new Error(
      `Sparkdown compilation built no statement chunks.\n` +
        `Errors:\n  ${errorMessages.join("\n  ") || "(none)"}\n` +
        `Warnings:\n  ${warningMessages.join("\n  ") || "(none)"}`,
    );
  }

  const story = testStory(program.chunks);
  return {
    story,
    errorMessages,
    warningMessages,
    root: program.chunks,
  };
}

export function collectDiagnostics(
  source: string,
  uri: string = "inmemory:///main.sd",
): { errorMessages: string[]; warningMessages: string[] } {
  const compiler = testCompiler();
  compiler.configure({
    files: [
      {
        uri,
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  });
  return compileMessages(compiler.compile({ textDocument: { uri } }).program);
}

export function visitCountOf(story: TestStory, name: string): number {
  const entries = (
    story.state as unknown as { GetVisitCountEntries(): [string, number][] }
  ).GetVisitCountEntries();
  return entries.find(([key]) => key === name)?.[1] ?? 0;
}

export function collectDiagnosticsFromFile(
  feature: string,
  name: string,
): { errorMessages: string[]; warningMessages: string[] } {
  return collectDiagnostics(
    fixtureSource(feature, name),
    `inmemory://${feature}/${name}.sd`,
  );
}

export interface ContinuingStory {
  readonly canContinue: boolean;
  readonly continueShowedSomething: boolean;
  readonly currentDisplayInstructions: readonly {
    readonly value?: { get(key: string): unknown } | null;
  }[];
  Continue(): string | null | undefined;
}

export function runToEnd(story: { ContinueMaximally(): string }): string {
  return story.ContinueMaximally();
}

export function continueShowedSomething(story: {
  readonly continueShowedSomething: boolean;
}): boolean {
  return story.continueShowedSomething;
}

export function directiveText(directive: CarriedDirective): string {
  const clauses = Object.entries(directive.clauses).map(([word, value]) =>
    value === true ? word : `${word} ${value}`,
  );
  const words = [directive.control, directive.target, ...directive.assets, ...clauses].filter(Boolean);
  return directive.kind === "audio" ? `((${words.join(" ")}))` : `[[${words.join(" ")}]]`;
}

export function shownRuns(runs: readonly DisplayRun[]): string {
  let text = "";
  for (const run of runs) {
    text += run.kind === "directive" ? directiveText(run.directive) : writtenRuns([run]);
  }
  return text;
}

export function continueShown(story: {
  readonly canContinue: boolean;
  readonly currentRuns: readonly DisplayRun[];
  Continue(): unknown;
}): string {
  let text = "";
  while (story.canContinue) {
    story.Continue();
    text += shownRuns(story.currentRuns);
  }
  return text;
}

export function plainTableValue(value: unknown): unknown {
  if (value instanceof Map) {
    return Object.fromEntries(
      [...value].map(([key, entry]) => [key, plainTableValue((entry as { value?: unknown } | undefined)?.value)]),
    );
  }
  return value;
}

export function cueText(cue: unknown): string | undefined {
  const plain = plainTableValue(cue) as
    | { name?: DisplayRun[]; parenthetical?: DisplayRun[]; variant?: string }
    | undefined;
  if (!plain || typeof plain !== "object") return undefined;
  const parts = [
    plainText(plain.name ?? []),
    plainText(plain.parenthetical ?? []),
    plain.variant ? `[${plain.variant}]` : "",
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" ") : undefined;
}

export function displayRouting(
  story: Pick<ContinuingStory, "currentDisplayInstructions">,
): { target?: string; character?: string }[] {
  return story.currentDisplayInstructions.map((table) => {
    const routing: { target?: string; character?: string } = {};
    const target = (table.value?.get("target") as { value?: unknown } | undefined)?.value;
    if (typeof target === "string") routing.target = target;
    const character = cueText((table.value?.get("cue") as { value?: unknown } | undefined)?.value);
    if (character !== undefined) routing.character = character;
    return routing;
  });
}

export function continueBeats(
  story: ContinuingStory,
): { text: string; routing: string | null }[] {
  const beats: { text: string; routing: string | null }[] = [];
  while (story.canContinue) {
    const text = story.Continue() ?? "";
    if (!continueShowedSomething(story)) continue;
    const routed = displayRouting(story).find((r) => r.target);
    beats.push({
      text,
      routing: routed ? `${routed.target}:${routed.character ?? ""}` : null,
    });
  }
  return beats;
}
