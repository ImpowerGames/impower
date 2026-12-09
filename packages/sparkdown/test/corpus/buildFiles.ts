export const BASE_PROGRAM = "program";

export const updateProgram = (step: number): string => `update-${step}`;

export const binaryFile = (program: string): string => `${program}.bin`;

export const positionsFile = (program: string): string => `${program}.positions.json`;

export const factsFile = (program: string): string => `${program}.json`;
