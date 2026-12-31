import type { AnalysisBackend, AnalysisRequest, AnalysisStatus } from "../analysis-backend/contract";
import { isLuauFile } from "../compiler/syntax/parser";
import { readDefinitionShapes } from "../compiler/typecheck/bridge/definitionShapes";
import {
  SparkdownAnalysis,
  unitsToCheck,
  type AnalysisStats,
  type SparkdownAnalysisResult,
} from "../compiler/typecheck/bridge/SparkdownAnalysis";
import { inPlainText, report } from "../compiler/diagnostics/defineDiagnostics.ts";
import { publishedReport } from "../compiler/diagnostics/wordedDiagnostics";
import type { Range, Reported, SparkDiagnostic } from "../compiler/types/diagnosticTypes";
import { LANGUAGE_NAME } from "../compiler/types/documentTypes";
import { placeTypeDiagnostics, type TypeCheckRequest } from "../compiler/validators/opaque/typeCheck";
import {
  COMPLETION_WAIT_MS,
  DEFAULT_COMPLETION_TYPE_LENGTH,
  typeLength,
  type CompletionsAt,
  type CompletionsAtParams,
  type CompletionsAtResult,
  type TypeAt,
  type TypeAtParams,
  type TypeAtResult,
  type TypeQueryResult,
  type TypeQueryTarget,
} from "./typeQueries";
import diagnostics from "./ProgramTypeChecks.diagnostics.ts";
import { waitingMessages } from "./waitingMessages";
import { withinLimit } from "./withinLimit";

interface HostTiming {
  waitMs: number;
  inputsMs: number;
  openMs: number;
}

export interface TypeCheckStats extends AnalysisStats, HostTiming {}

export type TypeCheckOutcome =
  | { status: "checked"; diagnostics: Record<string, SparkDiagnostic[]>; stats?: TypeCheckStats }
  | { status: "unavailable"; message: string; diagnostics: Record<string, SparkDiagnostic[]>; stats?: TypeCheckStats }
  | { status: "superseded" };

export interface ProgramTypeChecksOptions {
  checkDeadlineMs?: number;
  queryWaitMs?: number;
  completionWaitMs?: number;
  maxPrograms?: number;
  receivedMessages?: () => number;
}

type Asked<T> = { answer: T } | { failed: string } | undefined;

interface TypeQuestion<T> {
  subject: string;
  waitMs: number;
  ask(analysis: SparkdownAnalysis, limits: AnalysisRequest): Promise<Asked<T>>;
}

interface ProgramSession {
  readonly program: string;
  readonly closed: AbortController;
  opening?: Promise<SparkdownAnalysis>;
  analysis?: SparkdownAnalysis;
  request: TypeCheckRequest;
  ticket: number;
  tasks: number;
  running: Promise<TypeCheckOutcome>;
  stopped?: { inputs: string; outcome: TypeCheckOutcome };
}

const SUPERSEDED: TypeCheckOutcome = { status: "superseded" };

const REPEATS: ReadonlySet<string> = new Set(["deadline", "memory-limit"]);

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const asksForTypes = ({ documents }: TypeCheckRequest): boolean =>
  documents.some(({ mode, uri }) => mode !== "nocheck" || isLuauFile(uri));

function inputsOf({ documents, globalNames, definitionNames, shapes: definitions }: TypeCheckRequest): string {
  const read = documents.map((document) => ({ uri: document.uri, mode: document.mode, units: unitsToCheck(document).units }));
  const shapes = readDefinitionShapes(read.flatMap(({ units }) => units), definitions);
  return JSON.stringify([
    read.map(({ uri, mode, units }) => [uri, mode, ...units.map(({ key }) => key)]),
    [...new Set(globalNames)].sort(),
    [...new Set(definitionNames)].sort(),
    [...shapes],
  ]);
}

function unavailable(program: string, reported: Reported, stats?: TypeCheckStats): TypeCheckOutcome {
  const range: Range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
  return {
    status: "unavailable",
    message: reported.message.value,
    diagnostics: {
      [program]: [{ range, ...publishedReport(inPlainText(reported), { uri: program, range }), source: LANGUAGE_NAME, origin: "types" }],
    },
    ...(stats ? { stats } : {}),
  };
}

