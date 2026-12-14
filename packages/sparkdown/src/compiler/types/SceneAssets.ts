import type { ProgramAddress } from "./ProgramAddress";

export interface SceneImageWrite {
  target?: string;
  image?: string[];
  hide?: true;
  animate?: true;
  at?: string;
  to?: string;
  with?: string[];
  using?: string;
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
  calls: string[];
  dynamic?: true;
  dynamicBases?: string[];
}

export interface SceneAssetCapture {
  beats: SceneBeat[];
  edges: Array<{ target: string; call: boolean }>;
  dynamic: boolean;
  dynamicBases: string[];
}

export const createSceneAssetCapture = (): SceneAssetCapture => ({
  beats: [],
  edges: [],
  dynamic: false,
  dynamicBases: [],
});
