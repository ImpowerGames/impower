import type { Define, ValueMap } from "../../vm";
import type { Presence } from "../../../../sparkle-style-transformer/src/utils/sparkleSelector";
import type { AttributeVocabulary } from "../../attributes/types";
import type { ProgramAddress } from "./programAddress";
import type { DefinitionLayersByName } from "./definitionTypes";
import type { Range, SparkDiagnostic } from "./diagnosticTypes";
import type { MorphProgramChannel } from "../../morph/types";
import type { ProgramRoot } from "../../program/ProgramRoot";
import type { ComponentNode, LayoutNode } from "./sparkleTypes";

export interface StyleImageConditions {
  showing?: string[];
  variant?: string[];
  speaker?: string[];
  presence?: Presence[];
  always?: true;
}

export interface File {
  uri: string;
  type: string;
  name: string;
  ext: string;
  src?: string;
  text?: string;
  data?: string;
  width?: number;
  height?: number;
  unsized?: "exif";
  attribute_vocabulary?: AttributeVocabulary;
  version?: number | null;
  languageId?: string | null;
}

export type MethodType =
  | "log"
  | "spawn"
  | "destroy"
  | "move"
  | "moveX"
  | "moveY"
  | "moveZ"
  | "rotate"
  | "rotateX"
  | "rotateY"
  | "rotateZ"
  | "scale"
  | "scaleX"
  | "scaleY"
  | "save"
  | "load"
  | "preload"
  | "unload"
  | "string"
  | "boolean"
  | "number";

export interface ProgramChangeSummary {
  id: number;
  since?: number;
  changedFrom: { [uri: string]: number };
  confined: boolean;
  chunks?: ChunkChanges;
}

export interface RewrittenChunk {
  from: number;
  to: number;
  sharedWords: number;
}

export interface ChunkChanges {
  dropped: number[];
  emitted: number[];
  rewritten: RewrittenChunk[];
  moved: number[];
  initializers: boolean;
}

export interface SceneImageWrite {
  target?: string;
  image?: string[];
  hide?: true;
  animate?: true;
  at?: string;
  to?: string;
  with?: string[];
  using?: string;
  morph?: string;
}

export interface SceneBeat {
  address: ProgramAddress;
  text?: true;
  image?: string[];
  writes?: SceneImageWrite[];
  scope?: [number, number][];
  audio?: string[];
  layouts?: string[];
  loads?: string[];
}

export interface SceneAssets {
  kind: "scene" | "function";
  beats: SceneBeat[];
  image: string[];
  audio: string[];
  layouts: string[];
  loads: string[];
  successors: string[];
  arms?: Record<string, [number, number][][]>;
  calls: string[];
  dynamic?: true;
  dynamicBases?: string[];
}

export interface SceneAssetCapture {
  beats: SceneBeat[];
  edges: Array<{ target: string; call: boolean; scope?: [number, number][] }>;
  dynamic: boolean;
  dynamicBases: string[];
}

export const createSceneAssetCapture = (): SceneAssetCapture => ({
  beats: [],
  edges: [],
  dynamic: false,
  dynamicBases: [],
});

export interface SparkDeclaration {
  modifier: string;
  type: string;
  name: string;
  property?: string;
}

export type SparkFrontMatterKeyword =
  | "title"
  | "credit"
  | "author"
  | "authors"
  | "source"
  | "watermark"
  | "font"
  | "language"
  | "notes"
  | "copyright"
  | "revision"
  | "date"
  | "draft_date"
  | "draft date"
  | "contact"
  | "contact_info"
  | "contact info"
  | "header"
  | "footer"
  | "typecheck";

export interface SparkLocation {
  uri: string;
  range: Range;
  text?: string;
}

export type ScriptLocation = [
  scriptIndex: number,
  startLine: number,
  startColumn: number,
  endLine: number,
  endColumn: number,
];

