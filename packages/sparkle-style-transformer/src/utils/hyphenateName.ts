const LEADING_UNDERSCORES = /^_*/;

export const hyphenateName = (name: string): string => {
  const lead = LEADING_UNDERSCORES.exec(name)![0];
  return lead + name.slice(lead.length).replaceAll("_", "-");
};
