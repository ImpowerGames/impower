import { afterAll } from "vitest";
import type { AnalysisProject } from "../../src/analysis-backend/contract";
import { createNodeAnalysisBackend } from "../../src/analysis-backend/node-loader";
import { ProgramTypeChecks } from "../../src/typecheck/ProgramTypeChecks";
import type { CompletionsAtResult, TypedCompletion } from "../../src/typecheck/typeQueries";
import { newCompiler, URI } from "../analysis-backend/analysisSession";

const DEADLINE = { deadlineMs: 60_000 };

export interface Completions {
  context: string;
  entries: Record<string, TypedCompletion>;
}

let checks: ProgramTypeChecks | undefined;
let project: AnalysisProject | undefined;
let version = 0;

afterAll(async () => {
  await Promise.all([checks?.dispose(), project?.dispose()]);
  checks = undefined;
  project = undefined;
});

const byName = (entries: readonly TypedCompletion[]) => Object.fromEntries(entries.map((entry) => [entry.name, entry]));

export function atCursor(marked: string): { text: string; line: number; character: number } {
  const [before, after, ...more] = marked.split("¦");
  if (after === undefined || more.length) throw new Error(`Mark one cursor: ${marked}`);
  const lines = before!.split("\n");
  return { text: before! + after, line: lines.length - 1, character: lines.at(-1)!.length };
}

export async function askSparkdown(marked: string, uri = URI): Promise<CompletionsAtResult> {
  checks ??= new ProgramTypeChecks(createNodeAnalysisBackend(), { checkDeadlineMs: 60_000, completionWaitMs: 60_000 });
  const { text, line, character } = atCursor(marked);
  const compiler = newCompiler({ [uri]: text });
  const { program } = compiler.compile({ textDocument: { uri } });
  const checked = await checks.check(compiler.validation.typeCheckRequest(program)!);
  if (checked.status !== "checked") throw new Error(JSON.stringify(checked));
  return checks.completionsAt({ program: uri, textDocument: { uri, version: 1 }, position: { line, character } });
}

export async function sparkdownCompletions(marked: string, uri?: string): Promise<Completions> {
  const answer = await askSparkdown(marked, uri);
  if (answer.status !== "ok") throw new Error(JSON.stringify(answer));
  return { context: answer.context, entries: byName(answer.entries) };
}

export async function luauCompletions(marked: string): Promise<Completions> {
  project ??= await createNodeAnalysisBackend().createProject({ mode: "nonstrict" }, DEADLINE);
  const { text, line, character } = atCursor(marked);
  version++;
  await project.update({ projectVersion: version, documents: [{ module: "main", version, source: text }] });
  const checked = await project.check("main", DEADLINE);
  const { status, message, context, entries } = await project.queryCompletions(checked.documents[0]!, { line, column: character }, undefined, DEADLINE);
  if (status !== "ok") throw new Error(`${status}: ${message}`);
  return { context, entries: byName(entries) };
}

export function without({ context, entries }: Completions, ...names: string[]): Completions {
  return { context, entries: Object.fromEntries(Object.entries(entries).filter(([name]) => !names.includes(name))) };
}
