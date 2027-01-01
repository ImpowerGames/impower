import { describe, expect, test } from "vitest";
import { undeclaredTargetMessage } from "../../src/game/modules/ui/inspect/UndeclaredTargets";
import { drawnInLayouts } from "./harness/drawnElements";
import { typed } from "./harness/reactiveDrivers";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const story = (template: string, lines: string[]) => `define character.RAFFLES {
  name = "RAFFLES"
}

component words {
  box.memo { text }
}

layout phone {
  text.clock
  thread {
    stream {
      ${template}
      template.bubble #kind=dialogue { text }
    }
  }
}

scene start
${lines.map((line) => `  ${line}`).join("\n")}
  RAFFLES: two >
end
`;

async function played(source: string) {
  const h = createHarness(source, 0, { reactive: true, autoOpenAll: false });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  h.game.start();
  await flushMicrotasks(40);
  await typed(h);
  return {
    drawn: Object.values(drawnInLayouts(h)).flat(),
    warnings: h.messages
      .filter((m: any) => m?.method === "game/runtimeError")
      .map((m: any) => String(m.params?.message ?? "")),
  };
}

describe("a line written to a name that only a stream's template takes (#3822)", () => {
  test.each([
    ["the layout's own name, taken by the template's kind", "template #kind=phone { text }", ["@phone: one >"]],
    ["another name, taken by the template's kind", "template #kind=memo { text }", ["[[open phone]]", "@memo: one >"]],
    ["another name, taken by the template's class", "template.memo { text }", ["[[open phone]]", "@memo: one >"]],
    ["another name, the class of an element inside the template", "template { box.memo { text } }", ["[[open phone]]", "@memo: one >"]],
    ["another name, the class of an element in a component", "template { words() }", ["[[open phone]]", "@memo: one >"]],
  ])("is drawn with no warning for %s", async (_, template, lines) => {
    const { drawn, warnings } = await played(story(template, lines));
    expect(drawn).toContain("one");
    expect(warnings).toEqual([]);
  });

  test.each([
    ["outside the stream", "clock", "template #kind=phone { text }"],
    ["inside the template", "memo", "template { text.memo }"],
  ])("is drawn nowhere and warned about when it is only the class of a text %s", async (_, name, template) => {
    const { drawn, warnings } = await played(story(template, ["[[open phone]]", `@${name}: one >`]));
    expect(drawn).not.toContain("one");
    expect(warnings).toEqual([undeclaredTargetMessage(name)]);
  });
});
