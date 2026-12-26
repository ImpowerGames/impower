import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { File } from "../../src/compiler/types/programTypes";
import {
  createSceneAssetCapture,
  type SceneAssetCapture,
} from "../../src/compiler/types/programTypes";
import { type SparkProgram } from "../../src/compiler/types/programTypes";
import { programLocator } from "../../src/compiler/workspace/programLocator";
import { generatePerfScreenplay } from "./perfFixture";

const URI = "file://proj/main.sd";

const script = (text: string): File => ({
  uri: URI,
  type: "script",
  name: "main",
  ext: "sd",
  text,
  version: 1,
  languageId: "sparkdown",
});

const asset = (type: string, name: string, ext: string): File => ({
  uri: `file://proj/${name}.${ext}`,
  type,
  name,
  ext,
  src: `/file:/proj/${name}.${ext}?v=1`,
});

const ASSETS: File[] = [
  asset("image", "room", "png"),
  asset("image", "bunny", "svg"),
  asset("image", "hat", "svg"),
  asset("audio", "theme", "mp3"),
  asset("audio", "chime", "wav"),
  asset("video", "clip", "mp4"),
];

const FIXTURE = `store mood = "hat"

scene start
  [[show backdrop room]]
  -> A
end

scene A
  [[show portrait bunny:hat+hat]]
  ((play music theme))
  [[open hud]]
  branch inner
    Hi there. [[show portrait bunny]]
    choose
      * Go
        -> B
      * Stay
        -> Other ->
    then (after)
      done
    end
  end
  & Fn()
  [[load Other]]
  -> B
end

scene B
  [[show backdrop room]]
  done
end

scene Other
  ((play sound chime))
  done
end

function Fn()
  local x = 1
end
`;

function compile(text: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [script(text), ...ASSETS],
  });
  return compiler.compile({ textDocument: { uri: URI } }).program;
}

describe("program.sceneAssets", () => {
  const program = compile(FIXTURE);
  const sceneAssets = program.sceneAssets!;

  it("has an entry per top-level flow, including functions, and none for a no-scene placeholder", () => {
    expect(Object.keys(sceneAssets).sort()).toEqual(
      ["A", "B", "Fn", "Other", "start"].sort(),
    );
    expect(sceneAssets["A"]!.kind).toBe("scene");
    expect(sceneAssets["Fn"]!.kind).toBe("function");
  });

  it("records the start scene's directives under its own name", () => {
    expect(sceneAssets["start"]!.kind).toBe("scene");
    expect(sceneAssets["start"]!.image).toEqual(["room"]);
    expect(sceneAssets["start"]!.successors).toEqual(["A"]);
  });

  it("unions a scene's names in first-use order and records the functions it calls", () => {
    const a = sceneAssets["A"]!;
    expect(a.image).toEqual(["bunny:hat", "hat", "bunny"]);
    expect(a.audio).toEqual(["theme"]);
    expect(a.layouts).toEqual(["hud"]);
    expect(a.loads).toEqual(["Other"]);
    expect(a.calls).toEqual(["Fn"]);
    expect(sceneAssets["Fn"]!.image).toEqual([]);
  });

  it("classifies divert edges into successors and calls", () => {
    const a = sceneAssets["A"]!;
    expect(a.successors.sort()).toEqual(["B", "Other"]);
    expect(a.successors).not.toContain("Fn");
    expect(sceneAssets["B"]!.successors).toEqual([]);
    expect(sceneAssets["Other"]!.audio).toEqual(["chime"]);
  });

  it("is static when every name is authored literally", () => {
    for (const flow of Object.values(sceneAssets)) {
      expect(flow.dynamic).toBeUndefined();
      expect(flow.dynamicBases).toBeUndefined();
    }
  });

  it("lists beats in document order with addresses the program locates", () => {
    const a = sceneAssets["A"]!;
    const listed = a.beats.filter((b) => b.image || b.audio || b.layouts || b.loads);
    const kinds = listed.map((b) =>
      b.image ? "image" : b.audio ? "audio" : b.layouts ? "layouts" : "loads",
    );
    expect(kinds).toEqual(["image", "audio", "layouts", "image", "loads"]);
    expect(listed[0]!.image).toEqual(["bunny:hat", "hat"]);
    expect(listed[3]!.image).toEqual(["bunny"]);
    expect(listed.map((b) => b.text)).toEqual([undefined, undefined, undefined, true, undefined]);
    const locator = programLocator(program);
    for (const beat of a.beats) {
      expect(locator.sceneAt(beat.address)).toBe("A");
      expect(locator.locationOf(beat.address)).toBeDefined();
    }
  });
});

