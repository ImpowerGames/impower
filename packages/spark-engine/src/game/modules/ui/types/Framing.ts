import { type Reference } from "../../../core/types/Reference";

export interface Framing extends Reference<"framing"> {
  x?: string;
  y?: string;
  zoom?: number;
}
