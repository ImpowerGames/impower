import { describe, expect, test } from "vitest";
import { BUILTINS_PRELUDE } from "../harness/compilePrelude";
import { readBuiltinTypes, typeAliasesIn } from "../harness/definition-types/builtinDefinitionTypes";
import {
  ANY,
  compareDefinition,
  type DefinitionType,
  named,
  optional,
  printType,
  table,
  type TableType,
  type TypeComparison,
  typeOfValue,
  union,
  valueFits,
} from "../harness/definition-types/definitionType";
import { readEngineTypes } from "../harness/definition-types/engineDefinitionTypes";
import { DEFAULT_SCHEMA_DEFINITIONS } from "../../src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";

const LIMIT = 60_000;

const PARSED_TEXT_EFFECTS = {
  reason: "the compiler reads what an author writes in a text effect into numbers, lengths and colours, and the engine's type is that parsed form",
  disagreements: [
    {
      property: "texteffect.keyframes[].translate",
      builtin: "(number | string)?",
      engine: '{ x: { unit: "%" | "em" | "px", value: number }, y: { unit: "%" | "em" | "px", value: number } }?',
    },
    { property: "texteffect.keyframes[].rotate", builtin: "(number | string)?", engine: "number?" },
    { property: "texteffect.keyframes[].scale", builtin: "(number | string)?", engine: "{ number }?" },
    { property: "texteffect.keyframes[].color", builtin: "string?", engine: "{ number }?" },
    { property: "texteffect.timing.delay", builtin: "number | string", engine: "number" },
    { property: "texteffect.timing.duration", builtin: "number | string", engine: "number" },
    { property: "texteffect.timing.stagger_delay", builtin: "number | string", engine: "number" },
  ],
};

const ENGINE_LACKS = {
  "config.interpreter.fallbacks[string]": "a project may add a name to the block, and the engine reads only the four it starts with",
};

const LEFT_OUT = "a default would change what every definition of the kind compiles to, and leaving the property out already has a meaning";
const ANY_NAME = "the engine reads whatever names a definition sets, and the built-in one is not open";

const BUILTIN_LACKS = {
  "animation.timing.end_delay": LEFT_OUT,
  "animation.timing.iteration_start": LEFT_OUT,
  "animation.timing.playback_rate": LEFT_OUT,
  "color.value": "the built-in `color` sets nothing, and each named colour sets its own value",
  "graphic.src": LEFT_OUT,
  "inflection[string]": ANY_NAME,
  "morph.default": LEFT_OUT,
  "morph.method": LEFT_OUT,
  "morph.replay": LEFT_OUT,
  "morph.rest": LEFT_OUT,
  "morph.spread": LEFT_OUT,
  "morph.timing.iteration_delay_max": LEFT_OUT,
  "morph.timing.iteration_delay_min": LEFT_OUT,
  "morph.timing.sync": LEFT_OUT,
  "morph.unless": LEFT_OUT,
  "morph.when": LEFT_OUT,
  "prosody[string]": ANY_NAME,
  "style[string]": "a style takes any style property, and the built-in one sets none",
  "synth.bitcrush.order": LEFT_OUT,
  "synth.delay.order": LEFT_OUT,
  "synth.distortion.order": LEFT_OUT,
  "synth.name": LEFT_OUT,
  "transition[string]": ANY_NAME,
  "typewriter.start_after": LEFT_OUT,
};

const NO_ENGINE_TYPE = {
  config: "it holds no property of its own, and each `config` group has its own type",
  "config.typecheck": "the compiler reads it, not the engine",
  game: "the engine writes its values while a game runs",
  screen: "it holds no property",
  video: "only its `src` is read, with the other assets",
};

const NO_BUILTIN_DEFINITION = {
  layout: "the built-ins define layouts by name, with no definition of the kind itself",
};

const ENGINE_TYPE_IS_ANY = {
  component: "its properties are the ones each component declares",
  layout: "it holds elements, not properties",
  theme: "its properties are the ones each theme sets",
};

