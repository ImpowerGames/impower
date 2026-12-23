const greeting = "Hello.";

export const PLAIN = `view main {
  stage {
    portrait { image }
  }
}
`;

export const INTERPOLATED = `view textbox {
  dialogue {
    text
  }
}

scene start
  ${greeting}
end
`;

export const SCREEN_ONLY = `screen menu {
  caption {
    text
  }
  slot
}
`;

const wrap = (body: string) => body;

export const NESTED = `${wrap(`view textbox {
  action {
    text
  }
}
`)}`;

export const UNRELATED = `portrait {
  image
}
`;
