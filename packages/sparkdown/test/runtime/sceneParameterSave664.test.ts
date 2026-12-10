import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";
import * as internal from "./runtimeTestHarness";

const compile = (context: RecordingContext, source: string) =>
  makeRuntimeStoryFromSource(`${source}scene start\nend\n`, context);

const enter = (context: RecordingContext, source: string, args: unknown[] = []) => {
  const ctx = compile(context, source);
  expect(ctx.errorMessages).toEqual([]);
  ctx.story.ChoosePathString("entry", true, args);
  const text = ctx.story.ContinueMaximally();
  return { ctx, text, save: () => ctx.story.state.ToJson() as string };
};

const compileInternal = (source: string) => internal.makeRuntimeStoryFromSource(`${source}scene start\nend\n`);

const enterInternal = (source: string, args: unknown[] = []) => {
  const ctx = compileInternal(source);
  expect(ctx.errorMessages).toEqual([]);
  ctx.story.ChoosePathString("entry", true, args);
  const text = ctx.story.ContinueMaximally();
  return { ctx, text, save: () => ctx.story.state.ToJson() as string };
};

describe("entering a scene by name binds its parameters", () => {
  test("control: a scene without parameters saves after it runs", (context) => {
    const { text, save } = enter(context, "scene entry\n  Hello.\nend\n");
    expect(text).toBe("Hello.\n");
    expect(save).not.toThrow();
  });

  test("a scene entered without its argument runs with it nil and saves", (context) => {
    const { text, save } = enter(context, "scene entry(first: string)\n  Hello {first}.\nend\n");
    expect(text).toBe("Hello nil.\n");
    expect(save).not.toThrow();
  });

  test("a scene entered without its variadic arguments runs with `...` empty and saves", (context) => {
    const { text, save } = enter(context,
      'scene entry(...: string)\n  local first = ...\n  Hello {first}, {select("#", ...)}.\nend\n',
    );
    expect(text).toBe("Hello nil, 0.\n");
    expect(save).not.toThrow();
  });

  test("a scene entered with fewer arguments than parameters gives the rest nil and saves", (context) => {
    const { text, save } = enter(context,
      "scene entry(first: string, second: string)\n  {first} and {second}.\nend\n",
      ["Ann"],
    );
    expect(text).toBe("Ann and nil.\n");
    expect(save).not.toThrow();
  });

  test("a scene entered with its argument binds it", (context) => {
    const { text, save } = enter(context, "scene entry(first: string)\n  Hello {first}.\nend\n", ["Ann"]);
    expect(text).toBe("Hello Ann.\n");
    expect(save).not.toThrow();
  });

  test("a variadic scene entered with arguments takes them all in `...`", (context) => {
    const { text, save } = enter(context,
      'scene entry(...: string)\n  local first = ...\n  Hello {first}, {select("#", ...)}.\nend\n',
      ["Ann", "Bo"],
    );
    expect(text).toBe("Hello Ann, 2.\n");
    expect(save).not.toThrow();
  });

  test("the durable save of a scene entered without its argument writes, loads and runs on", () => {
    const source = "scene entry(first: string)\n  Hello {first}.\n  Bye {first}.\nend\n";
    const ctx = compileInternal(source);
    expect(ctx.errorMessages).toEqual([]);
    ctx.story.keepBeatSnapshots = true;
    ctx.story.ChoosePathString("entry");
    expect(ctx.story.Continue()).toBe("Hello nil.\n");
    const saved = ctx.story.toSave();
    const other = compileInternal(source);
    other.story.keepBeatSnapshots = true;
    other.story.loadSave(saved);
    expect(other.story.currentText?.trim()).toBe("Hello nil.");
    expect(other.story.Continue()).toBe("Bye nil.\n");
  });

  test("the save of a scene entered without its argument loads", () => {
    const { save } = enterInternal("scene entry(first: string)\n  Hello {first}.\nend\n");
    const saved = save();
    const other = compileInternal("scene entry(first: string)\n  Hello {first}.\nend\n");
    expect(() => other.story.state.LoadJson(saved)).not.toThrow();
  });
});
