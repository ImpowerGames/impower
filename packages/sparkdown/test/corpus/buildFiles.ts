export const BASE_PROGRAM = "program";

export const updateProgram = (step: number): string => `update-${step}`;

export const wholeProgram = (step: number): string => `program-${step}`;

export const binaryFile = (program: string): string => `${program}.bin`;

export const positionsFile = (program: string): string => `${program}.positions.json`;
