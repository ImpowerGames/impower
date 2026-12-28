import { describe, expect, test } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import { TreeNodeView } from "../../src/compiler/documents/TreeNodeView";
import { sharedSparkdownParser } from "../../src/compiler/syntax/parser";
import { NO_NAMES } from "../../src/compiler/syntax/ruleNames";
import { DiagnosticSeverity, VALIDATION_CODE, type BlankValues } from "../../src/compiler/types/diagnosticTypes";
import type { LocalSyntaxRule, Outcome, ScriptFacts } from "../../src/compiler/validators/contracts";
import { LOCAL_SYNTAX_RULES } from "../../src/compiler/validators/registry";
import { DIRECTIVE_ILLEGAL_CHAR, DIRECTIVE_SYNTAX, UNCLOSED_DIRECTIVE } from "../../src/compiler/validators/syntax/directiveSyntax";
import { SELECTOR_SYNTAX } from "../../src/compiler/validators/syntax/selectorSyntax";
import { SPARKLE_PROP_SYNTAX, SPARKLE_TREE_SYNTAX } from "../../src/compiler/validators/syntax/sparkleSyntax";
import { HEADER_TRAILING_TEXT, STORY_TAG_SYNTAX, UNCLOSED_BLOCK_COMMENT } from "../../src/compiler/validators/syntax/storyTextSyntax";
import { wordedText, wordingOf } from "../../src/compiler/diagnostics/wordedDiagnostics";

const FACTS: ScriptFacts = {
  uri: "file:///test.sd",
  builtinNames: NO_NAMES,
  builtinTypes: NO_NAMES,
};

interface RuleReport {
  from: number;
  to: number;
  severity: DiagnosticSeverity;
  code: string;
  values?: BlankValues;
  message: string;
}

