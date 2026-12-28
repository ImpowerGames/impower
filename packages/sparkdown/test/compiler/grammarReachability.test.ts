import { describe, expect, test } from "vitest";
import { replacementsIn } from "../../../../definitions/src/grammarCopies";
import { expandGrammarVariants } from "../../../../definitions/src/grammarVariants";
import { readGrammarSource, readTopicSources } from "./grammarSource";

const SOURCE = readGrammarSource() as {
  patterns: unknown[];
  luauFile: { rule: string };
  repository: Record<string, unknown>;
  variables: Record<string, unknown>;
};
expandGrammarVariants(SOURCE.repository);
const TOPICS = readTopicSources();
const TOPIC_RULES = TOPICS.flatMap((topic) => Object.keys(topic["repository"] ?? {}));

const KNOWN_UNREACHABLE_RULES = [] as string[];

const VARIABLES_READ_FROM_TYPESCRIPT = [
  "FLOW_MODULE_KEYWORDS",
  "LUAU_LOCAL_DECLARATION_KEYWORDS",
  "LUAU_LOOP_BLOCK_KEYWORDS",
  "STORY_NAME_END",
  "STORY_NAME_START",
];

const KNOWN_UNUSED_VARIABLES = [] as string[];

function visit(node: unknown, onString: (s: string) => void): void {
  if (typeof node === "string") {
    onString(node);
  } else if (Array.isArray(node)) {
    for (const item of node) visit(item, onString);
  } else if (node && typeof node === "object") {
    for (const value of Object.values(node)) visit(value, onString);
  }
}

function includesOf(node: unknown): string[] {
  const found: string[] = [];
  const walk = (n: unknown): void => {
    if (Array.isArray(n)) {
      for (const item of n) walk(item);
    } else if (n && typeof n === "object") {
      for (const [key, value] of Object.entries(n)) {
        if (key === "include" && typeof value === "string") {
          if (value.startsWith("#")) found.push(value.slice(1));
        } else {
          walk(value);
        }
      }
    }
  };
  walk(node);
  return found;
}

function reachableRules(): Set<string> {
  const reached = new Set<string>();
  const queue = [...includesOf(SOURCE.patterns), SOURCE.luauFile.rule];
  while (queue.length) {
    const name = queue.pop()!;
    if (reached.has(name)) continue;
    reached.add(name);
    queue.push(...includesOf(SOURCE.repository[name]));
  }
  return reached;
}

describe("grammar reachability", () => {
  test("only the known follow-up rules are unreachable from the top-level patterns", () => {
    const reached = reachableRules();
    const named = TOPICS.flatMap((topic) => replacementsIn(topic["variants"]));
    visit(TOPICS, (s) => {
      for (const [, names] of s.matchAll(/#([\w|#]+)/g)) named.push(...names!.split("|#"));
    });
    for (const name of named) if (!(name in SOURCE.repository)) reached.add(name);
    const unreachable = [...new Set([...Object.keys(SOURCE.repository), ...TOPIC_RULES])]
      .filter((name) => !reached.has(name))
      .sort();
    expect(unreachable).toEqual([...KNOWN_UNREACHABLE_RULES].sort());
  });

  test("only the known follow-up variables are neither expanded nor read from TypeScript", () => {
    const used = new Set<string>(VARIABLES_READ_FROM_TYPESCRIPT);
    const collect = (s: string) => {
      for (const match of s.matchAll(/\{\{(\w+)\}\}/g)) used.add(match[1]!);
    };
    visit(SOURCE.patterns, collect);
    visit(SOURCE.repository, collect);
    visit(SOURCE.variables, collect);
    visit(TOPICS, collect);
    const names = [SOURCE, ...TOPICS].flatMap((source) => Object.keys(source["variables"] ?? {}));
    const unused = [...new Set(names)]
      .filter((v) => !used.has(v))
      .sort();
    expect(unused).toEqual([...KNOWN_UNUSED_VARIABLES].sort());
  });
});