const ENGINE_TYPES_NO_DEFINITION_USES = {
  "messages between the engine and the page": [
    "assets/AssetItem",
    "assets/AssetsProgressParams",
    "assets/ConfigureAssetsParams",
    "assets/GiveUpAssetsParams",
    "assets/LoadAssetsParams",
    "assets/LoadAssetsResult",
    "assets/PrefetchAssetsParams",
    "assets/ReleaseAssetsParams",
    "audio/AudioPlayerUpdate",
    "audio/BatchAudioPlayersParams",
    "audio/ConfigureAudioMixerParams",
    "audio/LoadAudioPlayerParams",
    "audio/LoadAudioPlayerResult",
    "ui/ElementContent",
    "world/ExitWorldParams",
    "world/LoadWorldParams",
  ],
  "what the engine keeps while a game runs": [
    "audio/AudioPlayerState",
    "audio/ChannelState",
    "audio/InstrumentState",
    "audio/MidiChannelState",
    "audio/MidiTrackState",
    "logic/BlockState",
    "logic/FlowLocation",
    "logic/VariableData",
    "ui/CastState",
    "ui/ElementState",
    "ui/ImageState",
    "ui/OwnedMotion",
    "ui/PageState",
    "ui/Presented",
    "ui/StandingScreen",
    "ui/StreamState",
    "ui/TextReason",
    "ui/TextState",
  ],
  "a line of story as the engine reads it": [
    "interpreter/Chunk",
    "interpreter/InstructionOptions",
    "interpreter/Phrase",
    "interpreter/Syllable",
  ],
  "notes, sounds and curves the engine works out": [
    "audio/AudioContext",
    "audio/Hertz",
    "audio/Instrument",
    "audio/Midi",
    "audio/MidiEvent",
    "audio/Note",
    "audio/SoundPlaybackControl",
    "audio/Synth: SynthConfig",
    "audio/SynthControllerEvent",
    "audio/Tone",
    "audio/ToneSequence",
    "rhythm/BSNote",
    "rhythm/Beat",
    "ui/CurveType",
    "ui/EaseType",
  ],
};

const WORDS_OF_A_STRING = {
  "a color is any CSS color, and the schema offers two": [
    "gradient.stops[].color",
    "graphic.shapes[].fill_color",
    "graphic.shapes[].stroke_color",
    "shadow.layers[].color",
  ],
  "a browser takes more than the listed words, such as `550`, `100 900` and `oblique 10deg`": ["font.font_style", "font.font_weight"],
  "the text is the author's": ["typewriter.prefix", "typewriter.suffix"],
  "the built-in typewriter leaves the property out, so it has no type to compare with the words": ["typewriter.start_after"],
};

const engine = readEngineTypes();
const builtins = readBuiltinTypes();

function readingAlone(definition: string, written: string, replacement: string) {
  const from = BUILTINS_PRELUDE.indexOf(`define ${definition} {`);
  const source = `${typeAliasesIn(BUILTINS_PRELUDE)}${BUILTINS_PRELUDE.slice(from, BUILTINS_PRELUDE.indexOf("\n}\n", from) + 3)}`;
  expect(source.split(written), written).toHaveLength(2);
  return readBuiltinTypes(source.replace(written, replacement));
}

function drift({ definitions } = builtins): TypeComparison {
  const found: TypeComparison = { mismatches: [], builtinLacks: [], engineLacks: [] };
  for (const [definition, type] of definitions) {
    const read = engine.definitions.get(definition);
    if (read?.kind !== "table") continue;
    const { mismatches, builtinLacks, engineLacks } = compareDefinition(definition, type, read);
    found.mismatches.push(...mismatches);
    found.builtinLacks.push(...builtinLacks);
    found.engineLacks.push(...engineLacks);
  }
  return found;
}

const driftAfter = (definition: string, written: string, replacement: string) => drift(readingAlone(definition, written, replacement));

function misfits({ values } = builtins): string[] {
  return [...values].flatMap(([definition, value]) => {
    const read = engine.definitions.get(definition) ?? engine.definitions.get(definition.split(".")[0]!);
    if (read?.kind !== "table") return [];
    return Object.entries(value)
      .filter(([key, field]) => {
        const type = read.properties.get(key) ?? read.values;
        return !key.startsWith("$") && !(type && valueFits(field, type));
      })
      .map(([key]) => `${definition}.${key}`);
  });
}

interface ListedWords {
  property: string;
  words: string[];
  type: DefinitionType | undefined;
}

const membersOf = (type: DefinitionType): DefinitionType[] => (type.kind === "union" ? type.types : [type]);

function wordsIn(options: unknown, type: DefinitionType | undefined, property: string): ListedWords[] {
  if (options === null || typeof options !== "object") return [];
  if (!Array.isArray(options)) {
    if ("$type" in options && !("$name" in options)) return [];
    const properties = type?.kind === "table" ? type.properties : undefined;
    return Object.entries(options).flatMap(([key, inner]) => (key.startsWith("$") ? [] : wordsIn(inner, properties?.get(key), `${property}.${key}`)));
  }
  const words = options.filter((option) => typeof option === "string");
  if (words.length > 0) return [{ property, words, type }];
  return options.flatMap((option) => wordsIn(option, type?.kind === "array" ? type.element : undefined, `${property}[]`));
}

