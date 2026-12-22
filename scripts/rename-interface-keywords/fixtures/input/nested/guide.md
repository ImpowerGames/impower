# Interface

A `layout hud { … }` in prose is left alone.

```sparkdown
screen menu {
  slot
}

layout home in menu {
  text "Hi"
}
```

- In a list:

  ```
  layout hud {
    text "Hi"
  }
  ```

```
layout engine
```

```ts
const source = "layout hud {";
```
