import type { FileData } from "@impower/spark-editor-protocol/src/types";
import { isProjectMetadata } from "../../utils/fileTree";

const FILE_SEPARATOR_PREFIX = "//// ";
const FILE_SEPARATOR_SUFFIX = " ////";

const cmp = (a: string, b: string) => (a > b ? 1 : a < b ? -1 : 0);

const includedAfterMain = (
  files: FileData[],
  main: FileData | undefined,
  getRelativePath: (uri: string) => string,
) =>
  files
    .filter(
      (f) =>
        f !== main &&
        f.text != null &&
        !isProjectMetadata(getRelativePath(f.uri)),
    )
    .sort(
      (a, b) =>
        cmp(a.ext, b.ext) ||
        cmp(a.name, b.name) ||
        cmp(getRelativePath(a.uri), getRelativePath(b.uri)),
    );

export const bundleOrder = (
  files: FileData[],
  mainRelativePath: string,
  getRelativePath: (uri: string) => string,
): FileData[] => {
  const main = files.find((f) => getRelativePath(f.uri) === mainRelativePath);
  return [
    ...(main?.text != null ? [main] : []),
    ...includedAfterMain(files, main, getRelativePath),
  ];
};

export const bundleScripts = (
  files: FileData[],
  mainRelativePath: string,
  getRelativePath: (uri: string) => string,
): string => {
  const main = files.find((f) => getRelativePath(f.uri) === mainRelativePath);
  let content = "";
  if (main?.text != null) {
    content += `${main.text}`;
  }
  includedAfterMain(files, main, getRelativePath)
    .forEach((f) => {
      const relativePath = getRelativePath(f.uri);
      content += `\n\n${FILE_SEPARATOR_PREFIX}${relativePath}${FILE_SEPARATOR_SUFFIX}`;
      content += `\n\n${f.text}`;
    });
  return content.trim();
};
