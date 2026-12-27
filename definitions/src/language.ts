import * as chokidar from "chokidar";
import fs from "fs";
import path from "path";
import YAML from "yaml";
import { GRAMMAR_FILES, readGrammarSource, type GrammarSource } from "./grammarSource.ts";
import { applyDefaultMatch, resolveVariables, updateGrammarVariables, type GrammarNames, type TmGrammar } from "./grammarVariables.ts";

const outPaths = process.argv.slice(2).filter((path) => !path.startsWith("--"));
const WATCH = process.argv.includes("--watch");

const LOG_PREFIX =
  (WATCH ? "[watch] " : "") + `${path.basename(process.cwd())}: `;

console.log(LOG_PREFIX + "Propagating definitions...");

const WATCH_PATH = `./yaml`;

const CONFIG_NAMES = [
  "sparkdown.language-config",
  "sparkdown-luau.language-config",
];
const IN_CONFIG_VARIABLES_PATH = "./yaml/sparkdown.language-config-variables.yaml";
const CONFIG_BUILDS =CONFIG_NAMES.flatMap((name) =>
  outPaths.map((outPath) => ({
    inPath: `./yaml/${name}.yaml`,
    outPath: `${outPath}/${name}.json`,
  })),
);

const GRAMMAR_NAME = "sparkdown.language-grammar";
const IN_YAML_DIR = "./yaml";
const IN_GRAMMAR_PATHS = GRAMMAR_FILES.map((file) => `${IN_YAML_DIR}/${file}`);
const OUT_GRAMMAR_PATHS = outPaths.map(
  (outPath) => `${outPath}/${GRAMMAR_NAME}.json`,
);

const SNIPPETS_NAMES = [
  "sparkdown.language-snippets",
  "sparkdown-luau.language-snippets",
];
const SNIPPETS_BUILDS = SNIPPETS_NAMES.flatMap((name) =>
  outPaths.map((outPath) => ({
    inPath: `./yaml/${name}.yaml`,
    outPath: `${outPath}/${name}.json`,
  })),
);

const STDLIB_NAME = "sparkdown.stdlib";
const STDLIB_BUILDS = outPaths.map((outPath) => ({
  inPath: `./yaml/${STDLIB_NAME}.yaml`,
  outPath: `${outPath}/${STDLIB_NAME}.json`,
}));

const CONFIG_TOKEN_REGEX = /{{([A-Za-z_][A-Za-z0-9_]*)}}/g;

const replaceConfigVariables = (
  value: unknown,
  resolved: Record<string, string>,
  configPath: string,
): unknown => {
  if (typeof value === "string") {
    return value.replace(CONFIG_TOKEN_REGEX, (_whole, name: string) => {
      const pattern = resolved[name];
      if (pattern === undefined) {
        throw new Error(
          `Config build: ${configPath} references undefined variable {{${name}}}`,
        );
      }
      return pattern;
    });
  }
  if (Array.isArray(value)) {
    return value.map((item) => replaceConfigVariables(item, resolved, configPath));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        replaceConfigVariables(item, resolved, configPath),
      ]),
    );
  }
  return value;
};

const generatedWarning = (
  inYamlPaths: string | string[],
  outJsonPath: string,
) => {
  const yamlRels = [inYamlPaths].flat().map((inYamlPath) =>
    path.relative(path.dirname(outJsonPath), inYamlPath).replace(/\\/g, "/"),
  );
  return [
    `Generated from ${yamlRels.join(" and ")} by @impower/definitions.`,
    `Do NOT edit this JSON file directly — your changes will be lost on the next build.`,
    `Edit the YAML source instead, then run \`npm run language\` from definitions/.`,
  ];
};

const writeJson = async (
  parsed: TmGrammar,
  inYamlPaths: string | string[],
  outJsonPath: string,
  names?: GrammarNames,
) => {
  applyDefaultMatch(parsed);
  const resolved = updateGrammarVariables(parsed, names);
  const stamped = {
    _generated_: generatedWarning(inYamlPaths, outJsonPath),
    ...resolved,
  };
  const json = JSON.stringify(stamped, null, 2);
  await fs.promises.writeFile(outJsonPath, json);
};

const buildJson = async (inYamlPath: string, outJsonPath: string) => {
  const text = await fs.promises.readFile(inYamlPath, "utf8");
  await writeJson(YAML.parse(text), inYamlPath, outJsonPath);
};

const STDLIB_FUNCTION_KEYS = new Set([
  "arity",
  "minArgs",
  "pure",
  "validatesArgs",
  "deprecated",
  "params",
]);
const STDLIB_PURE_TYPES = new Set(["number", "string"]);

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

const isNameList = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.every((name) => typeof name === "string" && name.length > 0) &&
  new Set(value).size === value.length;

