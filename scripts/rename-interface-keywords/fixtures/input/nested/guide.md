# Interface

A `view hud { … }` in prose is left alone.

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
view engine
```

```ts
const source = "view hud {";
```
