import { describe, expect, test } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import { TreeNodeView } from "../../src/compiler/documents/TreeNodeView";
import { sharedSparkdownParser } from "../../src/compiler/syntax/parser";
import { NO_NAMES } from "../../src/compiler/syntax/ruleNames";
import { DiagnosticSeverity, VALIDATION_CODE } from "../../src/compiler/types/diagnosticTypes";
import type { LocalSyntaxRule, Outcome, ScriptFacts } from "../../src/compiler/validators/contracts";
import { LOCAL_SYNTAX_RULES } from "../../src/compiler/validators/registry";
import { DIRECTIVE_ILLEGAL_CHAR, DIRECTIVE_SYNTAX, UNCLOSED_DIRECTIVE } from "../../src/compiler/validators/syntax/directiveSyntax";
import { SELECTOR_SYNTAX } from "../../src/compiler/validators/syntax/selectorSyntax";
import { SPARKLE_PROP_SYNTAX, SPARKLE_TREE_SYNTAX } from "../../src/compiler/validators/syntax/sparkleSyntax";
import { HEADER_TRAILING_TEXT, STORY_TAG_SYNTAX, UNCLOSED_BLOCK_COMMENT } from "../../src/compiler/validators/syntax/storyTextSyntax";

const FACTS: ScriptFacts = {
  uri: "file:///test.sd",
  builtinNames: NO_NAMES,
  builtinTypes: NO_NAMES,
};

function runRuleStandalone(rule: LocalSyntaxRule, source: string, facts: ScriptFacts = FACTS): { from: number; to: number; severity: DiagnosticSeverity; code: string; message: string }[] {
  const parser = sharedSparkdownParser(facts.uri);
  const tree = parser.parse(source);
  const read = (from: number, to: number) => source.slice(from, to);
  const nodes = new Set(rule.nodes);
  const results: { from: number; to: number; severity: DiagnosticSeverity; code: string; message: string }[] = [];
  const cursor = tree.cursor();
  do {
    if (!nodes.has(cursor.name)) continue;
    const node = cursor.node;
    let statement = node;
    let depth = 0;
    while (statement.parent?.parent) {
      statement = statement.parent;
      depth += 1;
    }
    if (!statement.parent) continue;
    const view = TreeNodeView.within(node, statement, depth, read);
    const outcomes: Outcome[] = rule.check(view, facts, {
      node: () => TreeNodeView.placed(node, depth, read),
      documentText: () => source,
    });
    for (const outcome of outcomes) {
      if (outcome.kind !== "diagnostic") continue;
      results.push({
        from: statement.from + outcome.from,
        to: statement.from + outcome.to,
        severity: outcome.severity,
        code: outcome.code,
        message: typeof outcome.message === "string" ? outcome.message : outcome.message.value,
      });
    }
  } while (cursor.next());
  return results;
}

