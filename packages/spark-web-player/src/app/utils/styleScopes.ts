import type { ElementContent } from "../../../../spark-engine/src/game/modules/ui/types/ElementContent";

export const STYLE_SCOPE = "spark-web-player #game";

const AUTHORED_STYLE_SCOPE = `${STYLE_SCOPE}#game`;

export const styleScopeOf = (content: ElementContent): string =>
  typeof content === "object" && "styles" in content && content.authored ? AUTHORED_STYLE_SCOPE : STYLE_SCOPE;
