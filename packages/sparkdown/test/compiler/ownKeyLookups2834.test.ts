import { afterEach, describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { getProperty } from "../../src/compiler/syntax/propertyPath";
import { foldLayoutTree } from "../../src/compiler/syntax/layoutTree";
import { layoutVariantLimits } from "../../src/compiler/syntax/variantLayouts";
import { morphMotionProblem } from "../../src/morph/motion";
import { sharedLocalFrames } from "../../src/program/saveValueSet";
import { coded, reportText } from "../reportText";

const URI = "file:///main.sd";
const NAMES = ["constructor", "toString", "valueOf", "__proto__"];

const objectMembers = Object.getOwnPropertyNames(Object).sort();
const prototypeMembers = Object.getOwnPropertyNames(Object.prototype).sort();

afterEach(() => {
  expect(Object.getOwnPropertyNames(Object).sort()).toEqual(objectMembers);
  expect(Object.getOwnPropertyNames(Object.prototype).sort()).toEqual(prototypeMembers);
});

const table = <T>(name: string, value: T): Record<string, T> => Object.fromEntries([[name, value]]);

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  });
  return compiler.compile({ textDocument: { uri: URI } }).program;
};

const messages = (program: ReturnType<typeof compile>) =>
  (program.diagnostics?.[URI] ?? []).map((d) => reportText(d));

const heldAt = (holder: object | undefined, name: string): any =>
  Object.getOwnPropertyDescriptor(holder ?? {}, name)?.value;

describe.each(NAMES)("the name %s in the compiler (I-2834)", (name) => {
  test("a property path finds it only where it is written", () => {
    expect(getProperty({}, name)).toBeUndefined();
    expect(getProperty({ a: {} }, `a.${name}`)).toBeUndefined();
    expect(getProperty(table(name, { b: 1 }), `${name}.b`)).toBe(1);
  });

  test("a scene, a function and a branch of that name are listed in the program", () => {
    const program = compile(
      `function ${name}()\n  return 1\nend\nscene start\n  branch ${name}\n    Hello.\n  end\nend\nscene ${name}\n  Hi.\nend\n`,
    );
    expect(heldAt(program.sceneLocations, name)?.[1]).toBe(8);
    expect(Object.keys(program.sceneAssets ?? {})).toContain(name);
    expect(heldAt(program.functionLocations, name)?.[1]).toBe(0);
  });

  test("a layout of that name is found only when the project has one", () => {
    const never = () => false;
    const fold = (sparkle: any) => {
      let seen = 0;
      foldLayoutTree(sparkle, name, () => ((seen += 1), false), { branch: never } as any);
      return seen;
    };
    expect(fold({ layouts: {} })).toBe(0);
    expect(layoutVariantLimits({ layouts: {} } as any, name)).toEqual([]);
  });

  test("a define of a kind with that name is read into the context", () => {
    const program = compile(`define ${name} {\n  size = 1\n}\n\ndefine ${name}.one {\n  size = 2\n}\n`);
    const kind = heldAt(program.context, name);
    expect(kind).toBeTypeOf("object");
    expect(heldAt(kind, "one")).toMatchObject({ size: 2 });
  });

  test("a prop of that name on an element is kept", () => {
    const program = compile(`replace layout main {\n  box #${name}=left {\n    text "Hi"\n  }\n}\n`);
    const [box] = (program.sparkle?.layouts?.["main"]?.children ?? []) as any[];
    expect(heldAt(box?.props, name)).toBeDefined();
  });

  test("a morph field of that name is reported as unknown", () => {
    const program = compile(
      `define morph.blink {\n  ${name} = "bend"\n  keyframes {\n    (0%) { eyes { state = "open" } }\n    (100%) { eyes { state = "open" } }\n  }\n}\n`,
    );
    expect(messages(program)).toContain(coded("unknown-morph-field", { field: name }));
  });

  test("a morph transform function of that name is reported as unknown", () => {
    const problem = morphMotionProblem("transform", `${name.toLowerCase()}(1px)`);
    expect(["invalid-transform", "unknown-transform-function"]).toContain(problem?.code);
  });

  test("a saved local of that name is shared only through its own link", () => {
    const frame = (links?: Record<string, [number, number]>) => ({ scopes: [table(name, "1")], scopeFlows: [], links }) as any;
    expect(sharedLocalFrames([frame({}), frame({})], 0, name)).toEqual([0]);
    expect(sharedLocalFrames([frame(), frame(table(name, [0, 0]))], 0, name)).toEqual([0, 1]);
  });
});
