# Previewing a Line

When you put the cursor on a line, the Game Preview runs your story from the top of the scene that line is in, with the starting values you set for that scene and the values your last run brought into it (every store at its first value when there are neither), and shows what the game would show there. On the way it makes decisions no player sees: it takes an option at every menu, it can force an `if` the game would skip when your line is inside it, and it can leave a long loop before the game would. The route button and the route list show you each of these, so you can tell whether what is on screen is what a player would see.

## Playing a beat

The stopped preview shows the beat under the caret finished, as a still. It can also play that beat once, from its start, as the game would: letters type, transitions and enter and exit animations run, waits wait, a movie plays, and speech and idle morphs move. When the beat ends the preview rests on the same still it shows without playing. Click the preview while a beat plays to finish it at once, as a tap reveals the whole line in the game. A menu at the end of the beat appears and cannot be chosen from. A line with no beat of its own, such as a define, a comment or a blank line, plays the beat the preview shows for it.

In the web editor, Replay beat, the outlined play button beside the viewing-mode menu at the left of the preview's bar, plays the beat shown; Ctrl+Alt+Enter (Cmd+Alt+Enter on a Mac) does the same. The button is pressed while its beat plays, and pressing it then plays the beat again from its start. When the line shows no beat to play, the button is off and its title says why. In the web editor, while the game plays the same place holds Pause or Resume, and Play Again when the game has ended.

With "Auto-play beats" on, the beat plays by itself when the caret lands on another beat and rests there for a fifth of a second. Moving on sooner plays nothing, so holding an arrow key through many lines stays instant, and moving the caret to another beat stops the one playing. Moving within the same beat does not play it again. Editing never plays: typing, paste, undo and redo show the still, and so does any edit made without moving the caret, such as formatting the document or a change made outside the editor, once the script compiles again. Press Replay beat, or leave the beat and come back, to play it. With "Game preview follows cursor" off, nothing plays by itself, and Replay beat plays the beat shown. "Auto-play beats" stays off where the system asks for reduced motion; Replay beat still plays. In the web editor, while "Auto-play beats" is on, "Show idle animations" is checked and cannot be changed, so idle motion always plays; turning auto-play off gives the switch back its own value.

With **Play beat audio** off, no beat sound is scheduled and a voiced line's mouth follows the typed text. With it on, a played beat sounds as Play From Here would, including voices, effects, typing blips and movie sound. Looping music and ambience follow the beat the preview shows. They fall silent while the page is hidden and stop when you turn off **Play beat audio** or start the game. Changing the setting during a beat finishes it on its still. Replay beat then uses the new setting.

The browser allows no sound until you have clicked or pressed a key in the preview. Until then a beat plays silently, with the mouth following the typed text, and nothing says so; the first click in the preview allows sound from then on.

**Auto-play beats** and **Play beat audio** default to off. In the web editor, both are in **Preview settings**, the gear in the preview's top bar. The Preview section of Settings also has both. In VS Code, both are in **Preview settings**, the gear on the bar under the Game Preview, and in VS Code's Settings as `sparkdown.game.previewAutoPlayBeats` and `sparkdown.game.previewPlayAudio`. That menu also holds **Game preview follows cursor**, **Game preview follows played choices and values** (see Played choices and Played values below) and the choice to play as Visual Novel or Interactive Fiction. Auto-play stays off where VS Code or the system asks for reduced motion. Replay beat is beside Run in Game Preview, and the Replay Beat command, `sparkdown.game.replayBeat`, has the same shortcut. After the story ends, Restart plays the story again from the line the run started on. Stop returns to the line preview.

## Inspecting and auditioning a synth

Try this definition in your script.

```sparkdown
define synth.coin {
  pitch = { frequency = 660 }
}
```

With Game Preview open, stopped and following the cursor, place the caret in a synth declaration to see its sound over time and its effective parameters. The preview includes partial definitions and unsaved edits. The fields scroll below the graphs, and moving the caret into a parameter group reveals it. Move back into dialogue to see the corresponding story beat.

Use **Edit Synth** in Story's Preview settings or the VS Code Command Palette to inspect a definition explicitly. With cursor following off, **Back to Game Preview** returns to the prior preview. On a phone, the compact strip identifies the selected synth. Use **Open the full preview** to see the inspector, then close the preview to return to the script.