const listedWords = ({ definitions } = builtins, schemas: object = DEFAULT_SCHEMA_DEFINITIONS): ListedWords[] =>
  Object.entries(schemas).flatMap(([type, { $schema }]) => (definitions.get(type)?.properties.size ? wordsIn($schema, definitions.get(type), type) : []));

const isOfWords = ({ type }: ListedWords): boolean => type !== undefined && membersOf(type).some(({ kind }) => kind === "word");

const wordDrift = (listed = listedWords()): string[] =>
  listed.filter(isOfWords).flatMap(({ property, words, type }) => {
    const typed = membersOf(type!).flatMap((member) => (member.kind === "word" && member.value !== "" ? [member.value] : []));
    const [listing, taking] = [words, typed].map((names) => [...names].sort().join(" | "));
    return listing === taking ? [] : [`${property} lists ${listing} and takes ${taking}`];
  });

describe("the built-in definitions against the engine's types", { timeout: LIMIT }, () => {
  test("every type a built-in definition has is the one the engine reads, or a listed disagreement", () => {
    expect(drift().mismatches).toEqual(PARSED_TEXT_EFFECTS.disagreements);
  });

  test("every property only one side has is listed", () => {
    const { builtinLacks, engineLacks } = drift();
    expect(engineLacks.sort()).toEqual(Object.keys(ENGINE_LACKS));
    expect(builtinLacks.sort()).toEqual(Object.keys(BUILTIN_LACKS).sort());
  });

  test("every kind and engine type with nothing to compare is listed", () => {
    const defined = [...builtins.definitions.keys()].sort();
    const read = [...engine.definitions.keys()].sort();
    expect(defined.filter((definition) => !read.includes(definition))).toEqual(Object.keys(NO_ENGINE_TYPE));
    expect(read.filter((definition) => !defined.includes(definition))).toEqual(Object.keys(NO_BUILTIN_DEFINITION));
    expect(read.filter((definition) => engine.definitions.get(definition) === ANY)).toEqual(Object.keys(ENGINE_TYPE_IS_ANY));
    expect([...engine.unread].sort()).toEqual(Object.values(ENGINE_TYPES_NO_DEFINITION_USES).flat().sort());
  });

  test("every named built-in definition holds values the engine's type accepts", () => {
    expect(misfits()).toEqual([]);
    expect(misfits(readingAlone("channel.ambient", '"stack"', '"stak"'))).toEqual(["channel.ambient.play_behavior"]);
    expect(misfits(readingAlone("channel.ambient", "play_behavior", "declare play_behavor"))).toEqual(["channel.ambient.play_behavor"]);
  });
});

describe("the words of the schemas against the types of the built-in definitions (I-4229)", { timeout: LIMIT }, () => {
  test("a property whose type is made of words lists the same words", () => {
    expect(wordDrift()).toEqual([]);
    expect(listedWords().filter(isOfWords).map(({ property }) => property).sort()).toEqual([
      "ease.method",
      "gradient.type",
      "graphic.shapes[].stroke_cap",
      "graphic.shapes[].stroke_join",
      "metadata.typecheck",
      "synth.arpeggio.direction",
      "synth.arpeggio.steps[].shape",
      "synth.ring.shape",
      "synth.shape",
      "synth.tremolo.shape",
      "synth.vibrato.shape",
      "synth.wahwah.shape",
    ]);
  });

  test("every other property that lists words is named with the reason", () => {
    const others = listedWords().filter((listed) => !isOfWords(listed));
    expect(others.map(({ property }) => property).sort()).toEqual(Object.values(WORDS_OF_A_STRING).flat().sort());
  });

  test("a word that only one side has is reported with its property", () => {
    const typed = readingAlone("ease", '"linear" | "steps"', '"linear" | "bounce"');
    expect(wordDrift(listedWords(typed))).toEqual(["ease.method lists cubic-bezier | linear | steps and takes bounce | cubic-bezier | linear"]);
    expect(wordDrift(listedWords(builtins, { gradient: { $schema: { type: ["linear"] } } }))).toEqual(["gradient.type lists linear and takes linear | radial"]);
  });
});

