import { describe, expect, test } from "vitest";
import { LOCAL_SYNTAX_RULES } from "../../src/compiler/validators/registry";
import { DIRECTIVE_FORM_RULES } from "../../src/compiler/validators/syntax/directiveForm";
import { MAIN_URI, programCompiler } from "../program/programHarness";
import { coded, reportText } from "../reportText";

const compile = (text: string) => programCompiler({ [MAIN_URI]: text }).compile().program as any;

const LAYOUTS = `layout home {
  text "Home"
}

layout settings {
  text "Settings"
}

layout audio {
  text "Audio"
}
`;

const story = (body: string, rest = "", line = "") => `layout menu {
${body}
}

${LAYOUTS}
${rest}
scene start
  ${line}
  Hello.
end
`;

const reports = (text: string): string[] => {
  const lines = text.split("\n");
  return Object.values<any[]>(compile(text).diagnostics ?? {})
    .flat()
    .map(({ range: { start, end }, severity, code, data, message }) => {
      const word = start.line === end.line ? lines[start.line]!.slice(start.character, end.character) : lines[start.line]!.slice(start.character);
      return `${severity === 1 ? "error" : "warning"} ${word}: ${reportText({ code, message, data })}`;
    });
};

const slotsOf = (text: string, layout = "menu"): any[] => {
  const slots: any[] = [];
  const walk = (nodes: any[] | undefined) =>
    nodes?.forEach((node) => {
      if (node.kind === "slot") slots.push(node);
      walk(node.children);
    });
  walk(compile(text).sparkle.layouts[layout].children);
  return slots;
};

describe("a layout's `slot` lists the layouts that show in it (I-3865)", () => {
  test.each([
    ["on a single line", "  slot { home | settings | audio }", ["home", "settings", "audio"]],
    ["on one line, led by a bar", "  slot { | home | settings }", ["home", "settings"]],
    ["one per line, each led by a bar", "  slot {\n    | home\n    | settings\n  }", ["home", "settings"]],
    ["one per line, the first with no bar", "  slot {\n    home\n    | settings\n  }", ["home", "settings"]],
    ["with a single name", "  slot { home }", ["home"]],
    ["inside an element", "  slot {\n    | settings -- the first page\n    | home\n  }", ["settings", "home"]],
    ["with each kind of comment", "  slot {\n    --- the pages\n    | home --[[ first ]]\n    | --- then\n    settings\n  }", ["home", "settings"]],
  ])("%s", (_, body, entries) => {
    const text = story(body);
    expect(slotsOf(text)).toEqual([{ kind: "slot", entries }]);
    expect(reports(text)).toEqual([]);
    const nested = story(`  panel {\n${body}\n    text "Below"\n  }`);
    expect(slotsOf(nested)).toEqual([{ kind: "slot", entries }]);
    expect(reports(nested)).toEqual([]);
    expect(compile(nested).sparkle.layouts.menu.children[0].children).toMatchObject([{ kind: "slot" }, { tag: "text" }]);
  });
});