export interface DefineSite {
  uri: string;
  line: number;
}

export interface DefineBinding {
  kind: string;
  name: string;
  parent?: string;
  site?: DefineSite;
}

export interface SynthAmendment {
  readonly name: string;
  readonly replaces: boolean;
  readonly site: DefineSite;
}

export interface RanAmendment extends DefineSite {
  readonly fields: ValueMap;
}

export interface RuntimeValues {
  readonly defines: readonly Define[];
  readonly amendments: readonly RanAmendment[];
}

export type StyleTable = { [name: string]: any };

export interface StyleOrigins {
  builtin: StyleTable;
  authored: StyleTable;
  places?: StyleTable;
  kinds?: StyleTable;
  hiddenParents?: StyleTable;
}

export interface SparkProgram {
  uri: string;
  scripts: Record<string, number>;
  files: Record<string, Omit<File, "src" | "text" | "data">>;
  chunks?: ProgramRoot;
  workspace?: string;
  startFrom?: { file: string; line: number };
  changes?: ProgramChangeSummary;
  context?: {
    [type: string]: { [name: string]: any };
  };
  contextRevision?: string;
  runtimeLines?: { [type: string]: { [name: string]: { [property: string]: string } } };
  definitionLayers?: DefinitionLayersByName;
  defineBindings?: ReadonlyMap<string, DefineBinding>;
  authoredDefaultSynth?: DefineSite;
  synthAmendments?: readonly SynthAmendment[];
  layouts?: { [name: string]: any };
  components?: { [name: string]: any };
  styles?: StyleTable;
  styleOrigins?: StyleOrigins;
  sparkle?: {
    layouts?: { [name: string]: LayoutNode };
    components?: { [name: string]: ComponentNode };
  };
  assets?: { [type: string]: { [name: string]: any } };
  morphs?: MorphProgramChannel;
  imageSizeRequests?: string[];
  diagnostics?: {
    [uri: string]: SparkDiagnostic[];
  };
  colorAnnotations?: {
    [uri: string]: Range[];
  };
  functionLocations?: {
    [name: string]: ScriptLocation;
  };
  sceneLocations?: {
    [name: string]: ScriptLocation;
  };
  branchLocations?: {
    [name: string]: ScriptLocation;
  };
  knotLocations?: {
    [name: string]: ScriptLocation;
  };
  flowEnds?: {
    [uri: string]: [headerLine: number, endLine: number][];
  };
  sceneSpans?: {
    [uri: string]: [headerLine: number, lastLine: number][];
  };
  uiSpans?: {
    [uri: string]: readonly [firstLine: number, lastLine: number][];
  };
  labelLocations?: {
    [name: string]: ScriptLocation;
  };
  storeTypes?: {
    [name: string]: string;
  };
  typeNames?: readonly string[];
  sceneAssets?: { [flowName: string]: SceneAssets };
  imageThings?: { [imageName: string]: string };
  styleImages?: { [elementName: string]: StyleImageConditions };
  version?: number;
  filesEpoch?: number;
  summary?: true;
  runnable?: boolean;
  playRefusal?: string;
  frontMatter?: { [keyword: string]: string[] };
}

export interface SparkRange {
  file?: string;
  line: number;
  from: number;
  to: number;
}

export interface SparkSelector {
  displayType?: string;
  displayName?: string;
  types?: string[];
  name?: string;
  property?: string;
  value?: string;
  fuzzy?: boolean;
}

export interface SparkTranspilationOffset {
  after: number;
  shift: number;
}

interface Position {
  line: number;
  character: number;
}

export interface StructureItem {
  type: "chunk" | "section" | "scene";
  info?: string;
  level: number;
  text: string;
  tooltip?: string;
  id: string;
  state?: "error" | "warning" | "info";
  range: {
    start: Position;
    end: Position;
  };
  selectionRange: {
    start: Position;
    end: Position;
  };
  children: string[];
}
