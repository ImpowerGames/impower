# Interface

A `layout hud { … }` in prose is left alone.

```sparkdown
screen menu {
  slot
}

view home in menu {
  text "Hi"
}
```

- In a list:

  ```
  view hud {
    text "Hi"
  }
  ```

```
layout engine
```

```ts
const source = "layout hud {";
```
