const greeting = "Hello.";

export const PLAIN = `layout main {
  playfield {
    portrait { image }
  }
}
`;

export const INTERPOLATED = `layout textbox {
  dialogue {
    text
  }
}

scene start
  ${greeting}
end
`;

export const SCREEN_ONLY = `layout menu {
  caption {
    text
  }
  slot
}
`;

const wrap = (body: string) => body;

export const NESTED = `${wrap(`layout textbox {
  action {
    text
  }
}
`)}`;

export const UNRELATED = `portrait {
  image
}
`;
