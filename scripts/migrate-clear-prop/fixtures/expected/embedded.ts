const greeting = "Hello.";

export const PLAIN = `view main {
  stage {
    portrait #clear { image }
  }
}
`;

export const INTERPOLATED = `view textbox {
  dialogue #clear {
    text
  }
}

scene start
  ${greeting}
end
`;

export const SCREEN_ONLY = `screen menu {
  caption #clear {
    text
  }
  slot
}
`;

const wrap = (body: string) => body;

export const NESTED = `${wrap(`view textbox {
  action #clear {
    text
  }
}
`)}`;

export const UNRELATED = `portrait {
  image
}
`;
