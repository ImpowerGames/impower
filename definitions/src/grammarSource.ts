import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { type GrammarSection } from "./grammarFields.ts";
import { buildGrammarTopics, type GrammarTopic } from "./grammarFormat.ts";
import { type GrammarNames, type TmGrammar } from "./grammarVariables.ts";
import { expandGrammarVariants } from "./grammarVariants.ts";

const STORY_FILE = "sparkdown.language-grammar.yaml";

const LUAU_FILE = "sparkdown-luau.language-grammar.yaml";

const TOPIC_FOLDER = "grammar";

const SECTIONS: GrammarSection[] = ["variables", "repository"];

export const GRAMMAR_FILES = [STORY_FILE, LUAU_FILE, `${TOPIC_FOLDER}/*.yaml`];

export interface GrammarSource extends GrammarNames {
  grammar: TmGrammar & Record<string, any>;
}

export const grammarFilesIn = (yamlDir: string): string[] => {
  const folder = path.join(yamlDir, TOPIC_FOLDER);
  const topics = fs.existsSync(folder) ? fs.readdirSync(folder).filter((name) => name.endsWith(".yaml")).sort() : [];
  return [STORY_FILE, LUAU_FILE, ...topics.map((name) => `${TOPIC_FOLDER}/${name}`)];
};

const readerIn = (yamlDir: string) => (file: string) => YAML.parse(fs.readFileSync(path.join(yamlDir, file), "utf8"));

export const readGrammarTopics = (yamlDir: string): GrammarTopic[] => {
  const read = readerIn(yamlDir);
  return grammarFilesIn(yamlDir)
    .slice(2)
    .map((file) => ({ file, source: read(file) }));
};

export const mergeGrammarFiles = (yamlDir: string): GrammarSource => {
  const read = readerIn(yamlDir);
  const story = read(STORY_FILE);
  const luau = read(LUAU_FILE) ?? {};
  const foreign = Object.keys(luau).filter((key) => !(SECTIONS as string[]).includes(key));
  if (foreign.length > 0) {
    throw new Error(
      `Grammar build: ${LUAU_FILE} may hold only ${SECTIONS.join(" and ")}; move ${foreign.join(", ")} to ${STORY_FILE}`,
    );
  }
  const grammar = { ...story };
  for (const section of SECTIONS) {
    const twice = Object.keys(luau[section] ?? {}).filter((name) => Object.hasOwn(story[section] ?? {}, name));
    if (twice.length > 0) {
      throw new Error(`Grammar build: ${section} defined in both ${STORY_FILE} and ${LUAU_FILE}: ${twice.join(", ")}`);
    }
    grammar[section] = { ...story[section], ...luau[section] };
  }
  const luauLists = Object.keys(luau.variables ?? {}).filter((name) => Array.isArray(luau.variables[name]));
  const topics = buildGrammarTopics(readGrammarTopics(yamlDir), {
    variables: grammar.variables,
    repository: grammar.repository,
    luauLists: new Set(luauLists),
    fileOf: (section, name) => (Object.hasOwn(luau[section] ?? {}, name) ? LUAU_FILE : STORY_FILE),
  });
  for (const section of SECTIONS) grammar[section] = { ...grammar[section], ...topics[section] };
  return { grammar, luauLists: new Set([...luauLists, ...topics.luauLists]), calledGroups: topics.calledGroups };
};

export const readGrammarSource = (yamlDir: string): GrammarSource => {
  const source = mergeGrammarFiles(yamlDir);
  expandGrammarVariants(source.grammar.repository);
  return source;
};
