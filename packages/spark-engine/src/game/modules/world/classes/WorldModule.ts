import { ownEntry } from "../../../core/utils/ownEntry";
import { Module } from "../../../core/classes/Module";
import {
  LoadWorldMessage,
  type LoadWorldMessageMap,
} from "./messages/LoadWorldMessage";

export interface WorldConfig {}

export interface WorldState {}

export type WorldMessageMap = LoadWorldMessageMap;

export class WorldModule extends Module<
  WorldState,
  WorldMessageMap
> {
  loadWorld(name: string): Promise<unknown> {
    const src = ownEntry(this.context.world, name)?.src;
    if (src) {
      return this.emit(LoadWorldMessage.type.request({ src }));
    }
    return Promise.resolve();
  }

  override getStored() {
    return [];
  }
}
