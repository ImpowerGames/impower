import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, test, vi } from "vitest";
import { withoutErrorTypes } from "../../src/compiler/typecheck/bridge/errorTypeText";
import type { SparkdownAnalysis } from "../../src/compiler/typecheck/bridge/SparkdownAnalysis";
import { analyzedState, DEADLINE, disposeAnalyses, newAnalysis, newCompiler } from "../analysis-backend/analysisSession";
import { checkWithOfficialLuau, closeOfficialSession } from "../luau-conformance/officialCheck";
import type { PortedCase, PortedCheck } from "../luau-conformance/typecheck/portedCases";
import { withShallowerSnippets } from "../luau-conformance/typecheck/shallowerSnippets";
import { wordedCode, wordedText } from "../../src/compiler/diagnostics/wordedDiagnostics";

const ports = vi.hoisted(() => new Map<string, PortedCase[]>());
vi.mock("../luau-conformance/typecheck/portedCases", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../luau-conformance/typecheck/portedCases")>()),
  portUpstreamFile: (file: string, cases: PortedCase[]) => {
    ports.set(file, withShallowerSnippets(file, cases));
  },
}));
const { checksOf } = await import("../luau-conformance/typecheck/portedCases");

const PORTS = join(dirname(fileURLToPath(import.meta.url)), "..", "luau-conformance", "typecheck");
for (const file of readdirSync(PORTS).filter((f) => /^TypeInfer.*\.test\.ts$/.test(f)).sort()) {
  await import(`../luau-conformance/typecheck/${file}`);
}

const HEADER = "---\ntypecheck: strict\n---\n";
const HEADER_LINES = 3;
const GROUP_LIMIT_MS = 180_000;

afterEach(async () => {
  closeOfficialSession();
  await disposeAnalyses();
});

const standsAlone = (check: PortedCheck): boolean =>
  !(check.definitions || check.globals || check.moduleSources || check.hiddenTypes || check.setup || check.sourceTypes || check.unparsed || check.malformed || check.notApplicable || check.internalError);

const inFunction = (source: string): string => `function checked(...)\n${source}\nend\n`;

const written = (line: number, column: number, code: string | undefined, message: string): string =>
  `${line}:${column} ${code}: ${message.split("\n")[0]}`;

const inScriptLines = (message: string): string =>
  message.replace(/(previously defined at line )(\d+)/, (_, words: string, line: string) => `${words}${Number(line) + HEADER_LINES}`);

const once = (lines: string[]): string[] => [...new Set(lines)].sort();

const ASSIGNED_NAME = "a name the program assigns is known before its assignment, as any";
const FIXTURE_NAME = "Luau's test fixture declares a name the shipped checker does not have";
const PLACED = "an unfinished inference is shown where it happened";
const TESTED_ANY = "a call of a value that may be any is a call of any";
const KNOWN_DIFFERENCES: Record<string, string> = {
  global_emplacing_steals_type_from_elsewhere: ASSIGNED_NAME,
  fuzzer_pack_check_missing_follow: ASSIGNED_NAME,
  fuzz_simplify_combinatorial_explosion: ASSIGNED_NAME,
  fuzz_missing_follow_table_freeze: ASSIGNED_NAME,
  fuzzer_simplify_table_indexer: ASSIGNED_NAME,
  type_remover_heap_use_after_free: ASSIGNED_NAME,
  fuzz_avoid_singleton_union: ASSIGNED_NAME,
  fuzzer_avoid_emplacing_blocked_types_you_dont_own: ASSIGNED_NAME,
  fuzzer_attach_polarity_to_ret_free_type: ASSIGNED_NAME,
  fuzzer_global_type_inference: ASSIGNED_NAME,
  cannot_call_a_function_union: FIXTURE_NAME,
  "table::insert_should_not_report_errors_when_correct_overload_is_picked": FIXTURE_NAME,
  loop_iter_metamethod_not_enough_returns: PLACED,
  dcr_delays_expansion_of_function_containing_blocked_parameter_type: TESTED_ANY,
};

async function shipped(analysis: SparkdownAnalysis, uri: string, source: string): Promise<string[]> {
  const { documents, names, definitionNames } = analyzedState(newCompiler({ [uri]: HEADER + source }), [uri]);
  const result = await analysis.check(documents, names, DEADLINE, undefined, definitionNames);
  if (result.status !== "ok") return [`${result.status} ${result.message ?? ""}`];
  return result.documents[0]!.diagnostics.map((diagnostic) =>
    written(diagnostic.start.line - HEADER_LINES, diagnostic.start.character, wordedCode(diagnostic), wordedText(diagnostic)),
  );
}

function plain(source: string): string[] {
  const result = checkWithOfficialLuau(source, { mode: "strict", fixture: "BuiltinsFixture" });
  try {
    return result.diagnostics
      .filter(({ code }) => code !== "UnknownRequire")
      .map(({ line, column, code, message }) => written(line, column, code, inScriptLines(withoutErrorTypes(message))));
  } finally {
    result.dispose!();
  }
}

describe("the shipped checker answers Luau's own type checking snippets as Luau does (I-914)", () => {
  let compared = 0;

  test.each([...ports])(
    "%s",
    async (_file, cases) => {
      const analysis = await newAnalysis();
      const differing: { name: string; shipped: string[]; plain: string[] }[] = [];
      for (const ported of cases) {
        for (const check of checksOf(ported)) {
          if (check.load !== undefined || !standsAlone(check)) continue;
          const source = inFunction(check.source);
          const wanted = once(plain(source));
          if (wanted.some((line) => line.includes(" SyntaxError: "))) continue;
          const answer = once(await shipped(analysis, `inmemory:///${compared++}.sd`, source));
          if (JSON.stringify(answer) !== JSON.stringify(wanted)) differing.push({ name: ported.name, shipped: answer, plain: wanted });
        }
      }
      expect(differing.filter(({ name }) => !(name in KNOWN_DIFFERENCES))).toEqual([]);
      expect([...new Set(differing.map(({ name }) => name))].sort()).toEqual(cases.map(({ name }) => name).filter((name) => name in KNOWN_DIFFERENCES).sort());
    },
    GROUP_LIMIT_MS,
  );

  test("most snippets are compared", () => {
    expect(compared).toBeGreaterThan(1900);
  });
});
