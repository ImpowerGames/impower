import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { buildGrammarTopics, isRootFile, ROOT_FILE, type GrammarFormatResult, type GrammarTopic } from "./grammarFormat.ts";

const GRAMMAR_FOLDER = "grammar";

export const GRAMMAR_FILES = `${GRAMMAR_FOLDER}/*.yaml`;

export const ROOT_PATH = `${GRAMMAR_FOLDER}/${ROOT_FILE}`;

export interface GrammarSource extends GrammarFormatResult {
  grammar: Record<string, any> & Pick<GrammarFormatResult, "variables" | "repository">;
}

const yamlFilesIn = (folder: string): string[] => fs.readdirSync(folder).filter((name) => name.endsWith(".yaml"));

export const grammarFilesIn = (yamlDir: string): string[] =>
  yamlFilesIn(path.join(yamlDir, GRAMMAR_FOLDER)).sort().map((name) => `${GRAMMAR_FOLDER}/${name}`);

export const readGrammarFiles = (yamlDir: string): GrammarTopic[] =>
  grammarFilesIn(yamlDir).map((file) => ({ file, source: YAML.parse(fs.readFileSync(path.join(yamlDir, file), "utf8")) }));

export const buildGrammarFiles = (files: GrammarTopic[]): GrammarSource => {
  if (!files.some(({ file }) => isRootFile(file))) {
    throw new Error(`Grammar build: \`${ROOT_PATH}\` is missing; it holds the grammar's name and the rules a script starts on`);
  }
  const built = buildGrammarTopics(files);
  return { ...built, grammar: { ...built.root, variables: built.variables, repository: built.repository } };
};

export const readGrammarSource = (yamlDir: string): GrammarSource => {
  const outside = yamlFilesIn(yamlDir).filter((name) => name.includes("language-grammar"));
  if (outside.length > 0) {
    throw new Error(`Grammar build: ${outside.join(", ")} would be left out; move the rules and variables to the files of \`${GRAMMAR_FOLDER}/\``);
  }
  return buildGrammarFiles(readGrammarFiles(yamlDir));
};
