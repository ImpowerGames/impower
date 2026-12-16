# Guide

A tagged fence:

```sparkdown
define mia as character with
  name = "Mia"
end

style bubble {
  corner = 8px; padding = 4px 8px
}
```

An `sd` fence inside a list keeps its indentation:

- Item

  ~~~sd
  define bunny as companion with
    name = "Bunny"
  end
  ~~~

An untagged fence:

```
stream phone {
  advance = auto
}
```

A fence in another language is left alone:

```css
style bubble {
  corner = 8px;
}
```

Prose that mentions `style bubble { … }` is left alone.