class Probe extends SparkdownCompiler {
  build(captures: Record<string, SceneAssetCapture>, functionNames: string[]) {
    const program: SparkProgram = {
      uri: URI,
      scripts: {},
      files: {},
      chunks: { isFunctionNamed: (name) => functionNames.includes(name) } as SparkProgram["chunks"],
    } as SparkProgram;
    this._materializer.populateSceneAssets(program, true, new Map(Object.entries(captures)));
    return program.sceneAssets!;
  }
}

describe("populateSceneAssets", () => {
  it("widens a flow by the functions it calls, transitively, and classifies edges", () => {
    const captures: Record<string, SceneAssetCapture> = {
      A: {
        beats: [{ address: 1, image: ["a1"], audio: ["m"] }],
        edges: [
          { target: "Helper", call: true },
          { target: "B", call: false },
          { target: "A", call: false },
        ],
        dynamic: false,
        dynamicBases: [],
      },
      Helper: {
        beats: [{ address: 2, image: ["h1", "a1"], layouts: ["hud"] }],
        edges: [{ target: "Deeper", call: true }],
        dynamic: false,
        dynamicBases: [],
      },
      Deeper: {
        beats: [{ address: 3, image: ["d1"] }],
        edges: [{ target: "Helper", call: true }],
        dynamic: true,
        dynamicBases: ["d"],
      },
      B: {
        beats: [],
        edges: [{ target: "Tunneled", call: false }],
        dynamic: false,
        dynamicBases: [],
      },
      Tunneled: createSceneAssetCapture(),
    };
    const result = new Probe().build(captures, ["Helper", "Deeper"]);
    expect(result["A"]!.kind).toBe("scene");
    expect(result["Helper"]!.kind).toBe("function");
    expect(result["A"]!.image).toEqual(["a1", "h1", "d1"]);
    expect(result["A"]!.audio).toEqual(["m"]);
    expect(result["A"]!.layouts).toEqual(["hud"]);
    expect(result["A"]!.calls).toEqual(["Helper"]);
    expect(result["A"]!.successors).toEqual(["B"]);
    expect(result["A"]!.dynamic).toBe(true);
    expect(result["A"]!.dynamicBases).toEqual(["d"]);
    expect(result["A"]!.beats).toEqual(captures["A"]!.beats);
    expect(result["A"]!.beats).not.toBe(captures["A"]!.beats);
    expect(result["B"]!.successors).toEqual(["Tunneled"]);
    expect(result["B"]!.dynamic).toBeUndefined();
  });
});

describe("the load arrow", () => {
  const scenes = `scene B
  [[show backdrop room]]
  done
end

scene Fn
  done
end
`;

  it("lowers `-> load X` to a load directive before the divert", () => {
    const program = compile(`scene A\n  Hi.\n  -> load B\nend\n\n${scenes}`);
    const a = program.sceneAssets!["A"]!;
    expect(a.loads).toEqual(["B"]);
    expect(a.successors).toEqual(["B"]);
    expect(a.beats.map((b) => b.loads)).toEqual([undefined, ["B"]]);
    expect(a.beats.map((b) => b.text)).toEqual([true, undefined]);
  });

  it("keeps the caller's scene through a tunnel and a thread", () => {
    const program = compile(
      `scene A\n  Hi.\n  -> load B ->\n  <- load B\n  done\nend\n\n${scenes}`,
    );
    const a = program.sceneAssets!["A"]!;
    expect(a.loads).toEqual(["B"]);
    expect(a.successors).toEqual(["B"]);
  });

  it("works on a choice and after display text, as its own beat", () => {
    const program = compile(
      `scene A\n  Hi there. -> load B\n  choose\n    * Go -> load B\n  end\nend\n\n${scenes}`,
    );
    const a = program.sceneAssets!["A"]!;
    expect(a.loads).toEqual(["B"]);
    expect(a.beats.filter((b) => b.loads).length).toBe(2);
  });

  it("warns when load sits on a chain or a tunnel-onwards", () => {
    const program = compile(`scene A\n  -> load B -> Fn\n  ->-> \nend\n\n${scenes}`);
    const messages = Object.values(program.diagnostics ?? {})
      .flat()
      .map((d: any) =>
        typeof d?.message === "string" ? d.message : (d?.message?.value ?? ""),
      );
    expect(messages.some((m) => m.includes("`load` applies to a single target"))).toBe(
      true,
    );
  });
});