describe("what a list reports (I-3865)", () => {
  const EXAMPLE = "as `slot { home | settings }`";
  const component = (body: string) => story("  slot { home }", `component card {\n${body}\n}\n`);

  test.each([
    [
      "a name no layout has",
      story("  slot { home | shop }"),
      [`warning shop: ${coded("unresolved-name", { type: "layout", name: "shop" })}`],
      story("  slot { home | settings }"),
    ],
    [
      "a layout in its own list",
      story("  slot { home | menu }"),
      [`warning menu: ${coded("slot-cycle", { layout: "menu", chain: "`menu` lists `menu`" })}`],
      story("  slot { home | audio }"),
    ],
    [
      "a layout in the list of one it shows",
      story("  slot { home | hub }", "layout hub {\n  slot { audio | menu }\n}\n"),
      [
        `warning hub: ${coded("slot-cycle", { layout: "menu", chain: "`menu` lists `hub`, which lists `menu`" })}`,
        `warning menu: ${coded("slot-cycle", { layout: "hub", chain: "`hub` lists `menu`, which lists `hub`" })}`,
      ],
      story("  slot { home | hub }", "layout hub {\n  slot { audio | home }\n}\n"),
    ],
    [
      "a layout that shows itself two lists down",
      story("  slot { hub }", "layout hub {\n  slot { den }\n}\n\nlayout den {\n  slot { menu }\n}\n"),
      [
        `warning hub: ${coded("slot-cycle", { layout: "menu", chain: "`menu` lists `hub`, which lists `den`, which lists `menu`" })}`,
        `warning den: ${coded("slot-cycle", { layout: "hub", chain: "`hub` lists `den`, which lists `menu`, which lists `hub`" })}`,
        `warning menu: ${coded("slot-cycle", { layout: "den", chain: "`den` lists `menu`, which lists `hub`, which lists `den`" })}`,
      ],
      story("  slot { hub }", "layout hub {\n  slot { den }\n}\n\nlayout den {\n  slot { audio }\n}\n"),
    ],
    [
      "a second `slot`",
      story('  slot { home }\n  panel {\n    slot { settings }\n  }'),
      ["warning slot: A layout has one `slot`: list every layout that shows in it there"],
      story('  slot { home | settings }\n  panel {\n    text "x"\n  }'),
    ],
    [
      "a `slot` with no list",
      story("  slot"),
      [`warning slot: A \`slot\` in a layout lists the layouts that show in it, ${EXAMPLE}`],
      story("  slot { home }"),
    ],
    [
      "a named `slot` with no list",
      story("  slot footer"),
      [`warning slot: A \`slot\` in a layout lists the layouts that show in it, ${EXAMPLE}`],
      component("  slot footer"),
    ],
    [
      "an empty list",
      story("  slot { }"),
      [`warning slot: A \`slot\` in a layout lists the layouts that show in it, ${EXAMPLE}`],
      story("  slot {\n    home\n  }"),
    ],
    [
      "a list in a component",
      component("  slot { home }"),
      ["warning { home }: A `slot` in a component takes no list: it is filled where the component is used"],
      component("  slot"),
    ],
    ...["stage", "main", "curtain", "loading", "ending"].map(
      (name) =>
        [
          `\`${name}\` in a list`,
          story(`  slot { home | ${name} }`),
          [`warning ${name}: \`${name}\` opens by itself and cannot be listed in a slot`],
          story("  slot { home | textbox_page }", 'layout textbox_page {\n  text "x"\n}\n'),
        ] as [string, string, string[], string],
    ),
    ...["stage", "main", "curtain"].map(
      (name) =>
        [
          `a list in \`${name}\``,
          story("  slot { home }", `replace layout ${name} {\n  slot { audio }\n}\n`),
          [`warning slot: \`${name}\` opens by itself and takes no \`slot\``],
          story("  slot { home }", `replace layout ${name} {\n  text "x"\n}\n`),
        ] as [string, string, string[], string],
    ),
    [
      "a name before the list",
      story("  slot footer { home }"),
      [`warning footer: A \`slot\` in a layout takes no name: remove \`footer\` and keep the list, ${EXAMPLE}`],
      story("  slot { home }"),
    ],
    [
      "a comma in place of a bar",
      story("  slot { home, settings }"),
      [`warning ,: Put a \`|\` between the layouts in a \`slot\`, ${EXAMPLE}`],
      story("  slot { home | settings }"),
    ],
    [
      "a semicolon in place of a bar",
      story("  slot { home; settings }"),
      [`warning ;: Put a \`|\` between the layouts in a \`slot\`, ${EXAMPLE}`],
      story("  slot { home | settings }"),
    ],
    [
      "a slash in place of a bar",
      story("  slot { home / settings }"),
      [`error /: ${coded("invalid-syntax")}`],
      story("  slot { home | settings }"),
    ],
    [
      "two bars in a row",
      story("  slot { home || settings }"),
      ["warning |: This `|` has no layout after it: write a layout's name there, or remove the `|`"],
      story("  slot { home | settings }"),
    ],
    [
      "names with nothing between them",
      story("  slot {\n    home\n    settings\n  }"),
      [`warning settings: Put a \`|\` between the layouts in a \`slot\`, ${EXAMPLE}`],
      story("  slot {\n    home\n    | settings\n  }"),
    ],
    [
      "a bar with no layout after it",
      story("  slot { home | }"),
      ["warning |: This `|` has no layout after it: write a layout's name there, or remove the `|`"],
      story("  slot { | home }"),
    ],
    [
      "a class on the slot",
      story("  slot.big { home }"),
      ["warning .big: A `slot` in a layout takes its list and nothing else, as in `slot { home | settings }`, so this class is ignored."],
      story("  panel.big {\n    slot { home }\n  }"),
    ],
  ] as [string, string, string[], string][])("%s", (_, written, expected, neighbour) => {
    expect(reports(written)).toEqual(expected);
    expect(reports(neighbour)).toEqual([]);
  });

  test("a second `slot` leaves the layout the first list", () => {
    expect(slotsOf(story("  slot { home }\n  slot { settings }"))).toEqual([{ kind: "slot", entries: ["home"] }, { kind: "slot" }]);
  });

  test("a list with no closing brace takes the layout's, so the layout is reported as left open", () => {
    const text = `layout menu {\n  slot { home | settings\n}\n\n${LAYOUTS}\nscene start\n  Hello.\nend\n`;
    expect(slotsOf(text)).toEqual([{ kind: "slot", entries: ["home", "settings"] }]);
    expect(Object.keys(compile(text).sparkle.layouts).filter((name) => ["menu", "home", "settings"].includes(name))).toEqual(["menu"]);
    expect(reports(text)).toEqual([
      expect.stringMatching(/^error layout menu \{: This layout is missing its closing `\}`/),
      `warning home: ${coded("unresolved-name", { type: "layout", name: "home" })}`,
      `warning settings: ${coded("unresolved-name", { type: "layout", name: "settings" })}`,
    ]);
  });

  test.each([
    ["component", component('  slot\n  { text "x" }'), "A `slot` takes a name and nothing else, as in `slot footer`"],
    ["component, after a line of parts", component('  slot\n  .big { text "x" }'), "A `slot` takes a name and nothing else, as in `slot footer`"],
    ["layout", story('  slot\n  { text "x" }'), `A \`slot\` in a layout takes its list and nothing else, ${EXAMPLE.replace("as", "as in")}`],
  ])("a block on the line after a `slot` is reported as ignored in a %s", (_, text, takes) => {
    expect(reports(text)).toContain(`warning { text "x" }: ${takes}, so this block is ignored.`);
  });
});

describe("what `open` and `close` report for a listed layout (I-3865)", () => {
  const HUB = "layout hub {\n  slot { audio | home }\n}\n";
  const lines = (line: string, body = "  slot { home | settings | hub }") => reports(story(body, HUB, line));

  test.each([
    ["[[open menu to shop_page]]", [`warning shop_page: ${coded("unresolved-name", { type: "layout", name: "shop_page" })}`], "[[open menu to settings]]"],
    ["[[open menu to audio]]", [`warning audio: ${coded("open-path", { layout_outer: "menu", layout: "audio" })}`], "[[open menu to hub to audio]]"],
    [
      "[[open settings]]",
      [`warning settings: ${coded("listed-layout", { layout: "settings", layout_outer: "menu", directive: "[[open menu to settings]]" })}`],
      "[[open menu]]",
    ],
    [
      "[[open audio]]",
      [`warning audio: ${coded("listed-layout", { layout: "audio", layout_outer: "hub", directive: "[[open menu to hub to audio]]" })}`],
      "[[open menu to hub]]",
    ],
    [
      "[[open hub to audio]]",
      [`warning hub: ${coded("listed-layout", { layout: "hub", layout_outer: "menu", directive: "[[open menu to hub to audio]]" })}`],
      "[[open menu to hub to audio wait]]",
    ],
    [
      "[[close settings]]",
      [`warning settings: ${coded("close-of-listed-layout-with-other", { layout: "settings", layout_outer: "menu", layout_outermost: "menu", directive: "[[open menu to home]]" })}`],
      "[[close menu]]",
    ],
    [
      "[[close audio]]",
      [`warning audio: ${coded("close-of-listed-layout-with-other-inside", { layout: "audio", layout_outer: "hub", layout_outermost: "menu", directive: "[[open menu to hub to home]]" })}`],
      "[[clear textstream]]",
    ],
    [
      "[[open hub to settings to audio]]",
      [
        `warning hub: ${coded("listed-layout", { layout: "hub", layout_outer: "menu", directive: "[[open menu to hub]]" })}`,
        `warning settings: ${coded("open-path", { layout_outer: "hub", layout: "settings" })}`,
        `warning audio: ${coded("open-path", { layout_outer: "settings", layout: "audio" })}`,
      ],
      "[[open menu to hub to audio]]",
    ],
  ])("%s", (line, expected, neighbour) => {
    expect(lines(line)).toEqual(expected);
    expect(lines(neighbour)).toEqual([]);
  });

  const offersPaths = (line: string) => {
    const found = Object.values<any[]>(compile(story("  slot { home | settings | hub }", HUB, line)).diagnostics ?? {}).flat();
    const listed = found.filter(({ code }) => code === "listed-layout");
    expect(listed, line).toHaveLength(1);
    return listed[0].data?.listedLayout?.paths;
  };

  test.each([
    ["[[open hub]]"],
    ["[[ open  hub  wait ]]"],
    ["[[open hub to audio]]"],
    ["[[open hub using fade over 0.5s after 1 ease linear with shake over 2 wait]]"],
    ["[[open hub to audio using fade]]"],
  ])("%s carries the full path for a fix", (line) => {
    expect(offersPaths(line)).toEqual([["menu", "hub"]]);
  });

  test.each([
    ["[[open hub in menu]]"],
    ["[[open hub home using fade]]"],
    ["[[open hub 0.5]]"],
    ["[[open hub +]]"],
    ["[[open hub + wait]]"],
    ["[[open hub wait +]]"],
    ["[[open hub using fade bogus]]"],
    ["[[open hub wait bogus]]"],
    ["[[open hub wait 0.5]]"],
    ["[[open hub to audio bogus]]"],
    ["[[open hub to audio in menu]]"],
    ["[[open hub to audio wait bogus]]"],
    ["[[open hub to audio to]]"],
    ["[[open hub to audio to 0.5]]"],
    ["[[open hub to settings]]"],
    ["[[open hub to nowhere]]"],
    ["[[open hub to]]"],
    ["[[open hub to 0.5]]"],
    ["[[open hub using fade to audio]]"],
    ["[[open hub using fade using dissolve]]"],
    ["[[open hub using]]"],
    ["[[open hub with]]"],
    ["[[open hub over bogus]]"],
    ["[[open hub at left]]"],
  ])("%s carries no path, because the line would still be wrong with it", (line) => {
    expect(offersPaths(line)).toBeUndefined();
  });

  test("every rule that judges the form of a `[[ ]]` line is asked before the full path is offered as a fix", () => {
    const names = LOCAL_SYNTAX_RULES.filter(({ nodes }) => nodes.includes("ImageCommand")).map(({ name }) => name);
    expect(DIRECTIVE_FORM_RULES.map(({ name }) => name).sort()).toEqual(names.sort());
  });

  test("a layout listed nowhere opens and closes by its bare name", () => {
    expect(lines("[[open settings]] [[close settings]]", "  slot { home }")).toEqual([]);
  });

  test("closing the only layout in a list names the outer one alone", () => {
    expect(lines("[[close settings]]", "  slot { settings }")).toEqual([
      `warning settings: ${coded("close-of-listed-layout", { layout: "settings", layout_outer: "menu", layout_outermost: "menu" })}`,
    ]);
  });
});
