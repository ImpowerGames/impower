export { storyTextRun } from "./expression/lowerStoryText";
export {
  configDefineCursor,
  configDefineFields,
  configDefineKeyAt,
  readConfigDefine,
  type ConfigDefineCursor,
  type ConfigDefineFieldAt,
  type ConfigDefineValueAt,
  type ConfigField,
} from "./lowerers/configDefineReading";
export {
  constantNumber,
  GLOBAL_NUMBERS,
} from "./lowerers/lowerConfigDefine";
export { displayCaptionText } from "./lowerers/lowerDisplay";
export { INCLUDE_LINE_MESSAGE } from "./lowerers/lowerInclude";
export {
  collectStoryParts,
  spanTags,
  writePartRange,
  type PartCode,
} from "./utils/displaySpans";
export { isStatementNodeName } from "./utils/lineContinuation";
export {
  sparkleElementParts,
  sparklePartNodes,
} from "./utils/sparkleBlockEntries";
export {
  readStructBodyEntries,
  type StructEntry,
} from "./utils/structBodyEntries";
export { STREAM_STACKS } from "./utils/validateStreamBody";
