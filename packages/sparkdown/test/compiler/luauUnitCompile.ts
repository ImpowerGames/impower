import type { Tree } from "@lezer/common";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import { messageOf, NOT_SYNTAX } from "./luauSyntaxReadings";

const ROOT = "inmemory:///main.sd";
const MODULE = "inmemory:///module.luau";
const RUNS_MODULE = "scene start\n  run module\n  Done.\nend\n";

const scriptFile = (uri: string, text: string) => {
  const [name, ext] = uri.slice(uri.lastIndexOf("/") + 1).split(".");
  return { uri, type: "script", name, ext, text, version: 1, languageId: "sparkdown" };
};

export const NOT_SYNTAX_IN_STORY: RegExp[] = [
  ...NOT_SYNTAX,
  /^target not found: /,
  /^Could not find /,
  /^A choice with the same label name /,
  / must be called as a function: /,
  / hasn't been marked as a function, but it's being called as one\./,
  /^Functions may not contain diverts, /,
];

export interface SyntaxReport {
  offset: number;
  text: string;
}

function treeText(tree: Tree): string {
  let written = "";
  tree.iterate({
    enter: ({ name, from, to }) => {
      written += `(${name} ${from} ${to}`;
    },
    leave: () => {
      written += ")";
    },
  });
  return written;
}

function quietly<T>(run: () => T): T {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return run();
  } finally {
    Object.assign(console, { warn, error, log });
  }
}

export class LuauUnitCompile {
  private readonly compiler = new SparkdownCompiler();
  private readonly lineStarts = [0];
  private version = 1;
  readonly cold: SyntaxReport[];
  readonly tree: Tree;
  private readonly coldState: string;
  private readonly uri: string;

  constructor(
    private readonly text: string,
    private readonly notSyntax: readonly RegExp[] = NOT_SYNTAX,
    luauFile = false,
  ) {
    this.uri = luauFile ? MODULE : ROOT;
    for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) this.lineStarts.push(i + 1);
    this.compiler.configure({ files: [scriptFile(this.uri, text), ...(luauFile ? [scriptFile(ROOT, RUNS_MODULE)] : [])] } as never);
    this.cold = this.compile();
    this.tree = this.currentTree();
    this.coldState = this.state(this.cold);
  }

  private compile(): SyntaxReport[] {
    const { program } = quietly(() => this.compiler.compile({ textDocument: { uri: ROOT } } as never));
    return (program.diagnostics?.[this.uri] ?? [])
      .filter((d) => d.severity === DiagnosticSeverity.Error && !this.notSyntax.some((pattern) => pattern.test(messageOf(d))))
      .map((d) => {
        const { line, character } = d.range.start;
        return { offset: (this.lineStarts[line] ?? this.text.length) + character, text: `${line + 1}:${character} ${messageOf(d)}` };
      });
  }

  private currentTree(): Tree {
    const tree = this.compiler.documents.tree(this.uri);
    if (!tree) throw new Error("The compiler kept no syntax tree for the document");
    return tree;
  }

  private state(reports: SyntaxReport[]): string {
    const errors = reports.map((report) => report.text).sort();
    return `${errors.length ? errors.join("\n") : "no syntax error"}\n${treeText(this.currentTree())}`;
  }

  private position(offset: number) {
    let line = 0;
    while (line + 1 < this.lineStarts.length && this.lineStarts[line + 1]! <= offset) line++;
    return { line, character: offset - this.lineStarts[line]! };
  }

  private replace(from: number, removed: number, text: string): void {
    const start = this.position(from);
    const end = { line: start.line, character: start.character + removed };
    this.compiler.updateDocument({ textDocument: { uri: this.uri, version: ++this.version }, contentChanges: [{ range: { start, end }, text }] } as never);
  }

  retyped(offsets: readonly number[]): string | undefined {
    const ordered = [...new Set(offsets)].sort((a, b) => a - b);
    for (const at of [...ordered].reverse()) this.replace(at, 1, "");
    this.compile();
    for (const at of ordered) this.replace(at, 0, this.text[at]!);
    const state = this.state(this.compile());
    if (state === this.coldState) return undefined;
    const [cold, incremental] = [this.coldState, state].map((written) => written.slice(0, written.lastIndexOf("\n")));
    return cold === incremental ? "the incremental tree differs from the cold one" : `cold:\n${cold}\nincremental:\n${incremental}`;
  }
}

export function characterToRetype(text: string, from: number, to: number): number {
  for (let at = Math.floor((from + to) / 2); at < to; at++) if (/\S/.test(text[at]!)) return at;
  return from;
}
