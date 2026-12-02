export const readSavedForm = <T>(read: () => T | undefined): T | null => {
  try {
    return read() ?? null;
  } catch (error) {
    if (error instanceof Error) {
      return null;
    }
    throw error;
  }
};
