import { type Reference } from "../../../core/types/Reference";

export interface Ease extends Reference<"ease"> {
  method: "cubic-bezier" | "linear" | "steps";
  parameters: (string | number)[];
}