Press **Play** in the inspector to hear one note with the synth's envelope and effect tail. Hold it with the mouse, a finger, Space or Enter to hear the sound repeat at the pace dialogue voices it: after a short pause the note repeats every syllable, which is the dialogue typewriter's minimum syllable length or the envelope's length in letters, whichever is longer, times its letter pause. A short character beep repeats every 75 ms. Releasing stops the repeats and lets the last note finish. Selecting a definition is silent. Two independent preferences control the sound. Both are in **Preview settings**: the gear in the preview's top bar in the web editor, and the gear on the bar under the Game Preview in VS Code. In VS Code they can be changed while the game is stopped. **Play beat audio** defaults to off and **Play inspector audio** defaults to on. Turning off inspector audio stops the audition and leaves the graphs available. If the browser asks for another gesture, press **Play** again.

### Reading the graphs

Below the inspector's header, **Wave**, **Volume** and **Pitch** show the rendered sound on one time axis: the waveform, the effective volume, and the pitch against piano-key rows. **Scales** shows the range of each graph. Zoom with the mouse wheel, a two-finger pinch or the **+** and **−** buttons, and drag a zoomed graph or use the arrows to move earlier or later. All three graphs keep the same interval, and the zoom stays while you change values.

### Trying notes

The **Pitch** group has a two-octave keyboard, **Try a note**. Pressing a key plays the synth at that note right away, and sliding across the keys plays each key you enter. The arrows above the keys change the octaves shown. Trying notes never changes the script. When the last note you tried differs from the synth's base pitch, the right side offers **Use C♯4 as base pitch** (named for that note), which writes `pitch.frequency` as one edit that one Undo reverts. Otherwise it shows the current base pitch. A calculated frequency cannot be set this way, and the action names the line to edit.

### Changing a synth's values

In **Edit**, each group lists its fields with a slider, the exact value and its unit. A value the synth inherits has a dimmed label. A value set in the definition has a reset button beside it. While you drag a slider, the number and the graphs follow it and nothing sounds or changes in the script. Releasing writes the value into the script as one edit, which one Undo reverts, and plays the new sound once if **Play inspector audio** is on. Press Escape before releasing to cancel the drag. Releasing on the starting value changes nothing. Typing a value in the box beside the slider works the same way. Changing an inherited value adds just that field to the definition. A value calculated by an expression stays read-only and names the line to edit.

In Story's script editor, numbers that set a synth value are underlined with dots. Drag one sideways to change it. The number and the preview follow the pointer without editing the script, and releasing writes one edit and plays the sound once. A click without dragging places the caret, and dragging up or down selects text.

In VS Code, put the caret on a synth value and run **Sparkdown: Increase Value** or **Sparkdown: Decrease Value** to change it by one step. Each run is one edit and plays the sound once. The commands have no default shortcut; bind them in Keyboard Shortcuts.

Below the Envelope controls and graph, **Envelope points** lists each `envelope.points` record as a numbered row with its **Time (ms)** and **Level (%)**. Select the list title to collapse or expand it. Typing a value writes it into that record in seconds or as a fraction, so 48.125 ms becomes `time = 0.048125` and 52.5% becomes `level = 0.525`. A value outside 0–5000 ms or 0–100% is refused at its row and changes nothing. **+ Add point** inserts a point in the widest gap at the level the envelope already has there, so adding it leaves the sound unchanged. The × on a row removes that record. Removing the last point the definition writes removes `points` and the inherited points apply again. Editing an inherited point copies the inherited list into the definition. Each change is one edit and one Undo, and plays the sound once if **Play inspector audio** is on. Putting the caret on a record in the script highlights its row. In Story's script editor, a point's numbers are dotted and can be dragged like any other synth value.

Each optional effect has a switch. Switching on an effect the definition does not mention adds `name = { on = true }`. Switching off an effect you turned on removes its whole block, and switching it back on before any other change restores the numbers and choices it had. A calculated value such as `rate = 3 * 3` is not restored; Undo brings back the exact block. When the parent synth turns an effect on, switching it off writes `on = false` instead. Tremolo, Ring, Wah-wah, Bitcrush and Delay process the sound in the order their cards appear. The arrows beside them move an effect earlier or later by writing `order` values. The reset buttons on a field, on a group and at the bottom of the list remove those values from the definition so the inherited ones apply again.

### Writing an arpeggio

An arpeggio plays its notes as an ordered list of steps. Each step is one table in `arpeggio.steps` and holds only the values that differ from a plain note:

```sparkdown
define synth.chime {
  shape = "sine"
  arpeggio = {
    on = true,
    rate = 12,
    steps = {
      { tone = 0 },
      { tone = 4, level = 0.65, shape = "triangle" },
      { tone = 7 }
    }
  }
}
```

