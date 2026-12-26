import { type Reference } from "../../../core/types/Reference";

export interface Font extends Reference<"font"> {
  src: string;
  font_family: string;
  font_weight: string | number;
  font_style: string;
  font_display: "auto" | "block" | "fallback" | "optional" | "swap";
  font_stretch: string;
  unicode_range: string;
}
