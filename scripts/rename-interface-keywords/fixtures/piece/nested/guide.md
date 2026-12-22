# Interface

A `view hud { … }` in prose is left alone.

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
view engine
```

```ts
const source = "view hud {";
```
