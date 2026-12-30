import { type Color, type Range } from "vscode-languageserver-protocol";
import type { PlayedValuesParams } from "../../protocols/preview/SetStartingValuesMessage";

export type PanelType =
  | "main"
  | "scripts"
  | "files"
  | "urls"
  | "game"
  | "screenplay"
  | "project";

export type PaneType = "logic" | "assets" | "share";

export type ProjectStorageStatus =
  | "cached"
  | "loading"
  | "importing"
  | "exporting"
  | "load_error"
  | "import_error"
  | "export_error";

export type ProjectMetadataField = "folders" | "layout" | "name";

export interface GameSize {
  width: number;
  height: number;
  aspectRatio: string | null;
}

export interface GamePosition {
  uri: string;
  line: number;
}

export interface GameState {
  size?: GameSize;
  position?: GamePosition;
  loading?: boolean;
  running?: boolean;
  starting?: boolean;
  ended?: boolean;
  paused?: boolean;
  choosing?: boolean;
  picks?: Record<string, number[]>;
  compiling?: boolean;
  playRefusal?: string;
  startRefusal?: string;
  awaitingPicture?: "play" | "preview";
  beatPlaying?: boolean;
  beatRefusal?: string;
}

export interface ScreenplayState {
  visibleRange?: Range;
}

export interface PreviewState {
  revealed?: boolean;
  modes: {
    page: {};
    game: GameState;
    screenplay: ScreenplayState;
    file: {};
  };
}
export interface EditorState {
  originalFilename?: string;
  filename?: string;
  open?: boolean;
  focused?: boolean;
  visibleRange?: Range | "nearest" | "start" | "end" | "center";
  selectedRange?: Range;
}

export interface PanelState {
  scrollIndex?: number;
  activeEditor?: EditorState;
}

export interface PaneState<T extends string = string> {
  view?: string;
  panel: T;
  panels: Partial<Record<T, PanelState>>;
}

export interface PanesState<T extends string = string> {
  pane: T;
  panes: Record<T, PaneState<PanelType>>;
}

export interface ProjectState {
  id?: string;
  name?: string;
  directory?: string;
}

export type ImportFailureReason =
  | "unreadable_zip"
  | "no_main_script"
  | "several_main_scripts"
  | "no_room"
  | "name_clash"
  | "storage"
  | "unknown";

export type ImportOutcome =
  | {
      status: "failed";
      fileName: string;
      reason: ImportFailureReason;
      folders?: string[];
      rollback?: {
        complete: boolean;
        failed: string[];
        kept: string[];
        trashed?: string[];
      };
    }
  | {
      status: "imported";
      fileName: string;
      leftOut?: { count: number; folders: string[] };
    };

export interface ProjectStorageState {
  status?: ProjectStorageStatus;
  importOutcome?: ImportOutcome;
}

export interface ScreenState {
  horizontalLayout?: boolean;
  editingName?: boolean;
  settingsOpen?: boolean;
  appMenuOpen?: boolean;
  writingTools?: WritingToolsState;
  addPanel?: boolean;
}

export interface ListsState {
  scriptsSort?: string;
  scriptsFolder?: string;
  scriptsTab?: string;
  scriptsQueries?: Record<string, string>;
  scriptsScrolls?: Record<string, number>;
  assetsSort?: string;
  assetsType?: string;
  assetsFolders?: Record<string, string>;
  assetsQueries?: Record<string, string>;
  assetsScrolls?: Record<string, number>;
  assetsLayouts?: Record<string, string>;
}

export type WritingToolsView = "menu" | "guide" | "shortcuts" | "color";

export interface WritingToolsState {
  view: WritingToolsView;
  fromMenu: boolean;
  color?: ChangeColorState;
}

export interface ChangeColorState {
  filename: string;
  range: Range;
  value: string;
  color: Color;
}

export interface ShellState {
  railWidth?: number;
  railCompactWidth?: number;
}

export interface OutlineState {
  collapsed?: Record<string, string[]>;
}

export interface DebugState {
  breakpoints?: Record<string, number[]>;
  routePins?: Record<string, { line: number; offer: number }[]>;
  playedChoices?: Record<string, { line: number; offer: number }[]>;
  pinpoints?: Record<string, number[]>;
  highlights?: Record<string, number[]>;
  startingValues?: Record<string, Record<string, string>>;
  playedValues?: PlayedValuesParams;
  watch?: string[];
}

export interface WorkspaceCache extends PanesState<PaneType> {
  project: ProjectState;
  shell?: ShellState;
  lists?: ListsState;
  outline?: OutlineState;
  screen: ScreenState;
  storage: ProjectStorageState;
  debug: DebugState;
  preview: PreviewState;
}
