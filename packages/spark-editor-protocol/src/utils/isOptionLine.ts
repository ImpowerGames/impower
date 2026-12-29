const OPTION_LINE = /^\s*[*+](?=$|\s|:|#|--)/;

export const isOptionLine = (text: string): boolean => OPTION_LINE.test(text);