const validateStdLib = (stdlib: any, inYamlPath: string): void => {
  const fail = (message: string): never => {
    throw new Error(`${inYamlPath}: ${message}`);
  };
  const functions = stdlib?.functions;
  if (functions == null || typeof functions !== "object") {
    fail("`functions` must be a map of function names to signatures");
  }
  for (const [name, signature] of Object.entries<any>(functions)) {
    for (const key of Object.keys(signature ?? {})) {
      if (!STDLIB_FUNCTION_KEYS.has(key)) {
        fail(`\`${name}\` has an unknown key \`${key}\``);
      }
    }
    const { arity, minArgs, pure, validatesArgs, deprecated, params } =
      signature;
    if (arity !== "variadic" && !isCount(arity)) {
      fail(`\`${name}.arity\` must be a count or \`variadic\``);
    }
    if (minArgs !== undefined && (arity !== "variadic" || !isCount(minArgs))) {
      fail(`\`${name}.minArgs\` must be a count on a variadic function`);
    }
    if (
      pure !== undefined &&
      pure !== true &&
      !(
        Array.isArray(pure) &&
        pure.length > 0 &&
        pure.every((type) => STDLIB_PURE_TYPES.has(type))
      )
    ) {
      fail(`\`${name}.pure\` must be \`true\` or a list of number and string`);
    }
    if (validatesArgs !== undefined && validatesArgs !== true) {
      fail(`\`${name}.validatesArgs\` must be \`true\` when present`);
    }
    if (deprecated !== undefined && typeof deprecated !== "string") {
      fail(`\`${name}.deprecated\` must be a message`);
    }
    const required = arity === "variadic" ? (minArgs ?? 0) : arity;
    if (
      params !== undefined &&
      !(
        Array.isArray(params) &&
        params.length === required &&
        params.every((type) => typeof type === "string" && type.length > 0)
      )
    ) {
      fail(
        `\`${name}.params\` must name the expected type of each of its ${required} required arguments`,
      );
    }
  }
  if (!isNameList(stdlib.constants)) {
    fail("`constants` must be a list of distinct names");
  }
  if (!isNameList(stdlib.methods)) {
    fail("`methods` must be a list of distinct names");
  }
  for (const [receiver, aliases] of Object.entries<any>(
    stdlib.inkAliases ?? {},
  )) {
    for (const [method, alias] of Object.entries<any>(aliases ?? {})) {
      if (
        typeof alias?.target !== "string" ||
        (alias.argCount !== undefined && !isCount(alias.argCount))
      ) {
        fail(
          `\`inkAliases.${receiver}.${method}\` must name a \`target\` and may name an \`argCount\``,
        );
      }
    }
  }
};

const buildStdLibJson = async (inYamlPath: string, outJsonPath: string) => {
  const stdlib = YAML.parse(await fs.promises.readFile(inYamlPath, "utf8"));
  validateStdLib(stdlib, inYamlPath);
  const stamped = {
    _generated_: generatedWarning(inYamlPath, outJsonPath),
    ...stdlib,
  };
  await fs.promises.writeFile(outJsonPath, JSON.stringify(stamped, null, 2));
};

const buildConfigJson = async (inYamlPath: string, outJsonPath: string) => {
  const config = YAML.parse(await fs.promises.readFile(inYamlPath, "utf8"));
  const variables = YAML.parse(
    await fs.promises.readFile(IN_CONFIG_VARIABLES_PATH, "utf8"),
  );
  const resolved = resolveVariables(variables, undefined);
  await writeJson(
    replaceConfigVariables(config, resolved, inYamlPath) as TmGrammar,
    [inYamlPath, IN_CONFIG_VARIABLES_PATH],
    outJsonPath,
  );
};

const buildGrammarJson = async ({ grammar, ...names }: GrammarSource, outJsonPath: string) => {
  await writeJson(structuredClone(grammar), IN_GRAMMAR_PATHS, outJsonPath, names);
};

const LUAU_FILE_GRAMMAR_NAME = "sparkdown-luau.language-grammar";

const buildLuauFileGrammarJson = async ({ grammar: parsed }: GrammarSource, outGrammarPath: string) => {
  const root = parsed["luauFile"];
  if (!root?.rule || !parsed.repository?.[root.rule]) {
    throw new Error(
      `Grammar build: the grammar's \`luauFile.rule\` must name a rule of its repository (got ${JSON.stringify(root?.rule)})`,
    );
  }
  const outJsonPath = path.join(
    path.dirname(outGrammarPath),
    `${LUAU_FILE_GRAMMAR_NAME}.json`,
  );
  const grammar = {
    _generated_: generatedWarning(IN_GRAMMAR_PATHS[0]!, outJsonPath),
    name: root.name,
    scopeName: root.scopeName,
    fileTypes: root.fileTypes,
    patterns: [{ include: `${parsed.scopeName}#${root.rule}` }],
  };
  await fs.promises.writeFile(outJsonPath, JSON.stringify(grammar, null, 2));
};

const LAYOUT_VERBS_MODULE_NAME = "sparkdown.layout-verbs";

