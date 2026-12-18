/// <reference path="../../sd-raw.d.ts" />
import { H_CODE_WORDS, HEADER_WORDS } from "../../program/ProgramChunk";
import {
  flagsOf,
  Op,
  opOf,
  SET_DECLARE,
  SET_GLOBAL,
} from "../../program/ProgramInstructions";
import type { ProgramRoot } from "../../program/ProgramRoot";
import BUILTINS_PRELUDE from "../builtins/builtins.sd?raw";
import { CompilerWorkspace } from "../workspace/CompilerWorkspace";
import { IncrementalContextBuilder } from "../context/IncrementalContextBuilder";
import { StoryAssembler } from "../story/StoryAssembler";
import type { SparkProgram } from "../types/SparkProgram";
import { LANGUAGE_NAME } from "../utils/languageName";
import { PassWorkCounter } from "../utils/passWork";
import type { CompiledPrelude, PreludeProvider } from "../utils/preludeTypes";
import type { ParsedText } from "./SparkdownDocumentRegistry";

export const BUILTINS_PRELUDE_URI = "file:///__builtins__.sd";

interface WeakParsedText {
  tree: WeakRef<ParsedText["tree"]>;
  parser: WeakRef<ParsedText["parser"]>;
  text: string;
}

interface CachedPrelude {
  context: Record<string, any>;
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

const EMPTY_SET: ReadonlySet<string> = new Set();

const BOOTSTRAP_PRELUDE: PreludeProvider = {
  uri: BUILTINS_PRELUDE_URI,
  text: BUILTINS_PRELUDE,
  compiled: () => ({
    context: {},
    root: undefined,
    sparkle: {},
    parsed: undefined,
  }),
  globalNames: () => EMPTY_SET,
  typeNames: () => EMPTY_SET,
  lintNames: () => new Set(),
};

let _cachedPrelude: CachedPrelude | null = null;

interface PreludeCompilerLike {
  configure(config: Record<string, unknown>): unknown;
  compile(params: { textDocument: { uri: string } }): { program: SparkProgram };
  readonly documents: {
    parsedText(uri: string): ParsedText | undefined;
  };
}

let _preludeCompilerFactory: (() => PreludeCompilerLike) | undefined;

export function setPreludeCompilerFactory(
  factory: () => PreludeCompilerLike,
): void {
  _preludeCompilerFactory = factory;
}

export function getCompiledPrelude(): CompiledPrelude {
  if (_cachedPrelude) {
    return {
      context: _cachedPrelude.context,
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
  if (_preludeCompilerFactory) {
    const compiler = _preludeCompilerFactory();
    compiler.configure(preludeConfig);
    const { program } = compiler.compile({
      textDocument: { uri: BUILTINS_PRELUDE_URI },
    });
    _cachedPrelude = {
      context: program.context ?? {},
      root: program.chunks,
      sparkle: program.sparkle ?? {},
      parsed: weakParse(compiler.documents.parsedText(BUILTINS_PRELUDE_URI)),
    };
  } else {
    const passWork = new PassWorkCounter();
    const workspace = new CompilerWorkspace(BOOTSTRAP_PRELUDE, passWork);
    const story = new StoryAssembler(
      workspace.createStoryHost(),
      BOOTSTRAP_PRELUDE,
    );
    const context = new IncrementalContextBuilder();
    workspace.configure(preludeConfig, { statementMemo: story.memoHost });
    const program: SparkProgram = {
      uri: BUILTINS_PRELUDE_URI,
      scripts: { [BUILTINS_PRELUDE_URI]: 0 },
      files: {},
      filesEpoch: workspace.filesEpoch,
    };
    const assembly = story.assemble(BUILTINS_PRELUDE_URI, program, {
      commit: true,
      passWork,
      onContextReset: () => context.begin(),
      onContextContribution: (contribution) => context.contribute(contribution),
    });
    const built = context.build(
      workspace.contextSources(assembly.state.structDefinitions, program),
      {
        commit: true,
        work: passWork.pass("buildContext", "keys"),
        implicitWork: passWork.pass("populateImplicitDefs", "marks"),
        implicitTableWork: passWork.pass("implicitTables", "keys"),
      },
    );
    _cachedPrelude = {
      context: built.context ?? {},
      root: program.chunks,
      sparkle: program.sparkle ?? {},
      parsed: weakParse(workspace.documents.parsedText(BUILTINS_PRELUDE_URI)),
    };
  }
  return {
    context: _cachedPrelude.context,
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
  _preludeTypeNames ??= new Set(Object.keys(getCompiledPrelude().context));
  return _preludeTypeNames;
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
  lintNames: lintBuiltinNames,
};