- `tone` is the step's offset from the synth's pitch in semitones, 0 when left out.
- `level` multiplies the step's volume, 1 when left out. A step with `level = 0` is silent and still takes its place in the rhythm.
- `phase` offsets where the step's wave starts, 0 when left out.
- `shape` is the step's oscillator, the synth's own `shape` when left out.

A step that sets only `level` plays at the synth's pitch, so a list of level-only steps writes a volume rhythm on one note, as the built-in `typewriter` does. `{}` in the list is one plain step, and `steps = {}` is an arpeggio with no steps, which plays the plain note. `rate`, `rate_ramp`, `direction`, `glide`, `max_notes` and `max_octaves` belong to the whole arpeggio. The number of steps is one cycle: `direction` walks the list in that order and `max_octaves` raises or lowers each further cycle by an octave. A synth that sets `arpeggio` without `steps`, for example to change only `rate`, plays its parent's steps.

While the Arpeggio switch is on, **Arpeggio steps** below its fields lists each record of `arpeggio.steps` as a numbered row with **Tone** in semitones, **Level (%)**, **Phase** and **Shape**, in the layout **Envelope points** uses. A value the step writes appears in its box. An empty box shows the value the step plays with as a dimmed placeholder, and Shape's first choice names the synth's own shape. Typing a value writes only that value into the step, so 65% becomes `level = 0.65`, and `0` stays written as `0`. Emptying a box, or choosing the synth's shape, removes that value from the step, and removing a step's last value leaves `{}`, which still plays as a plain step. A level outside 0–100% is refused at its row and changes nothing. **+ Add step** adds `{}` at the end. The arrows on a row move the step up or down, carrying all of its values, calculated ones included, and a comment at the end of its line; comment lines between steps stay where they are. The × on a row removes the step, and removing the last step writes `steps = {}`. Editing steps the synth inherits copies them into the definition with the values they write and nothing more. Each change is one edit and one Undo, and plays the sound once if **Play inspector audio** is on. A value calculated by an expression stays read-only and names its line. In a narrow pane, Phase and Shape move to a second line under Tone and Level, with their own labels.

`arpeggio` has no `tones`, `levels`, `phases` or `shapes` lists. Write each position of those lists as one step: `tones = { 0, 4, 7 }` is `steps = { { tone = 0 }, { tone = 4 }, { tone = 7 } }`, and `tones = { 0 }, levels = { 1, 0.5 }` is `steps = { { level = 1 }, { level = 0.5 } }`. A field the arpeggio or one of its steps does not have, such as `tones`, is reported on the define, with the fields it does have.

### Rolling a new sound

Select **Randomize** beside **Edit** in the inspector's header to see one button for each of the engine's preset families: Any, Coin, Jump, Power-up, Lose, Zap, Hurt, Boom, Push, Blip, Beep, Tweet, Tap, Snap, Clack and Typewriter. Opening the tab is silent. Pressing a family draws one new variation of it and writes it straight into the definition as one edit, then plays that exact sound once if **Play inspector audio** is on. Press the same family again to roll again; the button keeps focus, so Space or Enter rolls once more. With inspector audio off, a roll still writes the script and redraws the graphs, and **Play** plays what was written.

A roll writes only the values that differ from the synth's parent and removes local values the parent already supplies, so a family that turns an effect off removes that effect's block, or writes `on = false` when the parent turns it on. Comments, formatting and other values stay as they are. Typewriter writes its ten `envelope.points` records with their exact times and levels, which then appear in **Envelope points** for editing; rolling a family that has no points removes them again. A family that plays an arpeggio writes its notes as `arpeggio.steps` records holding only the values the family sets, such as `{ tone = 5 }` for Coin or `{ level = 0.2 }` for Clack, and replaces the values of steps already written there. A value calculated by an expression is kept when it already gives the rolled value. When a roll would have to replace a calculated value, nothing is written or played and the inspector names the field and its line.

There is no separate history for rolls. Undo in the script editor steps back through rolls and field edits in the order you made them, and Redo brings back the exact rolled sound without drawing a new one. Undo and Redo are silent; press **Play** to hear the current sound. In Story and in VS Code the tab, the family buttons and their focus rings follow the editor's theme, including VS Code's high contrast themes.

### Design walkthrough

The following walkthrough records the planned editing and audition behavior for
the same inspector. The stopped preview described above provides its shared
header, waveform, effective fields and one-shot Play.

1. Open the Typewriter preset. Wave, Volume and Pitch share one time axis, and
   zoom or pan moves all three. Wave and Volume show the first impact and the
   smaller return. In **Envelope points**, change point 7 at 46 ms from 91% to
   50% to soften the second impact. Selecting the source record reveals its row.
   In the `chime` example above, move its second step down in **Arpeggio
   steps**, then choose **Sine (synth)** as its shape and hear the synth's own
   oscillator. Undo once to bring back the triangle and once more to put the
   step back. The script keeps its other values, its calculated values and its
   comments.
