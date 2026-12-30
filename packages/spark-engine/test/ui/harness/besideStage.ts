export const besideStage = (names: Iterable<string>): string[] => [...names].filter((name) => name !== "stage" && name !== "curtain");
