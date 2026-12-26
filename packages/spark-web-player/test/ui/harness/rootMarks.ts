const STAYS = ":where(:not([data-leaving], [data-leaving] *))";

export const underMarks = (marks: string, selector = "&"): string =>
  [
    `:where(${marks}:not([data-leaving])) ${selector}${STAYS}`,
    `${selector}:where([data-leaving]${marks}, [data-leaving]${marks} *)`,
  ].join(", ");

export const whileStaying = (selector: string): string => selector.split(`${STAYS}, `)[0]!.replace(":not([data-leaving])", "");
