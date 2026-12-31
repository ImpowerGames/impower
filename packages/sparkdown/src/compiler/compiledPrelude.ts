/// <reference path="../sd-raw.d.ts" />

import { H_CODE_WORDS, HEADER_WORDS } from "../program/ProgramChunk";
import { flagsOf, Op, opOf, SET_DECLARE, SET_GLOBAL } from "../program/ProgramInstructions";
import type { ProgramRoot } from "../program/ProgramRoot";
import BUILTINS_PRELUDE from "./builtins/builtins.sd?raw";
import { BUILTINS_PRELUDE_URI, type CompiledPrelude, type PreludeProvider } from "./builtins/preludeTypes";
import { annotationsIn, type BuiltinTypes } from "./validators/opaque/definitionAnnotationTypes";
import { projectLayersOf } from "./materialize/definitionLayersChannel";
import { SparkdownCompiler } from "./SparkdownCompiler";
import { createSparkdownParser } from "./syntax/parser";
import { LAYOUT_STRUCT_TYPE } from "./syntax/ruleNames";
import { sparkdownUnits } from "./typecheck/bridge/LuauDocumentChecker";
import { LuauDocumentCache } from "./typecheck/bridge/luauDocumentCache";
import type { DefinitionLayerByName } from "./types/definitionTypes";
import { LANGUAGE_NAME, type ParsedText } from "./types/documentTypes";
import type { SparkProgram } from "./types/programTypes";

interface WeakParsedText {
  tree: WeakRef<ParsedText["tree"]>;
  parser: WeakRef<ParsedText["parser"]>;
  text: string;
}

interface CachedPrelude {
  context: Record<string, any>;
  written: Record<string, any>;
  definitionLayers: DefinitionLayerByName;
  root: ProgramRoot | undefined;
  sparkle: Record<string, any>;
  parsed: WeakParsedText | undefined;
}

const heldParse = (
  held: WeakParsedText | undefined,
): ParsedText | undefined => {
  const tree = held?.tree.deref();
  const parser = held?.parser.deref();
  return held && tree && parser ? { tree, parser, text: held.text } : undefined;
};

const weakParse = (
  parsed: ParsedText | undefined,
): WeakParsedText | undefined =>
  parsed && {
    tree: new WeakRef(parsed.tree),
    parser: new WeakRef(parsed.parser),
    text: parsed.text,
  };

const markedBuiltin = (sparkle: NonNullable<SparkProgram["sparkle"]>): NonNullable<SparkProgram["sparkle"]> => ({
  ...sparkle,
  components: Object.fromEntries(
    Object.entries(sparkle.components ?? {}).map(([name, component]) => [name, { ...component, builtin: true }]),
  ),
});

let _cachedPrelude: CachedPrelude | null = null;

export function getCompiledPrelude(): CompiledPrelude {
  if (_cachedPrelude) {
    return {
      context: _cachedPrelude.context,
      written: _cachedPrelude.written,
      definitionLayers: _cachedPrelude.definitionLayers,
      root: _cachedPrelude.root,
      sparkle: _cachedPrelude.sparkle,
      parsed: heldParse(_cachedPrelude.parsed),
    };
  }
  const preludeConfig = {
    useBuiltinsPrelude: false,
    skipValidation: true,
    definitions: { builtins: {} as any },
    files: [
      {
        uri: BUILTINS_PRELUDE_URI,
        type: "script",
        name: "__builtins__",
        ext: "sd",
        text: BUILTINS_PRELUDE,
        version: 0,
        languageId: LANGUAGE_NAME,
      } as any,
    ],
  };
  const compiler = new SparkdownCompiler();
  compiler.configure(preludeConfig);
  const { program } = compiler.compile({
    textDocument: { uri: BUILTINS_PRELUDE_URI },
  });
  _cachedPrelude = {
    context: program.context ?? {},
    written: compiler.writtenDefinitions(),
    definitionLayers: projectLayersOf(program.definitionLayers),
    root: program.chunks,
    sparkle: markedBuiltin(program.sparkle ?? {}),
    parsed: weakParse(compiler.documents.parsedText(BUILTINS_PRELUDE_URI)),
  };
  return {
    context: _cachedPrelude.context,
    written: _cachedPrelude.written,
    definitionLayers: _cachedPrelude.definitionLayers,
    root: _cachedPrelude.root,
    sparkle: _cachedPrelude.sparkle,
    parsed: heldParse(_cachedPrelude.parsed),
  };
}

export function declaredGlobalNames(root: ProgramRoot): Set<string> {
  const names = new Set<string>();
  const declares = SET_DECLARE | SET_GLOBAL;
  for (const chunk of root.initialization) {
    const end = HEADER_WORDS + chunk[H_CODE_WORDS]!;
    for (let at = HEADER_WORDS; at < end; at += 2) {
      const word0 = chunk[at]!;
      if (
        opOf(word0) === Op.SetVar &&
        (flagsOf(word0) & declares) === declares
      ) {
        const name = root.table.strings[chunk[at + 1]!]!;
        if (!name.startsWith("$")) {
          names.add(name);
        }
      }
    }
  }
  return names;
}

let _preludeGlobalNames: Set<string> | undefined;
export function getPreludeGlobalNames(): Set<string> {
  if (_preludeGlobalNames) {
    return _preludeGlobalNames;
  }
  const root = getCompiledPrelude().root;
  if (!root) {
    throw new Error("The builtins prelude built no statement chunks");
  }
  _preludeGlobalNames = declaredGlobalNames(root);
  return _preludeGlobalNames;
}

let _preludeTypeNames: Set<string> | undefined;
export function getPreludeTypeNames(): Set<string> {
  _preludeTypeNames ??= new Set(
    Object.keys(getCompiledPrelude().context).filter((type) => type !== LAYOUT_STRUCT_TYPE),
  );
  return _preludeTypeNames;
}

let _preludeTypes: BuiltinTypes | undefined;
export function getPreludeTypes(): BuiltinTypes {
  if (!_preludeTypes) {
    const tree = getCompiledPrelude().parsed?.tree ?? createSparkdownParser(BUILTINS_PRELUDE_URI).parse(BUILTINS_PRELUDE);
    const cache = new LuauDocumentCache();
    _preludeTypes = {
      annotations: annotationsIn(tree, BUILTINS_PRELUDE, cache),
      declares: sparkdownUnits(tree, BUILTINS_PRELUDE, cache).prelude,
    };
  }
  return _preludeTypes;
}

export function lintBuiltinNames(): Set<string> {
  return new Set([...getPreludeGlobalNames(), ...getPreludeTypeNames()]);
}

export const PRELUDE_PROVIDER: PreludeProvider = {
  uri: BUILTINS_PRELUDE_URI,
  text: BUILTINS_PRELUDE,
  compiled: getCompiledPrelude,
  globalNames: getPreludeGlobalNames,
  typeNames: getPreludeTypeNames,
};
