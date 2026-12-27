import { type Create } from "../../../core/types/Create";
import { type RecursivePartial } from "../../../core/types/RecursivePartial";
import { type Typewriter } from "../types/Typewriter";

export const optional_typewriter: Create<RecursivePartial<Typewriter> & { $type: "typewriter"; $name: "$optional" }> = () => ({
  $type: "typewriter",
  $name: "$optional",
  start_after: "resize",
});
