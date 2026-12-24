import type { AnalysisBackend, AnalysisRequest, AnalysisStatus } from "../analysis-backend/contract";
import { isLuauFile } from "../compiler/syntax/parser";
import { checkingUnits } from "../compiler/typecheck/bridge/LuauDocumentChecker";
import {
  SparkdownAnalysis,
  type AnalysisStats,
  type SparkdownAnalysisResult,
} from "../compiler/typecheck/bridge/SparkdownAnalysis";
import { DiagnosticSeverity, type SparkDiagnostic } from "../compiler/types/diagnosticTypes";
import { LANGUAGE_NAME } from "../compiler/types/documentTypes";
import { placeTypeDiagnostics, type TypeCheckRequest } from "../compiler/validators/opaque/typeCheck";
import {
  typeLength,
  type TypeAt,
  type TypeAtParams,
  type TypeAtResult,
  type TypeQueryResult,
  type TypeQueryTarget,
} from "./typeQueries";

export const TYPECHECK_UNAVAILABLE_CODE = "TypecheckUnavailable";

export type TypeCheckOutcome =
  | { status: "checked"; diagnostics: Record<string, SparkDiagnostic[]>; stats?: AnalysisStats }
  | { status: "unavailable"; message: string; diagnostics: Record<string, SparkDiagnostic[]>; stats?: AnalysisStats }
  | { status: "superseded" };

export interface ProgramTypeChecksOptions {
  checkDeadlineMs?: number;
  queryWaitMs?: number;
  maxPrograms?: number;
}

interface ProgramSession {
  readonly program: string;
  readonly closed: AbortController;
  opening?: Promise<SparkdownAnalysis>;
  analysis?: SparkdownAnalysis;
  request: TypeCheckRequest;
  ticket: number;
  running: Promise<TypeCheckOutcome>;
  stopped?: { inputs: string; outcome: TypeCheckOutcome };
}

const SUPERSEDED: TypeCheckOutcome = { status: "superseded" };

const REPEATS: ReadonlySet<string> = new Set(["deadline", "memory-limit"]);

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const asksForTypes = ({ documents }: TypeCheckRequest): boolean =>
  documents.some(({ mode, uri }) => mode !== "nocheck" || isLuauFile(uri));

function inputsOf({ documents, globalNames }: TypeCheckRequest): string {
  const read = documents.map(({ uri, text, tree, mode, cache }) => {
    const units = checkingUnits(uri, text, tree, cache);
    return [uri, mode, ..."file" in units ? [units.file.key] : [units.prelude, ...units.flows].map(({ key }) => key)];
  });
  return JSON.stringify([read, [...new Set(globalNames)].sort()]);
}

function unavailable(program: string, reason: string, stats?: AnalysisStats): TypeCheckOutcome {
  const message = `Types could not be checked, because ${reason}`;
  const start = { line: 0, character: 0 };
  return {
    status: "unavailable",
    message,
    diagnostics: {
      [program]: [
        {
          range: { start, end: start },
          code: TYPECHECK_UNAVAILABLE_CODE,
          severity: DiagnosticSeverity.Warning,
          message,
          source: LANGUAGE_NAME,
          origin: "types",
        },
      ],
    },
    ...(stats ? { stats } : {}),
  };
}

function withinLimit<T>(promise: Promise<T>, milliseconds: number): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(undefined), milliseconds);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

export class ProgramTypeChecks {
  private readonly sessions = new Map<string, ProgramSession>();
  private readonly checkDeadlineMs: number;
  private readonly queryWaitMs: number;
  private readonly maxPrograms: number;

  constructor(
    private readonly backend: AnalysisBackend,
    { checkDeadlineMs = 10_000, queryWaitMs = 3_000, maxPrograms = 4 }: ProgramTypeChecksOptions = {},
  ) {
    this.checkDeadlineMs = checkDeadlineMs;
    this.queryWaitMs = queryWaitMs;
    this.maxPrograms = maxPrograms;
  }

  check(request: TypeCheckRequest): Promise<TypeCheckOutcome> {
    const session = this.sessionFor(request);
    session.request = request;
    session.running = this.run(session, request, ++session.ticket);
    return session.running;
  }

  private sessionFor(request: TypeCheckRequest): ProgramSession {
    const { program } = request;
    const session = this.sessions.get(program) ?? {
      program,
      closed: new AbortController(),
      request,
      ticket: 0,
      running: Promise.resolve(SUPERSEDED),
    };
    this.sessions.delete(program);
    this.sessions.set(program, session);
    for (const oldest of this.sessions.keys()) {
      if (this.sessions.size <= this.maxPrograms) break;
      void this.forget(oldest);
    }
    return session;
  }

