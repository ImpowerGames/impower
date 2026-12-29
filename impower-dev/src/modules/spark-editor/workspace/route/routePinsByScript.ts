import type { RoutePin } from "@impower/spark-editor-protocol/src/protocols/preview/SetRoutePinsMessage";
import type { RoutePinsByScript } from "@impower/spark-editor-protocol/src/utils/changedRoutePins";

export const routePinsOf = (
  byScript: RoutePinsByScript | undefined,
): RoutePin[] =>
  Object.entries(byScript ?? {}).flatMap(([uri, pins]) =>
    pins.map(({ line, offer }) => ({ uri, line, offer })),
  );

export const withScriptPins = (
  byScript: RoutePinsByScript | undefined,
  uri: string,
  pins: RoutePinsByScript[string],
): RoutePinsByScript => {
  const changed = { ...byScript };
  if (pins.length > 0) {
    changed[uri] = pins;
  } else {
    delete changed[uri];
  }
  return changed;
};