function runRuleStandalone(
  rule: LocalSyntaxRule,
  source: string,
  facts: ScriptFacts = FACTS,
  placed = false,
): RuleReport[] {
  const parser = sharedSparkdownParser(facts.uri);
  const tree = parser.parse(source);
  const read = (from: number, to: number) => source.slice(from, to);
  const nodes = new Set(rule.nodes);
  const results: RuleReport[] = [];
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
    const view = placed ? TreeNodeView.placed(node, depth, read) : TreeNodeView.within(node, statement, depth, read);
    const offset = placed ? 0 : statement.from;
    const outcomes: Outcome[] = rule.check(view, facts, {
      node: () => TreeNodeView.placed(node, depth, read),
      documentText: () => source,
      noteRead: () => {},
    });
    for (const outcome of outcomes) {
      if (outcome.kind !== "diagnostic") continue;
      const { severity, code, message } = wordingOf(outcome);
      results.push({
        from: offset + outcome.from,
        to: offset + outcome.to,
        severity,
        code,
        values: outcome.report?.values,
        message: typeof message === "string" ? message : message.value,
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
      "scene intro\n  ((show music theme))\n  [[stop portrait hero]]\n  [[close menu to home]]\n  [[play a b]]\n  [[:badfilter]]\n  [[show bg using fade using wipe]]\nend\n",
    );
    expect(directiveOutcomes.every((o) => o.code === VALIDATION_CODE)).toBe(true);
    expect(directiveOutcomes.map((o) => o.message)).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Unrecognized audio control"),
        expect.stringContaining("Unrecognized command"),
        expect.stringContaining("`close` takes no `to`"),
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
      '  box @bogusevent=fn #bogusprop=1 #clear={x} #image_slice=-5 #items={',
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
        expect.stringContaining("`image_slice` values cannot be negative"),
        expect.stringContaining("This prop's braces hold no expression"),
        expect.stringContaining("Unrecognized rich text tag `<bogus>`"),
      ]),
    );
    expect(propOutcomes.filter((o) => o.message.includes("#clear"))).toEqual([]);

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
        expect.stringContaining("A line in a layout or component is an element or a control block"),
        "Expected '=' when parsing field, got ':'",
      ]),
    );
  });

  test("STORY_TAG_SYNTAX, UNCLOSED_BLOCK_COMMENT, and HEADER_TRAILING_TEXT run standalone on NodeView", () => {
    const tagOutcomes = runRuleStandalone(STORY_TAG_SYNTAX, "scene intro\n  Hello <speed:2> world\nend\n");
    expect(tagOutcomes).toHaveLength(1);
    expect(tagOutcomes[0]).toMatchObject({ code: "colon-before-tag-value", values: { tag: "speed:2", tag_equals: "speed=2" } });

    const commentOutcomes = runRuleStandalone(UNCLOSED_BLOCK_COMMENT, "/* never closed\n");
    expect(commentOutcomes).toHaveLength(1);
    expect(commentOutcomes[0]?.message).toContain("missing its closing `*/`");

    const headerOutcomes = runRuleStandalone(HEADER_TRAILING_TEXT, "scene intro extra\n  Hi.\nend\n");
    expect(headerOutcomes).toHaveLength(1);
    expect(headerOutcomes[0]?.message).toContain("Unexpected text after the scene's header");
  });

  test("SPARKLE_PROP_SYNTAX validates nested define style in validations-only FastTier without poisoning picture-prop cache", () => {
    const defineBlock = [
      "define style.nested_picture_3725 {",
      '  background_image = "portrait:happy"',
      '  image = "hero:smile"',
      "}",
    ].join("\n");
    const nestedSource = `function wrap()\n${defineBlock}\nend\n`;
    const registry = new SparkdownDocumentRegistry(["validations"]);
    const nestedUri = "file:///nested-style-3725.sd";
    registry.add({ textDocument: { uri: nestedUri, text: nestedSource, version: 1, languageId: "sparkdown" } });
    const collectValidations = (target: SparkdownDocumentRegistry, uri: string) => {
      const messages: string[] = [];
      const iter = target.annotations(uri).validations.iter();
      while (iter.value) {
        messages.push(wordedText(iter.value.type) ?? "");
        iter.next();
      }
      return messages;
    };
    expect(collectValidations(registry, nestedUri)).toContainEqual(
      expect.stringContaining("A background image is drawn still and takes no options"),
    );

    const topLevelRegistry = new SparkdownDocumentRegistry(["validations", "references"]);
    const topUri = "file:///top-style-3725.sd";
    topLevelRegistry.add({ textDocument: { uri: topUri, text: `${defineBlock}\n`, version: 1, languageId: "sparkdown" } });
    expect(collectValidations(topLevelRegistry, topUri)).toContainEqual(
      expect.stringContaining("A background image is drawn still and takes no options"),
    );
    const symbolIds: string[] = [];
    const refIter = topLevelRegistry.annotations(topUri).references.iter();
    while (refIter.value) {
      symbolIds.push(...(refIter.value.type.symbolIds ?? []));
      refIter.next();
    }
    expect(symbolIds).toContain("image.hero:smile");

    const placedSource = `define style.first_3725 {\n  color = "blue"\n}\n\n${defineBlock}\n`;
    const placedOutcomes = runRuleStandalone(SPARKLE_PROP_SYNTAX, placedSource, FACTS, true);
    expect(placedOutcomes.map((o) => o.message)).toContainEqual(
      expect.stringContaining("A background image is drawn still and takes no options"),
    );
  });

  test("SELECTOR_SYNTAX reads placed NodeViews using root-relative offsets", () => {
    const source = [
      "define style.first {",
      '  color = "blue"',
      "}",
      "",
      "define style.second {",
      "  (@theme(dark)) {",
      '    color = "red"',
      "  }",
      "  (@showing(hero)) {",
      '    color = "green"',
      "    padding = 10",
      "    margin = 10",
      "    gap = 10",
      "    width = 100",
      "    height = 100",
      "    opacity = 1",
      "    background_color = \"black\"",
      "    border_color = \"white\"",
      "    text_color = \"white\"",
      "    font_size = 16",
      "  }",
      "  (@theme(sepia)) {",
      '    color = "yellow"',
      "  }",
      "}",
    ].join("\n");
    const outcomes = runRuleStandalone(SELECTOR_SYNTAX, source, FACTS, true);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]?.message).toContain("`@theme` takes `(light)` or `(dark)`, not `(sepia)`");
    expect(source.slice(outcomes[0]!.from, outcomes[0]!.to)).toBe("@theme(sepia)");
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
        messages.push({ from: iter.from, to: iter.to, message: wordedText(iter.value.type) ?? "" });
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

  test("an edit that enters a node again drops the diagnostic a rule had placed before that node's start", () => {
    let reportStale = true;
    const beforeStartRule: LocalSyntaxRule = {
      name: "selectorBeforeStartProbe",
      nodes: ["SelectorStateName"],
      check(node) {
        if (!reportStale) return [];
        return [
          {
            kind: "diagnostic",
            from: node.from - 1,
            to: node.to,
            code: VALIDATION_CODE,
            severity: DiagnosticSeverity.Warning,
            message: "stale-before-start",
          },
        ];
      },
    };

    const prefix = Array.from({ length: 40 }, (_, i) => `var pad${i} = ${i}`);
    const styleLineIndex = prefix.length;
    const source = [
      ...prefix,
      'define style.card { (@hovered) { color = "red" } }',
      "var a = 1",
      "var b = 2",
      "var c = 3",
      "var d = 4",
      "",
    ].join("\n");
    const uri = "file:///pre-context-3725.sd";
    const registry = new SparkdownDocumentRegistry(["validations"], { validations: { rules: [beforeStartRule] } });
    registry.add({ textDocument: { uri, text: source, version: 1, languageId: "sparkdown" } });

    const countMarks = () => {
      let count = 0;
      const iter = registry.annotations(uri).validations.iter();
      while (iter.value) {
        count += 1;
        iter.next();
      }
      return count;
    };
    expect(countMarks()).toBe(1);

    reportStale = false;
    registry.update({
      textDocument: { uri, version: 2 },
      contentChanges: [
        {
          range: { start: { line: styleLineIndex + 3, character: 8 }, end: { line: styleLineIndex + 3, character: 9 } },
          text: "5",
        },
      ],
    });
    expect(countMarks()).toBe(0);
  });
});
