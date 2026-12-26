import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";

const URI = "file:///proj/main.sd";

const FIELD = "field_at_cursor";

const VALUE = 7177;

const SEPARATOR_MESSAGES = ["Put `,` or `;` between fields", "Expected ',' after table constructor element"];

const compiler = new SparkdownCompiler();

let version = 0;

const compile = (text: string) => {
  version += 1;
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version, languageId: "sparkdown" }],
  } as never);
  return compiler.compile({ textDocument: { uri: URI } } as never).program;
};

const holdsField = (value: unknown): boolean =>
  typeof value === "object" &&
  value !== null &&
  Object.entries(value).some(([key, held]) => (key === FIELD && String(held) === String(VALUE)) || holdsField(held));

export function compilerReadsFieldAt(marked: string): boolean {
  const [before, after] = marked.split("@1") as [string, string];
  const { context, chunks, diagnostics } = compile(`${before}${FIELD} = ${VALUE}${after}`);
  const line = before.split("\n").length - 1;
  const asksForSeparator = Object.values(diagnostics ?? {})
    .flat()
    .some(({ message, range }) => {
      const text = typeof message === "string" ? message : message.value;
      return range.start.line === line && SEPARATOR_MESSAGES.some((expected) => text.startsWith(expected));
    });
  const emitted = chunks?.initialization.some((chunk) => chunk.includes(VALUE)) ?? false;
  return !asksForSeparator && (holdsField(context) || emitted);
}