describe("the drift check", { timeout: LIMIT }, () => {
  test("names the property and both types when an annotation disagrees", () => {
    expect(driftAfter("channel", '"replace" | "stack"', '"replace" | "queue"').mismatches).toEqual([
      { property: "channel.play_behavior", builtin: '"queue" | "replace"', engine: '"replace" | "stack"' },
    ]);
    expect(driftAfter("synth", "  time: number,", "  time: string,").mismatches).toEqual([
      { property: "synth.envelope.points[].time", builtin: "string", engine: "number" },
    ]);
    expect(driftAfter("config.ui", "...: number", "...: string").mismatches).toEqual([
      { property: "config.ui.breakpoints[string]", builtin: "string", engine: "number" },
    ]);
  });

  test("names the property and both types when a default with no annotation disagrees", () => {
    expect(driftAfter("mixer", "gain = 1", 'gain = "loud"').mismatches).toEqual([
      { property: "mixer.gain", builtin: "string", engine: "number" },
    ]);
    expect(driftAfter("ease", 'method: "cubic-bezier" | "linear" | "steps" =', "method =").mismatches).toEqual([
      { property: "ease.method", builtin: "string", engine: '"cubic-bezier" | "linear" | "steps"' },
    ]);
  });

  test("names a property that only one side makes optional inside a written table type", () => {
    const withOrder = (path: string) => ({ property: `synth.${path}.order`, builtin: "number", engine: "number?" });
    expect(driftAfter("synth", "  order: number?,", "  order: number,").mismatches).toEqual(
      ["vibrato", "tremolo", "ring", "wahwah"].map(withOrder),
    );

    const synth = engine.definitions.get("synth") as TableType;
    const vibrato = synth.properties.get("vibrato") as TableType;
    const rate = optional(vibrato.properties.get("rate")!);
    const drifted = table([...synth.properties, ["vibrato", table([...vibrato.properties, ["rate", rate]])]]);
    expect(compareDefinition("synth", builtins.definitions.get("synth")!, drifted).mismatches).toEqual([
      { property: "synth.vibrato.rate", builtin: "number", engine: "number?" },
    ]);
  });

  test("names the property inside a table of any names", () => {
    expect(driftAfter("morph", "  blend: MorphBlend?,", "  blend: string?,").mismatches).toEqual([
      { property: "morph.layers[string].blend", builtin: "string?", engine: '("cut" | "fade" | "morph" | "scale")?' },
    ]);
  });

  test("compares an open type that shares a type with a named property", () => {
    const text = named("string");
    const number = named("number");
    const openMismatches = (shared: DefinitionType, builtin: DefinitionType, read: DefinitionType) =>
      compareDefinition("kind", table([["mode", shared]], builtin), table([["mode", shared]], read)).mismatches;
    const mismatch = (builtin: string, read: string) => [{ property: "kind[string]", builtin, engine: read }];
    expect(openMismatches(text, optional(text), optional(text))).toEqual([]);
    expect(openMismatches(text, text, optional(text))).toEqual(mismatch("string", "string?"));
    expect(openMismatches(text, named("nil"), optional(text))).toEqual(mismatch("nil", "string?"));
    expect(openMismatches(number, text, union([number, text]))).toEqual([]);
    expect(openMismatches(number, number, union([number, text]))).toEqual(mismatch("number", "number | string"));
  });

  test("reads a styled text as a StoryText", () => {
    const styled = { $parts: ["<color=red>MIA</color>"] };
    const { properties } = engine.definitions.get("character") as TableType;
    expect(valueFits(styled, properties.get("name")!)).toBe(true);
    expect(valueFits(styled, properties.get("avatar")!)).toBe(false);
    expect(printType(typeOfValue(styled))).toBe("StoryText");
  });

  test("names a property that only the built-in definition has", () => {
    expect(driftAfter("mixer", "gain = 1", "gain = 1\n  pan = 0").engineLacks).toEqual(["mixer.pan"]);
  });

  test("reads each form of TypeScript type as its Luau one", () => {
    const read = (definition: string) => printType(engine.definitions.get(definition)!);
    expect(read("channel")).toBe('{ loop: boolean, mixer: (mixer | string)?, play_behavior: "replace" | "stack" }');
    expect(read("audio")).toBe("{ cues: { number }, loop: boolean?, loop_end: number, loop_start: number, src: string, volume: number }");
    expect(read("gradient")).toBe(
      '{ angle: number, stops: { { color: string?, opacity: number?, position: (number | string)? } }, type: "linear" | "radial" }',
    );
    expect(read("layeredimage")).toBe("{ assets: { [string]: filteredimage | image | layeredimage } | { filteredimage | image | layeredimage } }");
    expect(read("morph")).toContain("[string]: (number | {");
  });
});
