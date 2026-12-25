# 12. Type Checking

The editor checks the Luau in your scripts with Luau's own type checker and shows what it finds as warnings: a number passed where a function expects a string, a name that is never declared, a value that can never be what its annotation says. A warning never stops your story from running.

## Modes

There are three modes, as in Luau:

- `nonstrict`, the default, warns only about what is certainly wrong, such as a name nothing declares.
- `strict` also works out the types of the code you did not annotate, and warns about every mismatch.
- `nocheck` checks nothing.

## Choosing a mode

For the whole project, set it with a `define`:

```sparkdown
override config.typecheck {
  mode = "strict"
}
```

For one script, write it in the script's front matter, between the `---` lines at its top:

```sparkdown
---
title: The Heist
typecheck: strict
---
```

A script's front matter applies to that script, in place of the project's `define`. A mode the editor does not know is warned about where you wrote it, and ignored. A line that is not written `keyword: value`, such as `typecheck = strict`, is an error and sets no mode. A front matter needs its closing `---`: without one, the rest of the script is read as front matter, and the opening `---` is marked as an error.

## An example

```sparkdown
---
typecheck: strict
---

function greet(name: string): string
  return "Hi " .. name
end

scene start
  local label: string = greet(42)
end
```

The editor underlines `42`, with the warning "Expected this to be 'string', but got 'number'".

## Properties of your definitions

A property that a `define` does not have is warned about where your script reads or writes it, in every mode but `nocheck`:

```sparkdown
define character.hero {
  name = "Hero"
  declare mood = "calm"
}

scene start
  & character.hero.mood = "happy"
  Hello {character.hero.name}.
end
```

Misspell the name you write, `character.hero.moood = "happy"`, and the editor says "Cannot add property `moood` to character `hero`. Did you mean `mood`?". Misspell the one you read, `{character.hero.nmae}`, and it says "Key `nmae` not found in table `hero`. Did you mean `name`?". Both have a quick fix that corrects the name. A property is known when the definition, its parent or its type has it, so add a new one with `declare`. A level that holds `...` takes any name.

## What is not checked

- A name you declare in Sparkdown (a scene, a `define`, a `store`, a function in another file) is accepted wherever you use it, as any type. Of a `define`, only the names of its properties are checked, not their values.
- Sparkdown's own expressions, such as `plural(n)|one=>"is"|other=>"are"` or `-> start`, are accepted as any type too.
- A scene and its branches share one `...`. Where they give it different types, such as `branch first(...: string)` and `branch second(...: number)`, `...` is accepted as any type in that scene.
- A parameter whose type is a function that takes `...`, such as `f: (...any) -> ()`, ends its scene's or branch's parameters for now (#876): the parameters after it are not parameters when the story runs, and a line that reads one is warned about as an unknown name. Writing the value to that name makes the warning go away but does not pass the argument, so move such a parameter to the end of the list, or give it a type without `...`.
