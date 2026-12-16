# Guide

A tagged fence:

```sparkdown
define character.mia {
  name = "Mia"
}

define style.bubble {
  corner = "8px", padding = "4px 8px"
}
```

An `sd` fence inside a list keeps its indentation:

- Item

  ~~~sd
  define character.bunny as companion {
    name = "Bunny"
  }
  ~~~

An untagged fence:

```
define stream.phone {
  advance = "auto"
}
```

A fence in another language is left alone:

```css
style bubble {
  corner = 8px;
}
```

Prose that mentions `style bubble { … }` is left alone.