  private async run(session: ProgramSession, request: TypeCheckRequest, ticket: number): Promise<TypeCheckOutcome> {
    const overtaken = () => session.closed.signal.aborted || ticket !== session.ticket;
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (overtaken()) return SUPERSEDED;
    if (!asksForTypes(request)) return { status: "checked", diagnostics: {} };
    if (session.stopped?.inputs === inputsOf(request)) return session.stopped.outcome;
    let analysis: SparkdownAnalysis;
    try {
      session.opening ??= this.open(session);
      analysis = await session.opening;
    } catch (error) {
      return overtaken() ? SUPERSEDED : unavailable(session.program, `the type checker did not load: ${messageOf(error)}`);
    }
    if (overtaken()) return SUPERSEDED;
    try {
      const limits = { deadlineMs: this.checkDeadlineMs, signal: session.closed.signal };
      let result = await analysis.check(request.documents, request.globalNames, limits);
      if (result.status === "requires-reset" && !overtaken()) {
        const reset = await analysis.reset({ signal: session.closed.signal });
        if (overtaken()) return SUPERSEDED;
        if (reset.status !== "ok") return unavailable(session.program, this.reasonFor(reset.status, reset.message));
        result = await analysis.check(request.documents, request.globalNames, limits);
      }
      return overtaken() ? SUPERSEDED : this.outcomeOf(session, request, result);
    } catch (error) {
      if (overtaken()) return SUPERSEDED;
      return unavailable(session.program, `the type checker failed: ${messageOf(error)}`);
    }
  }

  private open(session: ProgramSession): Promise<SparkdownAnalysis> {
    const opening = this.backend.createProject({ mode: "nonstrict" }, { signal: session.closed.signal }).then(
      (project) => {
        session.analysis = new SparkdownAnalysis(project);
        return session.analysis;
      },
      (error: unknown) => {
        session.opening = undefined;
        throw error;
      },
    );
    return opening;
  }

  private reasonFor(status: AnalysisStatus | "superseded", message: string | undefined): string {
    if (status === "deadline") return `the check took longer than ${this.checkDeadlineMs / 1000} seconds`;
    if (status === "memory-limit") return "the type checker ran out of memory";
    return `the type checker failed${message ? `: ${message}` : ""}`;
  }

  private outcomeOf(session: ProgramSession, request: TypeCheckRequest, result: SparkdownAnalysisResult): TypeCheckOutcome {
    const { status, message, documents, stats } = result;
    if (status === "superseded") return SUPERSEDED;
    if (status === "ok") {
      session.stopped = undefined;
      return { status: "checked", diagnostics: placeTypeDiagnostics(request, documents), stats };
    }
    const outcome = unavailable(session.program, this.reasonFor(status, message), stats);
    session.stopped = REPEATS.has(status) ? { inputs: inputsOf(request), outcome } : undefined;
    return outcome;
  }

  typeAt({ position, maxLength, ...target }: TypeAtParams): Promise<TypeAtResult> {
    const { uri, version } = target.textDocument;
    return this.query<TypeAt>(target, async (analysis, limits) => {
      const found = await analysis.queryType(uri, version, position, typeLength(maxLength), limits);
      if (!found) return undefined;
      const { status, message, type, truncated, range } = found;
      if (status !== "ok") return { failed: message ?? status };
      return type === null ? undefined : { answer: { type, truncated, range } };
    });
  }

  private async query<T extends object>(
    target: TypeQueryTarget,
    ask: (analysis: SparkdownAnalysis, limits: AnalysisRequest) => Promise<{ answer: T } | { failed: string } | undefined>,
  ): Promise<TypeQueryResult<T>> {
    const current = await this.currentCheck(target);
    if (!current) return { status: "outdated" };
    const { session, outcome } = current;
    if (outcome.status === "unavailable") return { status: "unavailable", message: outcome.message };
    if (!session.analysis || !asksForTypes(session.request)) return { status: "none" };
    const { ticket } = session;
    let found: Awaited<ReturnType<typeof ask>>;
    try {
      found = await ask(session.analysis, { signal: session.closed.signal });
    } catch (error) {
      if (ticket !== session.ticket || session.closed.signal.aborted) return { status: "outdated" };
      found = { failed: messageOf(error) };
    }
    if (!found) return { status: "none" };
    if ("answer" in found) return { status: "ok", ...found.answer };
    if (session.closed.signal.aborted) return { status: "outdated" };
    if (ticket === session.ticket) void this.check(session.request);
    return { status: "unavailable", message: `The type could not be read: ${found.failed}` };
  }

  private async currentCheck({ program, textDocument: { uri, version } }: TypeQueryTarget) {
    const until = Date.now() + this.queryWaitMs;
    for (;;) {
      const session = this.sessions.get(program);
      if (!session?.request.documents.some((document) => document.uri === uri && document.version === version)) return undefined;
      const { running } = session;
      const outcome = await withinLimit(running, until - Date.now());
      if (!outcome) return undefined;
      if (outcome.status !== "superseded") return { session, outcome };
      if (session.running === running) return undefined;
    }
  }

  async forget(program: string): Promise<void> {
    const session = this.sessions.get(program);
    if (!session) return;
    this.sessions.delete(program);
    session.closed.abort();
    const analysis = await session.opening?.catch(() => undefined);
    await analysis?.dispose();
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.sessions.keys()].map((program) => this.forget(program)));
  }
}
