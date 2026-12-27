export const inFunction = (body: string): string => `function() ${body} end`;

export const messageOf = (call: string): string => `local ok, e = pcall(${call})
print((string.gsub(tostring(e), "^[^:]+:%d+: ", "")))`;

export const playedScript = (script: string): string => `${script}

scene start
  & run()
  done
end
`;

export const luauOfScript = (script: string): string => `${script.replace(/^store /gm, "")}\nrun()\n`;