describe("video assets", () => {
  it("reach the asset channel and the context like images do", () => {
    const program = compile("scene A\n  done\nend\n");
    expect(program.assets?.["video"]?.["clip"]?.src).toBe(
      "/file:/proj/clip.mp4?v=1",
    );
    expect(program.context?.["video"]?.["clip"]?.$type).toBe("video");
  });
});

describe("perf fixture", () => {
  it("captures every scene's backdrop of a large screenplay", () => {
    const sceneCount = 40;
    const text = generatePerfScreenplay(sceneCount);
    const compiler = new SparkdownCompiler();
    compiler.configure({ files: [script(text)] });
    const program = compiler.compile({ textDocument: { uri: URI } }).program;
    for (let s = 0; s < sceneCount; s++) {
      const scene = program.sceneAssets?.[`Scene_${s}`];
      expect(scene?.kind).toBe("scene");
      expect(scene?.image).toContain(`location_${s % 10}`);
      expect(scene?.beats.find((b) => b.image)?.image).toEqual([`location_${s % 10}`]);
    }
  });
});

describe("a flow's kind (I-4118)", () => {
  const program = compile(`function __helper()
  return 1
end

function outer()
  local function shared()
    return 1
  end
  return shared()
end

scene start
  & __helper()
  -> __cellar
end

scene __cellar
  [[show backdrop room]]
  In the cellar.
  branch __inner
    [[show portrait hat]]
    Deeper in.
    -> __for_1
  end
end

scene __for_1
  [[show portrait bunny]]
  In the loop.
  -> shared
end

scene shared
  Together.
end
`);
  const sceneAssets = program.sceneAssets!;

  it("is a scene for every scene, whatever its name", () => {
    for (const name of ["start", "__cellar", "__for_1", "shared"]) {
      expect([name, sceneAssets[name]!.kind]).toEqual([name, "scene"]);
    }
  });

  it("is a function for a declared function whose name starts with two underscores", () => {
    expect(sceneAssets["__helper"]!.kind).toBe("function");
    expect(sceneAssets["outer"]!.kind).toBe("function");
    expect(sceneAssets["start"]!.calls).toEqual(["__helper"]);
  });

  it("lists a jump to such a scene as what comes next, and keeps each scene's own pictures", () => {
    expect(sceneAssets["start"]!.successors).toEqual(["__cellar"]);
    expect(sceneAssets["start"]!.image).toEqual([]);
    expect(sceneAssets["__cellar"]!.successors).toEqual(["__for_1"]);
    expect(sceneAssets["__cellar"]!.calls).toEqual([]);
    expect(sceneAssets["__cellar"]!.image).toEqual(["room", "hat"]);
    expect(sceneAssets["__for_1"]!.successors).toEqual(["shared"]);
  });

  it("follows an edit that turns a function into a scene of the same name", () => {
    const source = (flow: string) => `scene start\n  Hi.\nend\n\n${flow}\n`;
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: [script(source("function __room()\n  return 1\nend")), ...ASSETS],
    });
    const before = compiler.compile({ textDocument: { uri: URI } }).program.sceneAssets!;
    expect(before["__room"]!.kind).toBe("function");
    compiler.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [{ text: source("scene __room\n  Hello.\nend") }],
    });
    const after = compiler.compile({ textDocument: { uri: URI } }).program.sceneAssets!;
    expect(after["__room"]!.kind).toBe("scene");
  });
});
