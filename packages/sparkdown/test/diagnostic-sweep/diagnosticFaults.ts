import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { Range, SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import { compileTyped } from "../typecheck/compiledTypes";

export const SCRIPT_URI = "file:///main.sd";

export type Diagnostics = Readonly<Record<string, readonly Pick<SparkDiagnostic, "range" | "message" | "code" | "data">[]>>;

export interface ScriptReports {
  readonly diagnostics: Diagnostics;
  readonly hidden: readonly string[];
}

const NAME = /#?[\w$]+/g;
const PLACEHOLDER_TYPE = /\*(?:blocked|blocked-tp|pending-expansion)-\d+\*/g;

const isGenerated = (name: string): boolean => name.includes("$") || name.startsWith("__");

export const generatedNamesIn = (message: string, script: string): string[] => {
  const names = (message.match(NAME) ?? []).filter((name) => isGenerated(name) && !script.includes(name));
  const placeholders = (message.match(PLACEHOLDER_TYPE) ?? []).filter((name) => !script.includes(name));
  return [...new Set([...names, ...placeholders])];
};

const written = ({ start, end }: Range): string => `${start.line}:${start.character}-${end.line}:${end.character}`;

export const faultsIn = (script: string, { diagnostics, hidden }: ScriptReports): string[] => {
  const faults = hidden.map((report) => `dropped for its range: ${report}`);
  for (const [uri, reports] of Object.entries(diagnostics)) {
    const place = uri === SCRIPT_URI ? "" : `${uri} `;
    for (const { range, message } of reports) {
      const text = typeof message === "string" ? message : message.value;
      const at = `${place}${written(range)} ${text}`;
      const { start, end } = range;
      if (Math.min(start.line, start.character, end.line, end.character) < 0) {
        faults.push(`negative position: ${at}`);
      }
      if (written(range) === "0:0-0:0" && (place !== "" || script.trim() !== "")) {
        faults.push(`no position: ${at}`);
      }
      const names = generatedNamesIn(text, script);
      if (names.length > 0) {
        faults.push(`generated name ${names.join(", ")}: ${at}`);
      }
    }
  }
  return faults;
};

export class ScriptSweeper {
  protected readonly _compiler = new SparkdownCompiler();
  protected _version = 0;

  constructor(readonly seeded: boolean) {
    this._compiler.configure({ seedBuiltinsIntoStory: seeded });
  }

  async reports(text: string, useBuiltinsPrelude = true): Promise<ScriptReports> {
    this._version += 1;
    this._compiler.configure({
      useBuiltinsPrelude,
      files: [
        {
          uri: SCRIPT_URI,
          type: "script",
          name: "main",
          ext: "sd",
          text,
          version: this._version,
          languageId: "sparkdown",
        },
      ],
    });
    const hidden: string[] = [];
    const saved = { ...console };
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      console[method] = () => {};
    }
    console.warn = (first: unknown, ...rest: unknown[]) => {
      if (first === "HIDDEN") {
        hidden.push(rest.map(String).join(" "));
      }
    };
    try {
      const { program } = await compileTyped(this._compiler, SCRIPT_URI);
      return { diagnostics: program.diagnostics ?? {}, hidden };
    } finally {
      Object.assign(console, saved);
    }
  }

  async faults(text: string, useBuiltinsPrelude = true): Promise<string[]> {
    return faultsIn(text, await this.reports(text, useBuiltinsPrelude));
  }
}
