# 12. Type Checking

The editor checks the Luau in your scripts with Luau's own type checker and shows what it finds as warnings: a number passed where a function expects a string, a name that is never declared, a value that can never be what its annotation says. A warning never stops your story from running.

## Modes

There are three modes, as in Luau:

- `nonstrict`, the default, warns only about what is certainly wrong, such as a name nothing declares.
- `strict` also works out the types of the code you did not annotate, and warns about every mismatch.
- `nocheck` checks nothing.

The values and types you write in a definition are checked in both `nonstrict` and `strict`; see [Values in a definition](#values-in-a-definition) and [Types in a definition](#types-in-a-definition). The functions you write in one follow the mode; see [Functions in a definition](#functions-in-a-definition).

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

A type is one of Luau's, such as `string`, a name that the script gives one with `type`, or a kind of definition, such as `item` after `define item { … }`. A scene, a branch, a label, a function, a `store` or a `const` is not a type: after `scene intro`, `local c: intro` gets the warning "`intro` is a scene, not a type."

## Values in a definition

The properties of a definition have types, and you do not have to write them: a property has the type of the value its kind gives it. Here every `item` has a number as its `sharpness`, and a number as the `duration` of its `timing`:

```sparkdown
define item {
  sharpness = 1
  timing {
    duration = 1
  }
}

define item.sword {
  sharpness = "very"
}

override item.sword {
  timing { duration = "slow" }
}
```

The editor underlines `"very"` and `"slow"`, each with the warning "Expected this to be 'number', but got 'string'". The values of a `define`, an `override` and a `replace` are all checked in this way.

- A property whose first value is `nil` takes any value, until you [write its type](#types-in-a-definition).
- A property whose first value is another definition, such as `equipped = weapon.axe`, takes the definitions of that kind: here a `weapon`. `equipped = hero.ann` in another definition warns "Expected this to be 'weapon', but got 'hero'". To let the property hold more than one kind, [write its type](#types-in-a-definition): `equipped: weapon | hero = weapon.axe`. An `image`, a `layeredimage` and a `filteredimage` can always take each other's place, and so can an `audio`, a `layeredaudio` and a `synth`.
- A property of a built-in kind takes what the game reads there: in the `timing { … }` block of an animation, `duration` can be `1.5`, `"750ms"` or `"2s"`, but not `"fast"`, and `fill` can be `"both"` or `"none"`, but not `"sideways"`.
- Some numbers of the built-in kinds have a range, and one outside it is underlined: `volume = 1.5` in a `synth` warns "`volume` is 1.5, outside its range of 0 to 1." These are the numbers of a `synth` and a `typewriter`, the `font_weight` of a `font`, and the opacities in a `graphic`, a `shadow` and a `gradient`. The numbers of the other kinds, `style` among them, have no range.
- A property that you add with `declare` has the type of the value you add it with, in every other block that gives it a value.
- A property that has a type of its own, as in `timing: { duration: string } = { … }`, holds its value to that type. If the type does not fit the kind's, the editor underlines the type.
- A block or a table such as `timing { duration = 2 }` changes only what it names, so you can leave out the rest: the story reads every other property from the same block of the definition's parent and its kind, and so on in the blocks inside it. A table that you give by the name of a `store` or a `const`, as in `timing = shared`, takes the place of the kind's whole block. The story reads what the table leaves out as `nil`, so the editor underlines `shared` when it lacks a field of that block, whether you wrote a type for the block or not. Only a field that may be `nil` can be left out. What counts is the table that the `store` or `const` starts with, even if a scene adds fields to it later. Where a field takes only some words, as `direction` does in the `timing` of an `animation`, the word in that table counts: `"normal"` is right there, and `shared` is underlined when it holds `"norml"`. The `store` or the `const` may be in another script. There, a table with a value that a function gives, such as `{ duration = pace() }`, is not checked. An `override` is laid over the block that the definition itself writes, so there the table may leave out that block's fields. A block inside the table may leave fields out only where the definition writes that inner block too. When an `override` and the statement before it give the same block, and one of them gives a `store` that starts with what a function returns, as in `store shared = make_timing()`, a field that both lack may have no warning. The fields of a parent do not stay: after `define item.big { timing { duration = 3 } }` and `define item.axe as big { }`, an `override item.axe { timing = shared }` needs every field in `shared`. A list such as `timing = { 1, 2 }` has none of the block's fields, and is underlined too. That holds as well where the kind's block has items beside its fields, as in `grip { length = 1, { width = 2 } }`: `grip = { { width = 3 } }` loses `length`, so write it too, `grip = { length = 1, { width = 3 } }`. A `store` or a `const` that you give there needs the fields and at least one item. A list takes the place of the kind's list, so where the kind writes a type for it, such as `points: { Point }`, each table in your list needs every field that `Point` requires.
- An item of a list can be written with its number, in a table or in a block: `[2] = { x = 1 }`. The items can be in any order, but their numbers must run from 1 without a gap, or the game has no list to read. So in a list of a built-in kind, such as the `layers` of a `shadow`, the first item that breaks the run is underlined, with the warning "The numbers of a list must run from 1 without a gap." A kind of your own can use any numbers. An item has the type of the items its kind has there, also in a block that holds names too, and a number in the definition's own braces, such as `[1] = 5`, has the type of the kind's value with that number. If two items have the same number, the later one is kept and the editor warns about the number: "Table index 1 is a duplicate; previously defined at line 4", or "previously defined as a list entry" when the other item is written without a number.

A script that uses the definition knows these types too. In a `strict` script, `item.sword.sharpness = "blunt"` and `local label: string = item.sword.sharpness` are both warned about, and so are the same lines about what `new item()` makes.

When a kind has no `init`, `new` sets the properties you give it in braces, and everything else comes from the `define`:

```sparkdown
scene start
  & local made = new item { sharpness = 2 }
  Sharp {made.sharpness}.
end
```

The line reads "Sharp 2." A block or a table that you write in the braces, such as `timing = { duration = 2 }`, has the rest from the kind too, as it has in a definition. A list you give takes the place of the kind's, and so does a table that you give by the name of a variable or that a function returns, as in `new item { timing = make_timing() }`, which therefore needs every field of the block. The values are checked as a definition's are, in every mode but `nocheck`: `new item { sharpness = "blunt" }` is warned about, and so are a number outside its range, as in `new synth { volume = 1.5 }`, a gap in the numbers of a list, as in `new shadow { layers = { [2] = { x = 1 } } }`, a misspelled name, a value without a name, as in `new item { 5 }`, and anything else you give, as in `new item(5)` or `new item(item.sword)`, which is not used: a definition, or something `new` made, is not a table of properties. If the kind has an `init`, that function gets what you give, and none of this applies: in `strict`, what you give is [checked against the types in its header](#functions-in-a-definition) instead.

## Types in a definition

A property of a `define` can say what it holds, with `:` and a type before the `=`:

```sparkdown
type Mood = "calm" | "angry"

define hero {
  name: string = ""
  nickname: string? = nil
  mood: Mood = "calm"
  stats {
    ...: number
    strength = 3
  }
}
```

- `string?` is a string or nothing, and `"calm" | "angry"` is one of those two words.
- `type Mood = …` gives a type a name. Write it at the top of the script and use it in any definition there.
- Write a property's type on one line. If it is too long for that, give it a name with `type` first.
- `...: number` lets any property be added to `stats`, and says each one is a number. This holds for `define hero.bob { stats { agility = 5 } }`, for an `override` and for `hero.bob.stats.agility = 5` in a script too.

A value that does not match its type is underlined, so `name: string = 5` warns "Expected this to be 'string', but got 'number'". A property without a type has the type of its value. The types change nothing in the story: the definition holds the same values with or without them.

An `override` or `replace` block takes types in the same way. A definition inside a function is checked too, and its types and values can name the function's parameters, locals and types. A definition inside a scene or a branch is an error: write it at the top of the script.

A property needs a value as well as a type: `hp: number` on its own is an error, and the editor shows how to write it.

`= nil` works for a whole kind. In `define hero { … }` it gives the property no value to start with. In `override hero { … }` it [clears the property](./AnimationTheme.md#changing-an-existing-definition), and the editor underlines it if the type does not allow `nil`, as it does for `number`. In `override hero.ann { … }` it removes Ann's own value, so she has the value she inherits again. In `define hero.ann` and `replace hero.ann` it has nothing to remove, and the editor says so. The kinds `animation`, `framing`, `morph`, `style`, `texteffect` and `theme` take no `nil` at all.

A type does nothing in a `style`, and the editor says so if you write one there.

A type that you write in a kind holds for every definition of that kind:

```sparkdown
define hero {
  hp: number = 10
  mood: "calm" | "angry" = "calm"
}

define hero.bob {
  mood = "sleepy"
}
```

The editor underlines `"sleepy"`, with the warning "Expected this to be '"angry" | "calm"', but got '"sleepy"'".

## Functions in a definition

A function in a definition is checked as a function outside one is, by the script's mode:

```sparkdown
---
typecheck: strict
---

define hero {
  name = "Ann"
  function greet(who: string)
    local times: number = "two"
    return self.name .. " greets " .. who
  end
}
```

The editor underlines `"two"`, with the warning "Expected this to be 'number', but got 'string'". In `nonstrict`, it warns there only about what is certainly wrong, such as a name nothing declares. This is so for `function greet()`, for `greet()` and for `greet = function()`.

- `self` is the definition, and is accepted as any type in `function greet()` and `greet()`. `greet = function()` has no `self`, so the editor underlines it there as an unknown name.
- In `strict`, a call of the function is checked against the types you write in its header: with the `hero` above, `hero:greet(5)` underlines `5`, with the warning "Expected this to be 'string', but got 'number'". `new hero(5)` is checked against the header of `init` in the same way. A function without types in its header takes anything.
- A table that you give where a `hero` is wanted, as in `local h: hero = { name = "Bob" }`, needs the functions with types in their headers too: in `strict`, the editor names the ones it lacks.
- When a definition has a `greet` of its own with another header, calls through the kind (`hero:greet(5)`) and calls of its own `greet` are not checked.
- Another function of the same definition is not known by its name alone: write `self:cheer()` or `hero.cheer()`, not `cheer()`.
- When the property itself has a type, as in `greet: (string) -> string = function(who) … end`, the function is checked against that type, and everything in it is checked as in `strict`, in a `nonstrict` script too. `nocheck` turns that off as well.

## Stores

A `store` is checked as a `local` is, in every scene, branch and function of its file:

```sparkdown
---
typecheck: strict
---

store hp: number = "full"

scene start
  hp = "none"
end
```

The editor underlines `"full"` and `"none"`, each with the warning "Expected this to be 'number', but got 'string'". Every scene, branch and function starts with `hp` as a `number`.

A store without a type is held to the type of its first value:

```sparkdown
---
typecheck: strict
---

store gold = 5
store target = nil
store bag = {}

scene start
  gold = "none"
  target = "door"
  bag.coins = 1
end
```

The editor underlines `"none"`, with the warning "Expected this to be 'number', but got 'string'". `nil` and `{}` say nothing about what comes later, so `target` and `bag` take any value. To let a store hold more than one kind of value, write its type: `store gold: number | string = 5`.

A name that a store's table does not have is warned about where your script reads it, in every mode but `nocheck`, in any file of the project:

```sparkdown
store bag = { coins = 3, box = { gems = 1 } }

scene start
  & bag.keys = 1
  You have {bag.coins} coins and {bag.keys} keys.
end
```

Misspell the name you read, `{bag.cions}`, and the editor says "Key `cions` not found in table `bag`. Did you mean `coins`?", with a quick fix that corrects it. These names are known:

- Those in the table that the store starts with. A table that starts as `{}`, such as `store bag = {}` or `box = {}` inside another, takes any name.
- Those that a script of the project gives to any table, such as `bag.keys = 1` or `{ keys = 1 }`. So a misspelling that is also the name of a field somewhere else is not found. `bag.keys += 1` makes no name known, since it needs a value to add to.
- Every name, once a script gives the store a value that is not written out (`bag = load()`) or a computed key (`bag[key] = 1`), or adds a computed key through a local or a function that may hold the store.

A store whose type you write has the names of that type and no others: with `store bag: { coins: number } = { coins = 3 }`, `bag.keys = 1` gets the warning "Cannot add property `keys` to store `bag`".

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

Misspell the name you write, `character.hero.moood = "happy"`, and the editor says "Cannot add property `moood` to character `hero`. Did you mean `mood`?". Misspell the one you read, `{character.hero.nmae}`, and it says "Key `nmae` not found in table `hero`. Did you mean `name`?". Both have a quick fix that corrects the name. A property is known when the definition, its parent or its type has it, so add a new one with `declare`. A level that holds `...` takes any name. A block whose property has a type, such as `timing: Timing = { duration = 1 }`, also has the names of that type.

A property that holds another definition is followed. When `define soldier` starts with `equipped = weapon.axe`, or writes `equipped: weapon`, `{soldier.kim.equipped.powr}` gets the warning "Key `powr` not found in table `weapon`. Did you mean `power`?". A property that only one weapon adds, such as a `blade` that `weapon.axe` declares, gets no warning there, since `equipped` may hold that weapon.

The name of the definition is checked too. Misspell it, `{character.heor.name}`, and the editor says "Key `heor` not found in table `character`. Did you mean `hero`?", with the same quick fix. A name is known when a definition has it, or when a script of the project gives it to any table, as `character.guest = new character()` does. A kind takes every name once a script writes a computed key to it, as in `character[key] = …`. Names of images, sounds, videos, fonts, layers and styles are not checked here, so `image.lgoo` gets no warning in a script: files and layouts can give those names.

A local that holds a definition is checked in the same way, and so is one that holds what `new` makes:

```sparkdown
define item {
  sharpness = 1
  uses = 3
}

scene start
  & local sword = new item()
  & sword.uses -= 1
  Your sword has {sword.uses} uses left.
end
```

Write `sword.weight = 2` there, and the editor says "Cannot add property `weight` to item". What `new` makes has the properties its `define` lists, so list a property there even when only `init` gives it a value. After `sword = somethingElse`, the local is checked by what it holds now. A `store` that holds a definition or what `new` makes is not checked, since any scene can put another value in it.

## Expressions in your text

An expression in a line, a choice or any other text of a scene is checked as one in your script is:

```sparkdown
---
typecheck: strict
---

function half(n: number): number
  return n / 2
end

scene start
  & local name = "Ann"
  {name} has {half(name)} coins.
end
```

The editor underlines the second `name`, with the warning "Expected this to be 'number', but got 'string'". A local has the type that it has at that line.

## What is not checked

- When you give `new` a table by its name, as in `new item(t)`, its values and names are not checked. Write them in the braces to have them checked.
- A scene is accepted wherever you use it, as any type, and so is a function that another file declares, and a `store` of another file except for [the names in its table](#stores). Where a definition uses a `store` of another file as a value, the store is checked by the value it starts with, if that is a number, a string, `true` or `false`, story text or a table.
- The values of a `style` are not checked, and neither are the expressions in the attributes and handlers of a `layout` or `component`, except for the names they read from your definitions and from the table of a `store`.
- A `store` whose annotation is the `typeof` a value, such as `store hp: typeof(base) = 3`, is accepted as any type if a line above that value names the store, for example in a function. Write the type itself, `store hp: number = 3`, to have it checked everywhere.
- The names in a `store` that starts with the result of a function, such as `store bag = make()`, are checked only in `strict`, in the file that declares it. The same goes for a `store` whose type is not a table written out, an alias of one or a union of those.
- Sparkdown's own expressions, such as `plural(n)|one=>"is"|other=>"are"` or `-> start`, are accepted as any type too.
- A scene and its branches share one `...`. Where they give it different types, such as `branch first(...: string)` and `branch second(...: number)`, `...` is accepted as any type in that scene.
- A parameter whose type is a function that takes `...`, such as `f: (...any) -> ()`, ends its scene's or branch's parameters for now (#876): the parameters after it are not parameters when the story runs, and a line that reads one is warned about as an unknown name. Writing the value to that name makes the warning go away but does not pass the argument, so move such a parameter to the end of the list, or give it a type without `...`.
