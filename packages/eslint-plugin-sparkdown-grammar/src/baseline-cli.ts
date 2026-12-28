import { readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Linter, type Rule } from "eslint";
import yml from "eslint-plugin-yml";
import { BASELINED_RULES, BASELINE_FILE, GRAMMAR_FILES, GRAMMAR_SOURCES, TOPIC_FILES } from "./index.ts";
import type { BaselinedRule, Finding } from "./utils/baseline.ts";
import { SETTINGS_KEY, type GrammarSources } from "./utils/grammar-index.ts";
import { find as tagNameSymmetry } from "./rules/tag-name-symmetry.ts";
import { find as lookaround } from "./rules/lookaround-needs-rival-comment.ts";
import { find as unreferencedRule } from "./rules/no-unreferenced-rule.ts";
import { find as unreferencedVariable } from "./rules/no-unreferenced-variable.ts";
import { find as repeatedFragment } from "./rules/no-repeated-fragment.ts";
import { find as longPattern } from "./rules/name-long-pattern-parts.ts";
import { find as scopedEnd } from "./rules/scoped-end-has-bailout.ts";

const FINDERS: Record<(typeof BASELINED_RULES)[number], BaselinedRule["find"]> = {
  "tag-name-symmetry": tagNameSymmetry,
  "lookaround-needs-rival-comment": lookaround,
  "no-unreferenced-rule": unreferencedRule,
  "no-unreferenced-variable": unreferencedVariable,
  "no-repeated-fragment": repeatedFragment,
  "name-long-pattern-parts": longPattern,
  "scoped-end-has-bailout": scopedEnd,
};

export type Baseline = Record<string, Record<string, number>>;

export function collectFindings(
  source: string,
  filename = "grammar.yaml",
  sources: GrammarSources = {},
): Record<string, Finding[]> {
  const collected: Record<string, Finding[]> = {};
  const found: Finding[] = [];
  const rules: Record<string, Rule.RuleModule> = {};
  for (const name of BASELINED_RULES) {
    collected[name] = [];
    rules[name] = {
      create(context) {
        return {
          "Program:exit"() {
            for (const finding of FINDERS[name](context)) {
              context.report({ loc: finding.loc, message: String(found.push(finding) - 1) });
            }
          },
        };
      },
    };
  }
  const linter = new Linter({ configType: "flat", cwd: dirname(resolve(filename)) });
  const messages = linter.verify(
    source,
    [
      ...(yml.configs["flat/base"] as Linter.Config[]),
      {
        files: [basename(filename)],
        plugins: { "sparkdown-grammar": { rules } },
        settings: { [SETTINGS_KEY]: sources },
        rules: Object.fromEntries(
          BASELINED_RULES.map((name) => [`sparkdown-grammar/${name}`, "error"]),
        ),
      },
    ],
    resolve(filename),
  );
  const fatal = messages.find((m) => m.fatal);
  if (fatal) throw new Error(`could not parse the grammar: ${fatal.message}`);
  for (const { ruleId, message } of messages) {
    const name = ruleId?.split("/")[1];
    if (name) collected[name]?.push(found[Number(message)]!);
  }
  return collected;
}

export function countByOwner(findings: Record<string, Finding[]>): Baseline {
  const baseline: Baseline = {};
  for (const name of Object.keys(findings).sort()) {
    const counts: Record<string, number> = {};
    for (const finding of findings[name]!) {
      counts[finding.owner] = (counts[finding.owner] ?? 0) + 1;
    }
    baseline[name] = Object.fromEntries(
      Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    );
  }
  return baseline;
}

export function collectGrammarFindings(files: readonly string[] = GRAMMAR_FILES): Record<string, Finding[]> {
  const findings: Record<string, Finding[]> = {};
  for (const file of files) {
    const found = collectFindings(readFileSync(file, "utf8"), file, GRAMMAR_SOURCES);
    for (const [name, list] of Object.entries(found)) {
      findings[name] = [...(findings[name] ?? []), ...list];
    }
  }
  return findings;
}

function main(): number {
  const findings = collectGrammarFindings(GRAMMAR_FILES.filter((file) => !TOPIC_FILES.includes(file)));
  const current = countByOwner(findings);
  if (process.argv.includes("--write")) {
    writeFileSync(BASELINE_FILE, `${JSON.stringify(current, null, 2)}\n`);
    console.log(`wrote ${fileURLToPath(BASELINE_FILE)}`);
  }
  const saved = JSON.parse(readFileSync(BASELINE_FILE, "utf8")) as Baseline;
  let over = 0;
  for (const name of BASELINED_RULES) {
    const list = findings[name]!;
    const kinds = new Map<string, number>();
    for (const f of list) {
      const kind = f.data?.["kind"] ?? f.messageId;
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    }
    const breakdown = [...kinds].map(([k, n]) => `${k} ${n}`).join(", ");
    const owners = Object.keys(current[name] ?? {}).length;
    console.log(`${name}: ${list.length} findings in ${owners} owners (${breakdown})`);
    const allowed = saved[name] ?? {};
    const now = current[name] ?? {};
    for (const owner of new Set([...Object.keys(allowed), ...Object.keys(now)])) {
      const a = allowed[owner] ?? 0;
      const n = now[owner] ?? 0;
      if (n > a) {
        over++;
        console.log(`  over:  ${owner} has ${n}, baseline allows ${a}`);
      } else if (n < a) {
        console.log(`  fell:  ${owner} has ${n}, baseline allows ${a}`);
      }
    }
  }
  for (const [name, list] of Object.entries(collectGrammarFindings(TOPIC_FILES))) {
    for (const { owner } of list) {
      over++;
      console.log(`${name}: ${owner} is in a topic file, which has no baseline`);
    }
  }
  return over > 0 ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main();
}
