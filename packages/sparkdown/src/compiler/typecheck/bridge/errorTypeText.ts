export const ERROR_TYPE = "*error-type*";

const ERROR_TYPES = /\*error-type(?:<[^]*?>)?\*/g;

export const withoutErrorTypes = (text: string): string => text.replace(ERROR_TYPES, "any");