export class ProgramTypeChecks {
  private readonly sessions = new Map<string, ProgramSession>();
  private readonly waiting: (() => void)[] = [];
  private readonly checkDeadlineMs: number;
  private readonly queryWaitMs: number;
  private readonly completionWaitMs: number;
  private readonly maxPrograms: number;
  private readonly receivedMessages: () => number;

  constructor(
    private readonly backend: AnalysisBackend,
    {
      checkDeadlineMs = 10_000,
      queryWaitMs = 3_000,
      completionWaitMs = COMPLETION_WAIT_MS,
      maxPrograms = 4,
      receivedMessages = () => 0,
    }: ProgramTypeChecksOptions = {},
  ) {
    this.checkDeadlineMs = checkDeadlineMs;
    this.queryWaitMs = queryWaitMs;
    this.completionWaitMs = completionWaitMs;
    this.maxPrograms = maxPrograms;
    this.receivedMessages = receivedMessages;
  }

  check(request: TypeCheckRequest): Promise<TypeCheckOutcome> {
    const session = this.sessionFor(request);
    session.request = request;
    const ticket = ++session.ticket;
    session.running = this.during(session, () => this.run(session, request, ticket));
    this.wake();
    return session.running;
  }

  private async during<T>(session: ProgramSession, task: () => Promise<T>): Promise<T> {
    session.tasks++;
    try {
      return await task();
    } finally {
      session.tasks--;
      this.wake();
    }
  }

  private wake(): void {
    for (const resume of this.waiting.splice(0)) resume();
  }

  private sessionFor(request: TypeCheckRequest): ProgramSession {
    const { program } = request;
    const session = this.sessions.get(program) ?? {
      program,
      closed: new AbortController(),
      request,
      ticket: 0,
      tasks: 0,
      running: Promise.resolve(SUPERSEDED),
    };
    this.sessions.delete(program);
    this.sessions.set(program, session);
    return session;
  }

  private async run(session: ProgramSession, request: TypeCheckRequest, ticket: number): Promise<TypeCheckOutcome> {
    const overtaken = () => session.closed.signal.aborted || ticket !== session.ticket;
    const asked = performance.now();
    await waitingMessages(this.receivedMessages);
    const waitMs = performance.now() - asked;
    if (overtaken()) return SUPERSEDED;
    if (!asksForTypes(request)) return { status: "checked", diagnostics: {} };
    const reading = performance.now();
    const { stopped } = session;
    const repeated = stopped !== undefined && stopped.inputs === inputsOf(request);
    const opening = performance.now();
    const inputsMs = opening - reading;
    if (repeated) return stopped.outcome;
    let analysis: SparkdownAnalysis | undefined;
    try {
      analysis = await this.opened(session, overtaken);
    } catch (error) {
      return overtaken() ? SUPERSEDED : unavailable(session.program, report(diagnostics["unloaded-type-checker"], { failure: messageOf(error) }));
    }
    if (!analysis || overtaken()) return SUPERSEDED;
    const openMs = performance.now() - opening;
    try {
      const limits = { deadlineMs: this.checkDeadlineMs, signal: session.closed.signal };
      let result = await analysis.check(request.documents, request.globalNames, limits, request.shapes, request.definitionNames);
      if (result.status === "requires-reset" && !overtaken()) {
        const reset = await analysis.reset({ signal: session.closed.signal });
        if (overtaken()) return SUPERSEDED;
        if (reset.status !== "ok") return unavailable(session.program, this.reasonFor(reset.status, reset.message));
        result = await analysis.check(request.documents, request.globalNames, limits, request.shapes, request.definitionNames);
      }
      return overtaken() ? SUPERSEDED : this.outcomeOf(session, request, result, { waitMs, inputsMs, openMs });
    } catch (error) {
      if (overtaken()) return SUPERSEDED;
      return unavailable(session.program, report(diagnostics["failed-type-checker"], { failure: messageOf(error) }));
    }
  }

