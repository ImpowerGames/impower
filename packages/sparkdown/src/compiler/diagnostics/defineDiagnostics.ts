import type { BlankValue, BlankValues, DiagnosticLevel, MarkupContent, Reported } from "../types/diagnosticTypes.ts";
import { withMessageLines } from "./upstreamLines.ts";

export type { DiagnosticLevel, Reported };

export interface DiagnosticDeclaration {
  readonly severity: DiagnosticLevel;
  readonly text: string;
  readonly example?: string;
  readonly note?: string;
}

declare const declared: unique symbol;

export type Diagnostic<Code extends string = string, Declaration extends DiagnosticDeclaration = DiagnosticDeclaration> = Declaration & {
  readonly [declared]: true;
  readonly code: Code;
};

export type DiagnosticTable<Table> = {
  readonly [Code in keyof Table & string]: Table[Code] extends DiagnosticDeclaration ? Diagnostic<Code, Table[Code]> : never;
};

export class LineNumber {
  readonly #line: number;

  constructor(line: number) {
    this.#line = line;
  }

  get line(): number {
    return this.#line;
  }
}

export const lineNumber = (line: number): LineNumber => new LineNumber(line);

export type BlankInput = BlankValue | LineNumber;

type AfterLastBrace<Name> = Name extends `${string}{${infer Rest}` ? AfterLastBrace<Rest> : Name;

type BlanksIn<Text> = Text extends `${string}{{${infer Name}}}${infer Rest}` ? AfterLastBrace<Name> | BlanksIn<Rest> : never;

type BlanksOf<Declaration extends DiagnosticDeclaration> = BlanksIn<Declaration["text"] | Declaration["example"] | Declaration["note"]>;

type BlankArguments<Blanks extends string> = [Blanks] extends [never] ? [] : [values: Readonly<Record<Blanks, BlankInput>>];

const BLANK = /\{\{(\w+)\}\}/g;

const SOURCE = Symbol("diagnostic source");

type ReportSource = { readonly entry: Diagnostic; readonly given: Readonly<Record<string, BlankInput>> } | { readonly upstream: string };

type Sourced = Reported & { readonly [SOURCE]?: ReportSource };

export function defineDiagnostics<const Table extends Readonly<Record<string, DiagnosticDeclaration>>>(table: Table): DiagnosticTable<Table> {
  const entries = Object.entries(table).map(([code, declaration]) => [code, Object.freeze({ ...declaration, code })]);
  return Object.freeze(Object.fromEntries(entries)) as DiagnosticTable<Table>;
}

const inCode = (script: string): string => (script.includes("`") ? `\`\` ${script} \`\`` : `\`${script}\``);

const renderedList = (items: readonly string[]): string => {
  const names = items.map(inCode);
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
};

const rendered = (value: BlankInput): string =>
  value instanceof LineNumber ? String(value.line) : typeof value === "object" ? renderedList(value) : String(value);

export function diagnosticMarkup(text: string): MarkupContent {
  return { kind: text.replace(/`[^`]*`/g, "").includes("<") ? "plaintext" : "markdown", value: text };
}

function reportOf(entry: Diagnostic, given: Readonly<Record<string, BlankInput>>): Reported {
  const filled = (text: string) => text.replace(BLANK, (_, name: string) => rendered(given[name]!));
  const text = filled(entry.text);
  const values = Object.fromEntries(Object.entries(given).map(([name, value]) => [name, value instanceof LineNumber ? value.line : value]));
  return {
    code: entry.code,
    severity: entry.severity,
    message: diagnosticMarkup(entry.example === undefined ? text : `${text}\n> e.g. ${inCode(filled(entry.example))}`),
    values,
    ...(entry.note === undefined ? {} : { note: filled(entry.note) }),
    [SOURCE]: { entry, given },
  } as unknown as Sourced;
}

export function report<Entry extends Diagnostic>(diagnostic: Entry, ...values: BlankArguments<BlanksOf<Entry>>): Reported {
  return reportOf(diagnostic, values[0] ?? {});
}

export const inPlainText = (reported: Reported): Reported => ({ ...reported, message: { kind: "plaintext", value: reported.message.value }, plain: true });

export function reportUpstream(code: string | undefined, severity: DiagnosticLevel, text: string): Reported {
  return { code: code ?? "", severity, message: diagnosticMarkup(text), values: {}, [SOURCE]: { upstream: text } } as unknown as Sourced;
}

const upstreamOf = (reported: Reported): string | undefined => {
  const source = (reported as Sourced)[SOURCE];
  return source && "upstream" in source ? source.upstream : undefined;
};

export const declaredKey = (code: unknown, values: BlankValues): string => JSON.stringify([code, values]);

export const reportKey = (reported: Reported): string => upstreamOf(reported) ?? declaredKey(reported.code, reported.values);

export const isSameReport = (a: Reported | undefined, b: Reported): boolean => a?.code === b.code && reportKey(a) === reportKey(b);

export function mapReportedLines(reported: Reported, line: (n: number) => number): Reported {
  const source = (reported as Sourced)[SOURCE];
  if (!source) return reported;
  const inSameForm = (moved: Reported) => (reported.plain ? inPlainText(moved) : moved);
  if ("upstream" in source) {
    const text = withMessageLines(source.upstream, line);
    return text === source.upstream ? reported : inSameForm(reportUpstream(reported.code, reported.severity, text));
  }
  const blanks = Object.entries(source.given);
  if (!blanks.some(([, value]) => value instanceof LineNumber)) return reported;
  const moved = blanks.map(([name, value]) => [name, value instanceof LineNumber ? lineNumber(line(value.line)) : value]);
  return inSameForm(reportOf(source.entry, Object.fromEntries(moved)));
}
