const greeting = "Hello.";

export const PLAIN = `replace layout main {
  playfield {
    portrait { image }
  }
}
`;

export const INTERPOLATED = `replace layout textbox {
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

export const NESTED = `${wrap(`replace layout textbox {
  action {
    text
  }
}
`)}`;

export const UNRELATED = `portrait {
  image
}
`;