2. Follow `pitch.frequency` into Pitch. Glide across **Try a note** to audition
   without touching the script. The octave range stays on the left and the
   base-pitch action stays on the right. Use the action to write one pitch
   change. On a voice, hold Play to hear it at the engine's dialogue cadence.
3. Drag a numeric value in the inspector or the Story script editor. The value
   and graphs update silently during the drag. Releasing a changed value makes
   one native edit and one audition if enabled. Escape cancels the gesture.
   Reset reveals the effective inherited value. For Delay, switching off a
   locally enabled effect removes its block when the inherited value is off.
   An inherited-on effect is disabled with a local `on = false`.
4. Open **Randomize** and press a family more than once. Each roll applies one
   script edit and, when enabled, auditions that exact sound. Undo and Redo
   traverse rolls and field edits together. Muted edits and rolls still change
   the script and update the graphs.

The compact header and the plots stay visible while the fields scroll. Local
graphs sit beside their group at wider widths and below it on narrower panes.
Story and VS Code use the same controls and their own theme, canvas colors and
focus styling. An incomplete definition shows its diagnostic. A superseded
selection or a stale edit leaves the current source and audition alone.

## The route button

The preview's toolbar names the route it took: the scene it starts in, the scene's first line, and the line it ends at.

```
interrogation (4 → 21)
```

A route that starts at a branch's top names the branch (`outer.visit (12 → 14)`), and a route that ends in another script names that script (`interrogation (4 → chapter_2 : 12)`).

One icon before the name says how the route differs from play, the first that applies. When there is none, its place stays empty, so the name never moves:

- a detour arrow: the preview forced a branch the game would not take;
- scissors: the preview left a loop before the game would;
- a pin: your pins steered the route;
- a hollow pin with a small play mark: the choices you last played steered the route;
- no icon: the preview runs this line as the game does.

Hover over the button to read the route in words. Press it, or press Enter while it has focus, to open the route panel; press it again, or press Escape, to close it. While the game plays, the toolbar shows the line that is running instead.

When no route reaches your line, the button turns the error colour and shows a warning triangle, and the list says why. The same happens when the way to your line takes more work than the preview does to look for a route, as it does after a loop that never ends or one that runs for very many passes: the preview then shows the line as if the scene started there, with every store at its starting value.

## The route list

The route panel opens below the toolbar, inside the preview, and the game shrinks to make room. It has two tabs, "Route to line 21" and "Starting values" (described below), and opens on the one you used last. The route tab lists, in the order the route took them:

- one entry for each menu the route met, each `if` and each alternator (`queue`, `cycle`, `chain`, `shuffle`, `match` or `plural`) it forced, and each loop it left early;
- Target line, the line you are previewing, or "Tunnel ends here, with nothing to return to in the preview" when that line is a tunnel's `->->` with nothing to return to (see Starting values below).

The route button already names where the route starts.

Each entry starts with its line number. Press the number to move the cursor to that line.

Above the entries, five toggles show or hide each kind of entry, with how many of each the route has. All five are on to begin with, and the preview remembers your choice. When the toggles hide any entries, the foot of the list says how many ("2 hidden by the toggles").

When the route made no decisions at all, the list says "The preview runs this line as the game does".

## The five kinds

| Kind | Icon | Meaning |
| --- | --- | --- |
| Pinned | filled pin, in the accent colour | Choices you pinned |
| Played | hollow pin with a small play mark, in the accent colour | Choices the preview takes because you last played them |
| Auto | hollow pin, in a muted colour | Choices the preview made where you have no pin; pinning one fills the pin in |
| Forced | detour arrow | Conditions and arms the preview forced to reach the target line; the game would not go this way |
| Clipped | scissors | Loops the preview left before the game would; the game runs them to the end |

A Pinned, Played or Auto entry names the option the preview took: `Choice Tell the truth.`. When the route meets the same option more than once, as it does at a menu inside a loop, a later entry says which time it was offered: `Choice Ask about the key. · 2nd time`.

A Forced entry gives the condition as it is written on its line, and the verdict the preview forced: `Condition trust > 3 forced true`. The values after that line are the ones the forced branch gives, which no player reaches the same way.

For an alternator, a Forced entry names the arm the preview took, counting from 1, and stands at that arm's line. Preview the second arm of this `cycle` and the entry says `cycle forced to arm 2`:

```sparkdown
store gold = 5

scene morning
  cycle
    | The sun is out.
    | It rains. You have {gold} gold.
  end
end
```

A `match` or a `plural` is named with its value: `match mood forced to arm 2`. When the preview had to go past every arm, as it can with a `queue`, the entry stands at the alternator's first line and says `queue forced past its last arm`. A forced arm counts as one visit, as it does in the game, so the alternator's next visit shows the arm the game would show then.

A Clipped entry gives how many passes the loop ran before the preview left it: `Loop clipped after 12,480 passes`. The values after the loop are the ones those passes left, which can differ from the game's: in the game the loop runs every pass. A loop is clipped however the preview left it, whether its own test was forced or a forced branch inside it broke out.

The script editor's gutter shows the same pins on the lines of the options the route took: filled for Pinned, hollow with a play mark for Played, hollow for Auto. In the web editor, click one to read its entry, to pin or forget there, or to open the whole route. In VS Code, hover over the option's line to read what its entry says. An option the route took more than once has one mark.

## Pins

Where you have no pin, the preview chooses an option that reaches your line. Its choice depends only on your script, the line, your pins and the choices you last played (see Played choices below): previewing another line first does not change it. To decide yourself, pin the option you want it to take.

Press a choice entry's text to open its pin control. It says what the preview did at that menu, lists the options the menu offered there in the order the script lists them, marks the one taken, and gives each a Pin button. Press Pin to pin that option; its button then reads Pinned, and pressing it again unpins it. Unpin removes the pin at that menu. Pinning an option at a menu removes any other pin at that menu, so each menu has one pin at most. That includes a pin on an option the menu did not offer there, such as one in an `if` whose condition the route left false: the list does not show it, but Unpin removes it and pinning another option replaces it.

A pin names an option's line and which time the route is offered that option: the first time, the second time, and so on. So a menu inside a loop, such as a hub you come back to, can be pinned meeting by meeting: ask about the key the first time, the letter the second, then leave. A pin stays on its line as you edit, the way a breakpoint does: lines added or removed above it move it with its line, and deleting the option's line deletes its pin. Pins are kept for you in this project and are never written into the project's files. Clear pins, at the foot of the list, removes every pin in the project.

At a pinned menu the preview takes your pinned option wherever your line can be reached through it, even when that means forcing an `if` the game would skip; each forced condition is listed. Where the route it would take without the pin misses the pinned menu, the preview takes another option earlier on, or goes round a loop again, to reach it. A pinned option in an `if`, or in an arm of an alternator such as a `cycle`, is offered by forcing the `if` or the arm, which is listed too. The preview forces it only when no route to your line offers the option by itself. So at a menu a loop comes back to, where a `cycle` offers the option the second time, the preview takes it the second time and forces nothing. A pin says which option to take at a menu, never to avoid the menu: the preview does not force a condition just to keep a route away from your pinned menu. Nor does a pin force the way to a menu: where an `if` the game would skip holds the whole pinned menu, the preview goes in only when your line can be reached through that `if` with no more conditions forced than it needs without the pin. An `if` forced to offer a pinned option that the route then takes does not count towards either number. What your pinned option itself then needs is still forced. The preview takes another option only when your line cannot be reached through the pin, and then the route is the one it would take without the pin, and the entry says so: "Previewing line 11, which can't be reached through your pin, so the preview took another option here. The pin still holds for other lines." Pins apply to every route the preview plans: the one to the line you are previewing, the one Play starts from, and the one a suggestion's preview takes. Playing the game changes no pin.

After you play, the foot of the list offers "Pin the 3 choices from the last run", counting the run's menus. It pins the option taken at each menu of the run, from the top of the scene, the route Play started from included, and removes any other pin at those menus, including one you added after the run, so the preview follows the run you just played. It stays until you play again. Edits elsewhere in the script are followed; when you have edited a menu the run chose at, the list says the run's choices were not pinned.

A pin has these limits:

- An option without `+` can be taken once. When the route has already taken it, a later menu cannot offer it again, so a pin on that later offer is not followed.
- When an edit leaves two pins on one menu, the preview takes the option the menu lists first, and the other pin is not followed: its condition is not forced to offer it. The other pin is followed only where your line cannot be reached through the first, or where the route comes back to the menu and can take it then.
- The preview searches the routes that keep your pins first, for a limited share of its work. A pin whose routes take more work than that to reach your line, such as one that runs a long loop on every route, is not followed, as if the line could not be reached through it.
- When a menu offers only options a thread (`<- name`) adds, a pin on one of the menu's own options that it did not offer, such as one in an `if` whose condition the route left false, is not shown at that menu: the entry does not say it was not followed, and Unpin and Pin there leave it. Remove it from a route that offers one of the menu's own options, or with Clear pins.
- A pin follows its line through edits made in this editor. An edit made elsewhere can leave a pin on another line. A pin whose line holds no option is ignored, and the list shows it with Remove.