const buildLayoutVerbsModule = async ({ grammar: parsed }: GrammarSource, outGrammarPath: string) => {
  const verbs: unknown = parsed.variables?.["LAYOUT_CONTROL_KEYWORDS"];
  if (
    !Array.isArray(verbs) ||
    verbs.length === 0 ||
    !verbs.every((verb) => typeof verb === "string" && /^[a-z]+$/.test(verb))
  ) {
    throw new Error(
      `Grammar build: the grammar's \`variables.LAYOUT_CONTROL_KEYWORDS\` must be a non-empty list of lowercase words (got ${JSON.stringify(verbs)})`,
    );
  }
  const outModulePath = path.join(
    path.dirname(outGrammarPath),
    `${LAYOUT_VERBS_MODULE_NAME}.ts`,
  );
  const source = [
    `export const LAYOUT_VERBS = [${verbs.map((verb) => JSON.stringify(verb)).join(", ")}] as const;`,
    ``,
    `export type LayoutVerb = (typeof LAYOUT_VERBS)[number];`,
    ``,
    `export const LayoutVerb = {`,
    ...verbs.map((verb) => `  ${verb}: ${JSON.stringify(verb)},`),
    `} as const satisfies { [V in LayoutVerb]: V };`,
    ``,
    `export const isLayoutVerb = (value: string): value is LayoutVerb =>`,
    `  (LAYOUT_VERBS as readonly string[]).includes(value);`,
    ``,
  ].join("\n");
  await fs.promises.writeFile(outModulePath, source);
};

const CLAUSE_WORDS_MODULE_NAME = "sparkdown.clause-words";

const buildClauseWordsModule = async ({ grammar: parsed }: GrammarSource, outGrammarPath: string) => {
  const words: unknown = parsed.variables?.["ASSET_VALUE_CLAUSE_KEYWORDS"];
  if (
    !Array.isArray(words) ||
    words.length === 0 ||
    !words.every((word) => typeof word === "string" && /^[a-z]+$/.test(word))
  ) {
    throw new Error(
      `Grammar build: the grammar's \`variables.ASSET_VALUE_CLAUSE_KEYWORDS\` must be a non-empty list of lowercase words (got ${JSON.stringify(words)})`,
    );
  }
  const outModulePath = path.join(
    path.dirname(outGrammarPath),
    `${CLAUSE_WORDS_MODULE_NAME}.ts`,
  );
  const source = [
    `export const ASSET_VALUE_CLAUSE_WORDS = [${words.map((word) => JSON.stringify(word)).join(", ")}] as const;`,
    ``,
  ].join("\n");
  await fs.promises.writeFile(outModulePath, source);
};

const TEXT_COMMAND_MODULE_NAME = "sparkdown.text-command";

const buildTextCommandModule = async (outGrammarPath: string) => {
  const grammar = JSON.parse(await fs.promises.readFile(outGrammarPath, "utf8"));
  const command: unknown = grammar.repository?.TextCommand?.match;
  const content: unknown = grammar.repository?.TextCommandContent?.match;
  if (typeof command !== "string" || typeof content !== "string") {
    throw new Error(
      "Grammar build: the grammar's `TextCommand` and `TextCommandContent` rules must each have a `match`",
    );
  }
  const outModulePath = path.join(
    path.dirname(outGrammarPath),
    `${TEXT_COMMAND_MODULE_NAME}.ts`,
  );
  const source = [
    `export const TEXT_COMMAND = ${JSON.stringify(command)};`,
    ``,
    `export const TEXT_COMMAND_CONTENT = ${JSON.stringify(content)};`,
    ``,
  ].join("\n");
  await fs.promises.writeFile(outModulePath, source);
};

const build = async () => {
  console.log(LOG_PREFIX + `build started`);
  await Promise.all(
    CONFIG_BUILDS.map(({ inPath, outPath }) => buildConfigJson(inPath, outPath)),
  );
  const source = readGrammarSource(IN_YAML_DIR);
  await Promise.all(
    OUT_GRAMMAR_PATHS.map((outPath) => buildGrammarJson(source, outPath)),
  );
  await Promise.all(
    OUT_GRAMMAR_PATHS.map((outPath) => buildLuauFileGrammarJson(source, outPath)),
  );
  await Promise.all(
    OUT_GRAMMAR_PATHS.map((outPath) => buildLayoutVerbsModule(source, outPath)),
  );
  await Promise.all(
    OUT_GRAMMAR_PATHS.map((outPath) => buildClauseWordsModule(source, outPath)),
  );
  await Promise.all(
    OUT_GRAMMAR_PATHS.map((outPath) => buildTextCommandModule(outPath)),
  );
  await Promise.all(
    SNIPPETS_BUILDS.map(({ inPath, outPath }) => buildJson(inPath, outPath)),
  );
  await Promise.all(
    STDLIB_BUILDS.map(({ inPath, outPath }) => buildStdLibJson(inPath, outPath)),
  );
  console.log(LOG_PREFIX + `build finished`);
};

build().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

if (WATCH) {
  chokidar
    .watch(WATCH_PATH, {
      ignoreInitial: true,
      persistent: true,
      depth: 99,
    })
    .on("all", async (event, filePath) => {
      console.log(
        LOG_PREFIX + `detected ${event} in ${filePath}, rebuilding...`,
      );
      await build().catch((err) => {
        console.error(err);
      });
    });
}