describe("migrated LocalSyntaxRule plugins (#3725)", () => {
  test("every migrated stateless syntax rule is registered in LOCAL_SYNTAX_RULES", () => {
    const names = new Set(LOCAL_SYNTAX_RULES.map((rule) => rule.name));
    for (const rule of [
      DIRECTIVE_SYNTAX,
      UNCLOSED_DIRECTIVE,
      DIRECTIVE_ILLEGAL_CHAR,
      SELECTOR_SYNTAX,
      SPARKLE_PROP_SYNTAX,
      SPARKLE_TREE_SYNTAX,
      STORY_TAG_SYNTAX,
      UNCLOSED_BLOCK_COMMENT,
      HEADER_TRAILING_TEXT,
    ]) {
      expect(names.has(rule.name)).toBe(true);
    }
  });

  test("DIRECTIVE_SYNTAX, UNCLOSED_DIRECTIVE, and DIRECTIVE_ILLEGAL_CHAR run standalone on NodeView", () => {
    const directiveOutcomes = runRuleStandalone(
      DIRECTIVE_SYNTAX,
      "scene intro\n  ((show music theme))\n  [[stop portrait hero]]\n  [[navigate menu]]\n  [[play a b]]\n  [[:badfilter]]\n  [[show bg using fade using wipe]]\nend\n",
    );
    expect(directiveOutcomes.every((o) => o.code === VALIDATION_CODE)).toBe(true);
    expect(directiveOutcomes.map((o) => o.message)).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Unrecognized audio control"),
        expect.stringContaining("Unrecognized command"),
        expect.stringContaining("Incomplete `navigate`"),
        expect.stringContaining("`play` takes one video name"),
        expect.stringContaining("An image name can't start with `:`"),
        expect.stringContaining("A line takes one `using`"),
      ]),
    );

    const unclosed = runRuleStandalone(UNCLOSED_DIRECTIVE, "scene intro\n  [[show bg\nend\n");
    expect(unclosed).toHaveLength(1);
    expect(unclosed[0]?.severity).toBe(DiagnosticSeverity.Warning);
    expect(unclosed[0]?.message).toContain("opens no directive");

    const illegal = runRuleStandalone(DIRECTIVE_ILLEGAL_CHAR, "scene intro\n  [[show bg $]]\nend\n");
    expect(illegal).toHaveLength(1);
    expect(illegal[0]?.severity).toBe(DiagnosticSeverity.Error);
    expect(illegal[0]?.message).toBe("Invalid syntax");
  });

  test("SELECTOR_SYNTAX validates states, @theme, and unclosed lists while skipping non-config define paren keys", () => {
    const source = [
      "define style.card {",
      "  (@bogus) { color = \"red\" }",
      "  (@hovered(x)) { color = \"blue\" }",
      "  (@theme(sepia)) { color = \"green\" }",
      '  (@theme(dark ")) { opacity = 1 }',
      "}",
      "define custom.item {",
      "  (@bogus) = 1",
      "}",
    ].join("\n");
    const outcomes = runRuleStandalone(SELECTOR_SYNTAX, source);
    expect(outcomes.every((o) => o.code === VALIDATION_CODE)).toBe(true);
    expect(outcomes.map((o) => o.message)).toEqual([
      expect.stringContaining("`@bogus` is not a known state"),
      expect.stringContaining("`@hovered` takes no arguments"),
      expect.stringContaining("`@theme` takes `(light)` or `(dark)`, not `(sepia)`"),
      expect.stringContaining("`@theme` takes `(light)` or `(dark)`, not `(dark \")`"),
      "Missing ')' to close the selector's parameter list",
    ]);
    expect(source.slice(outcomes[0]!.from, outcomes[0]!.to)).toBe("@bogus");
  });

  test("SPARKLE_PROP_SYNTAX and SPARKLE_TREE_SYNTAX validate Sparkle props, closures, elements, and blocks standalone", () => {
    const propSource = [
      "layout hud {",
      "  box @bogusevent=fn #bogusprop=1 #clear={x} #items={",
      "  } {",
      '    text "<bogus>hi</bogus>"',
      "  }",
      "}",
    ].join("\n");
    const propOutcomes = runRuleStandalone(SPARKLE_PROP_SYNTAX, propSource);
    expect(propOutcomes.map((o) => o.message)).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Unrecognized event `@bogusevent`"),
        expect.stringContaining("Unrecognized prop `#bogusprop`"),
        expect.stringContaining("`#clear` takes no bound value"),
        expect.stringContaining("This prop's braces hold no expression"),
        expect.stringContaining("Unrecognized rich text tag `<bogus>`"),
      ]),
    );

    const treeSource = [
      "layout hud {",
      "  dialogue clear",
      "  box = 1",
      "}",
      "define item.sword {",
      "  damage: 5",
      "}",
    ].join("\n");
    const treeOutcomes = runRuleStandalone(SPARKLE_TREE_SYNTAX, treeSource);
    expect(treeOutcomes.map((o) => o.message)).toEqual(
      expect.arrayContaining([
        expect.stringContaining("`clear` here starts a second element named `clear`"),
        expect.stringContaining("A line in a layout, component or screen is an element or a control block"),
        "Expected '=' when parsing field, got ':'",
      ]),
    );
  });

  test("STORY_TAG_SYNTAX, UNCLOSED_BLOCK_COMMENT, and HEADER_TRAILING_TEXT run standalone on NodeView", () => {
    const tagOutcomes = runRuleStandalone(STORY_TAG_SYNTAX, "scene intro\n  Hello <speed:2> world\nend\n");
    expect(tagOutcomes).toHaveLength(1);
    expect(tagOutcomes[0]?.message).toContain("Unknown tag `<speed:2>`");
    expect(tagOutcomes[0]?.message).toContain("<speed=2>");

    const commentOutcomes = runRuleStandalone(UNCLOSED_BLOCK_COMMENT, "/* never closed\n");
    expect(commentOutcomes).toHaveLength(1);
    expect(commentOutcomes[0]?.message).toContain("missing its closing `*/`");

    const headerOutcomes = runRuleStandalone(HEADER_TRAILING_TEXT, "scene intro extra\n  Hi.\nend\n");
    expect(headerOutcomes).toHaveLength(1);
    expect(headerOutcomes[0]?.message).toContain("Unexpected text after the scene's header");
  });

  test("incremental reannotation clears a SelectorStateName diagnostic spanning @ before the node", () => {
    const registry = new SparkdownDocumentRegistry(["validations"]);
    const uri = "file:///selector.sd";
    const before = 'define style.card {\n  (@bogus) { color = "red" }\n}\n';
    registry.add({ textDocument: { uri, text: before, version: 1, languageId: "sparkdown" } });
    const collectMessages = () => {
      const messages: { from: number; to: number; message: string }[] = [];
      const iter = registry.annotations(uri).validations.iter();
      while (iter.value) {
        messages.push({ from: iter.from, to: iter.to, message: iter.value.type.message ?? "" });
        iter.next();
      }
      return messages;
    };
    expect(collectMessages()).toHaveLength(1);
    expect(collectMessages()[0]?.message).toContain("`@bogus` is not a known state");

    registry.update({
      textDocument: { uri, version: 2 },
      contentChanges: [
        {
          range: { start: { line: 1, character: 4 }, end: { line: 1, character: 9 } },
          text: "hovered",
        },
      ],
    });
    expect(collectMessages()).toEqual([]);
  });
});