## Played choices

The preview remembers the option you last chose at each menu while playing, and takes it again when the game is stopped. Play this scene from line 6 and it ends on "B beat.":

```sparkdown
scene start
choose
+ [A]
A beat.
+ [B]
B beat.
end
fin
end
```

Stop, and the preview of line 8 shows "B beat." too, with the choice at line 5 listed as Played. Without the run it would show "A beat.", because the route takes the option listed first.

A played choice is weaker than a pin. Of the routes that reach your line, the preview takes:

1. the one that keeps your pins;
2. then the one that forces the fewest conditions;
3. then the one that leaves the fewest played choices;
4. then the one that meets the fewest menus, and the option listed first.

So a played choice never forces a condition and never overrides a pin, and it decides only at a menu the route meets anyway. A longer route you played is taken over a shorter one you did not. Played choices steer every route that pins steer: the one to the line you are previewing, the one Play starts from, and the one a suggestion's preview takes. They never choose for you while you play.

Every run records the option taken at each menu it met, those on the route Play started from included. The choices are kept when the run ends, however it ends, so a run you stop early keeps what you chose up to then. A run played from a save records only what you choose after it. At a menu the run met, its choice replaces the one before; menus it did not meet keep theirs. Like a pin, a played choice names an option's line and which time the route is offered it, so a hub you come back to is remembered meeting by meeting. It stays on its line as you edit, and is dropped when you delete the line or it no longer holds an option. Played choices are kept for you in this project, and are never written into the project's files.

Press a choice entry's text to see what was played there: the option is marked "played". Where the preview takes another option, the entry says why, for example `You last played "Lie." here. Your pin on "Tell the truth." takes priority.` Pinning an option leaves the played choice underneath, and it applies again when you remove the pin.

To forget the choice at one menu, press Forget in its entry; in the web editor, the gutter mark's popover has Forget too. Forget played choices, at the foot of the list, forgets every one in the project and leaves your pins. Clear pins leaves the played choices.

**Game preview follows played choices and values** turns this off and on, together with the played values of the Starting values tab (see Played values below). It is on to begin with. In the web editor it is in **Preview settings**, the gear in the preview's top bar, below "Game preview follows cursor", and in the same place in the Preview section of Settings. In VS Code it is in **Preview settings**, the gear on the bar under the Game Preview, and in VS Code's Settings as `sparkdown.game.previewFollowsPlayed`. While it is off, the preview ignores played choices and played values, and the list, its toggles, the gutter and the Starting values tab do not show them. Runs are still recorded, so turning it on again shows your latest choices and values without playing again.

After you stop, the preview of the line the run ended on follows the run's choices and starts the scene with the values the run brought into it (see Played values below). So it shows the frame the run ended on, unless:

- a starting value you set, a pin or a forced condition stands in the way;
- the run entered the scene somewhere other than its top: at a branch or a label, by a tunnel's return, or from a save;
- the run brought something starting values do not hold, such as what was on screen or playing when it arrived.

Played choices have these limits:

- When an edit leaves two played choices due at one menu, the preview takes the option the menu lists first, and the other is not followed.
- When you edit a menu the run chose at while it plays, none of the run's choices are kept, and the list says "The script has changed where the last run chose, so its choices were not kept."

## Starting values

A scene the story reaches late is seldom in its first state when a player gets there: an earlier scene raised a store, the scene has been visited before, or the divert that entered it passed its parameters. The Starting values tab tells the preview what the scene starts with. Each scene has its own starting values, the start scene's included. They are kept for you in this project, and are never written into the project's files.

The tab lists what the scene of the line you are previewing can take, in four groups:

- Parameters: each parameter of the scene, or of the branch when the route starts at a branch's top. An unset parameter reads nil, which the tab marks with a warning.
- Stores: every `store`, and each `store` field of a `define` by its dotted name (`define guide { store mood = 1 }` gives `guide.mood`). A table store lists its fields under it, and a field set on its own applies over the store's first value. A `const` cannot be set.
- Visits, the counts before the scene starts: each scene, branch and label; each once-only option, by its text and line, with how many times it was taken; and each alternator, by its first alternative and line. Entering the scene adds one to its own count, as it does in a run, and a place given a count above zero reads as visited on the turn before the scene starts.
- Randomization: the seed. When it is unset and your last run left none, the preview and Play from a line use the seed 0, so a line shows the same random results every time. Setting the seed also resets the last draw, as `math.randomseed` does.

