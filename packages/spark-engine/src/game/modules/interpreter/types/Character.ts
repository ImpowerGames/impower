import type { StoryTextData } from "@impower/sparkdown/src/display/storyParts";
import { type Reference } from "../../../core/types/Reference";
import type { Picture } from "../../ui/types/Picture";

export interface Character extends Reference<"character"> {
  name: string | StoryTextData;
  avatar?: string | Picture;
  aliases?: string[];
}
