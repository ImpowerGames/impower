const NAMES_DIVISION = /^((?:Binary )?[Oo]perator '?|Unknown type used in )\/\/(?='? )/;

export const withWrittenDivision = (message: string): string => message.replace(NAMES_DIVISION, (_, before: string) => `${before}\\`);