Each row shows the value its name starts with in grey; when the table a field belongs to has a value, the field shows what that value holds there. Type a value and press Enter, or leave the field, to set it; × clears it, and Reset all clears every value of the scene. A set row has a bar in its margin, the tab counts the values set, and the line at its foot says how many of the scene's values are set, such as "1 of 7 values set". The search field narrows the list. Rows your last run filled in look different, and count too (see Played values below).

A value is a literal: a number, a string, `true`, `false`, `nil` or a table, such as `{ name = "Ana", hp = 10 }`, with no expressions. A visit count or a seed is a whole number.

- A value that is not one yet shows an error badge, and is not kept until it is one.
- A value of another type than the store's shows a warning badge and still applies: a warning never stops a story from running. A store's type is its annotation when it has one (`store hp: number`, with `string?` also taking `nil`), and otherwise the type of its first value. An annotation that is not one type, such as `number | string`, takes any value.
- A value whose name, or whose option's or alternator's line, is no longer in the script is listed under "No longer in the script" with a warning badge. The preview ignores it, and × removes it. A value does not follow a rename.
- A change the editor could not keep goes back to the value before it, with an error badge that says so.

Hover over a badge, or move to it with the keyboard, to read its message. The tab's own icon is the warning or the error icon while any field shows one.

An option's or an alternator's value is kept on its line, and follows the line as you insert or delete lines above it. Deleting the line leaves the value under "No longer in the script".

Starting values apply wherever a route starts at the top of the scene: the preview, Play from a line, which starts from the preview's route, and the suggestion preview. Played values apply there too. A Play that started in an earlier scene carries its own values into later scenes, and applies none of either.

A route always starts at the top of the scene the line is in, with the scene's parameters from its starting values and its played values; a parameter with neither reads nil, as it does when a divert enters the scene without arguments. A line in the start scene starts at the story's start, which is the top of that scene.

A line in a branch the scene never enters, one that only a divert from elsewhere enters, starts at the top of that branch, with the branch's parameters from the branch's own starting values; the tab then lists the branch's parameters. When such a branch is entered only as a tunnel, its `->->` has nothing to return to in the preview, so it ends the run as `done` does, in the preview and in Play from a line, and the route list's last entry reads "Tunnel ends here, with nothing to return to in the preview". A `->->` that names where to go on, such as `->-> outer.last(k + 1)`, goes there.

### Played values

The preview also remembers the values your last run brought into each scene, and starts the scene with them when the game is stopped. Play this script from line 9, choose "Sit." and click once:

```sparkdown
store trust = 0

define character.INSPECTOR {
  name = "Inspector"
}

scene start
  INSPECTOR:
    Sit down.
  choose
    * [Sit.]
      trust += 2
    * [Stay standing.]
      trust -= 1
  end
  -> interrogation("nine")
end

scene interrogation(hour)
  INSPECTOR:
    Where were you at {hour}?
  if trust > 0 then
    INSPECTOR:
      Take your time.
  else
    INSPECTOR:
      Quickly.
  end
end
```

Stop, and the preview of line 21 shows "Where were you at nine?". Without the run it would show "Where were you at nil?". The preview reaches line 24 with nothing forced, because the run made `trust` 2.

Each value of a scene is, in this order:

1. the value you set;
2. else the value your last run brought into the scene;
3. else its first value.

This is decided row by row. Set `trust` to -1 here, and `hour` still reads "nine". Played values are used only to start a scene; while you play, the run's own values count.

A run records a scene when it arrives at the scene's top by a divert (`-> name`), a tunnel (`-> name ->`) or a thread (`<- name`), before the scene's first line runs. It records the scene's parameters, every store, every visit count and the turn of each place's last visit, the turn count, and where the random sequence stands. A value that equals its first value is not recorded, and the scene then starts with that first value; the seed is recorded whenever the run has drawn a random number.

- Starting in a scene is not arriving at it, whether you play from a line or from a save. Nor is a tunnel's return, or going to a branch or a label. A branch that starts at its own top has no played values.
- A scene the route passes on its way to the line you play from is not recorded. A scene the run enters after that line is, even when it shows no line of its own.
- When the run arrives at a scene again, the last arrival counts. It replaces everything played for that scene. Scenes the run does not arrive at keep what an earlier run brought.
- The values are kept when the run ends, however it ends, so a run you stop early keeps the scenes it reached.