  private async opened(session: ProgramSession, overtaken: () => boolean): Promise<SparkdownAnalysis | undefined> {
    while (!session.opening) {
      if (overtaken()) return undefined;
      const open = [...this.sessions.values()].filter(({ opening }) => opening);
      const idle = open.find(({ tasks }) => tasks === 0);
      if (open.length < this.maxPrograms) session.opening = this.open(session);
      else if (idle) void this.close(idle);
      else await new Promise<void>((resume) => this.waiting.push(resume));
    }
    return session.opening;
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

  private reasonFor(status: AnalysisStatus | "superseded", message: string | undefined): Reported {
    if (status === "deadline") return report(diagnostics["slow-type-check"], { seconds: this.checkDeadlineMs / 1000 });
    if (status === "memory-limit") return report(diagnostics["type-checker-out-of-memory"]);
    return message ? report(diagnostics["failed-type-checker"], { failure: message }) : report(diagnostics["failed-type-checker-without-message"]);
  }

  private outcomeOf(session: ProgramSession, request: TypeCheckRequest, result: SparkdownAnalysisResult, host: HostTiming): TypeCheckOutcome {
    const { status, message, documents } = result;
    const stats: TypeCheckStats = { ...result.stats, ...host };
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
    return this.query<TypeAt>(target, {
      subject: "type",
      waitMs: this.queryWaitMs,
      ask: async (analysis, limits) => {
        const found = await analysis.queryType(uri, version, position, typeLength(maxLength), limits);
        if (!found) return undefined;
        const { status, message, type, truncated, written, range } = found;
        if (status !== "ok") return { failed: message ?? status };
        return type === null ? undefined : { answer: { type, truncated, written, range } };
      },
    });
  }

  async completionsAt({ position, maxLength, ...target }: CompletionsAtParams): Promise<CompletionsAtResult> {
    const { uri, version } = target.textDocument;
    const length = typeLength(maxLength, DEFAULT_COMPLETION_TYPE_LENGTH);
    const answer = this.query<CompletionsAt>(target, {
      subject: "completions",
      waitMs: this.completionWaitMs,
      ask: async (analysis, limits) => {
        const found = await analysis.queryCompletions(uri, version, position, length, limits);
        if (!found) return undefined;
        const { status, message, context, entries } = found;
        return status === "ok" ? { answer: { context, entries } } : { failed: message ?? status };
      },
    });
    return (await withinLimit(answer, this.completionWaitMs)) ?? { status: "outdated" };
  }

  private async query<T extends object>(target: TypeQueryTarget, question: TypeQuestion<T>): Promise<TypeQueryResult<T>> {
    const session = this.sessions.get(target.program);
    return session ? this.during(session, () => this.answer(session, target, question)) : { status: "outdated" };
  }

  private async answer<T extends object>(
    session: ProgramSession,
    target: TypeQueryTarget,
    { subject, waitMs, ask }: TypeQuestion<T>,
  ): Promise<TypeQueryResult<T>> {
    const outcome = await this.currentCheck(session, target, waitMs);
    if (!outcome) return { status: "outdated" };
    if (outcome.status === "unavailable") return { status: "unavailable", message: outcome.message };
    if (!session.analysis || !asksForTypes(session.request)) return { status: "none" };
    const { ticket } = session;
    let found: Asked<T>;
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
    return { status: "unavailable", message: `The ${subject} could not be read: ${found.failed}` };
  }

  private async currentCheck(session: ProgramSession, { textDocument: { uri, version } }: TypeQueryTarget, waitMs: number) {
    const until = Date.now() + waitMs;
    for (;;) {
      if (session.closed.signal.aborted) return undefined;
      if (!session.request.documents.some((document) => document.uri === uri && document.version === version)) return undefined;
      const { running } = session;
      const outcome = await withinLimit(running, until - Date.now());
      if (!outcome) return undefined;
      if (session.running !== running) continue;
      if (outcome.status === "superseded") return undefined;
      if (outcome.status === "unavailable" || session.opening || !asksForTypes(session.request)) return outcome;
      void this.check(session.request);
    }
  }

  async forget(program: string): Promise<void> {
    const session = this.sessions.get(program);
    if (!session) return;
    this.sessions.delete(program);
    session.closed.abort();
    this.wake();
    await this.close(session);
  }

  private async close(session: ProgramSession): Promise<void> {
    const { opening } = session;
    session.opening = undefined;
    session.analysis = undefined;
    const analysis = await opening?.catch(() => undefined);
    await analysis?.dispose();
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.sessions.keys()].map((program) => this.forget(program)));
  }
}