Like starting values, played values are kept for you in this project, and are never written into the project's files. The value of an option or an alternator follows its line as you edit, and is dropped when you delete the line. A played value whose name is no longer in the script is ignored and not listed.

In the tab, a played row has a dotted bar in its margin and the word "played" at the end of its field. Hover over the field to read "The value your last run brought into this scene. A value you set takes priority." On a visit count, that begins with when the place was last visited: here "Visited 1 time, 1 turn before this scene." for `start`, and "Visited 1 time, on the turn this scene starts." for "Sit.", the option that led here. A played value of another type than its store's shows the same warning badge as one you set, and still applies.

While played values are in effect, the tab counts them with the values you set, and the line at its foot gives both: "0 set, 4 played, of 7 values". A row you set over a played value counts as set.

To forget played values:

- × on a played row, titled "Forget", forgets that one value. The row is then unset.
- "Forget played values", at the tab's foot, forgets every played value of this scene and leaves the values you set.
- "Reset all" clears the values you set and forgets the scene's played values.

× on a row you set over a played value is titled "Clear, and the played value applies again", and does that.

The turn count and the random sequence go on from the run:

- `count.turns()` on the scene's first line reads what the run read there, and `count.turns(-> place)` reads the turns since the run last visited the place. A visit count you set reads as visited on the turn before the scene starts.
- The first random result in the scene is the one the run got. The seed's row then says "Random results go on from where your last run was when it entered this scene. A seed you set restarts the sequence."

When a run's values could not be kept, the line at the tab's foot reads "Played values could not be saved.", and the preview goes on with the played values from before that run.

**Game preview follows played choices and values** turns played values off and on, with the played choices (see Played choices above).

## Saves

A save holds a moment of a Play: where the story stands, every value it holds and what is on screen. The Saves button in the player's toolbar opens the Saves menu. Saves are kept for you in this project, and are never written into the project's files.

- Save here, first in the menu, saves the game where it stands while you play, named after its scene and line, such as `interrogation, line 11`. A note over the game says what it was saved as and offers Rename. Save here is off while you preview, so the menu keeps its shape when Play starts or stops.
- Last run holds one save for each scene the last Play entered, such as `Entering interrogation`. Its values are the ones the scene was entered with, and Play from here resumes at the first line the scene shows. A scene that shows no line gets none. The next Play replaces them.
- Saved lists the saves you made with Save here.

Each row has Play from here, and a menu of Edit values, Rename and Delete. With no saves, the menu reads "No saves yet".

Play from here plays on from the save's line with what was on screen, with the save's own values and seed. Starting values, played values and pins do not apply to it.

Edit values shows the save's values in the menu's place: its stores, visits and seed, as the Starting values tab lists them, and under "Locals at line N" the locals and parameters of every call open where the save was made. A row is marked when its value differs from its first value, and the line at the foot counts them. A changed value is written into the save, which keeps its line and what was on screen. The back arrow or Escape returns to the list.

When the line a save was made on is deleted, the row says "Its line is gone" and Play from here is off. Its values can still be read and loaded, since they are kept by name.

Load a save, at the foot of the Starting values tab, replaces the scene's starting values with a save's: its stores, its visit counts and its seed, and the scene's parameters when the save was made in that scene. A value equal to its first value stays unset, unless its row has a played value: that row is set to the first value, so that the scene starts as the save had it. The save's own entry into the scene is not counted as a visit before it starts. The line at the tab's foot says how many values were loaded and from which save, with Undo to put back the values before. Neither changes a played value. Editing the save later leaves the scene's values as they are. With no saves, Load a save is off.

## An example

```sparkdown
store trust = 0
store clues = 0

scene interrogation
  INSPECTOR:
    Where were you at nine?
  choose
    * [Tell the truth.]
      trust += 2
    * [Show the photograph.]
      trust += 5
    * [Lie.]
      trust -= 1
  end
  if trust > 3 then
    INSPECTOR:
      I believe you.
    for i = 1, 40000 do
      clues += 1
    end
    You found {clues} clues.
  end
end
```

With the cursor on line 21, the button reads `interrogation (4 → 21)` with the scissors. The list shows the option the preview chose at line 10 as Auto, the loop on line 18 as Clipped, and Target line 21. Nothing is forced, because "Show the photograph." adds enough trust to pass the condition on line 15. The preview shows fewer clues than the game would, because it left the loop early.

With "Tell the truth." pinned, the preview takes it at line 8 and forces `trust > 3` true to reach line 21, so the list reads Pinned 8, Forced 15, Clipped 18. With "Lie." pinned, line 11 cannot be reached through the pin, since it is inside "Show the photograph.", so the preview takes that option and its entry says the pin was not followed.
