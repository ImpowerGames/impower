//! The functions Sparkdown adds for telling a story.
//!
//! `display` is how a story shows anything: the compiler writes each line of a script as a call of it with one display table, whose entries say what the line shows and how it ends. A beat hands that table on as it is, so whatever shows the beat reads the same entries.

use alloc::vec::Vec;

use spark_vm::LineEnd;
use spark_vm::heap::{Buffer, TableId};
use spark_vm::native::{Builtin, CountForm, Library, NativeContext, NativeFault};
use spark_vm::value::Value;

/// What a line that begins with `..` is warned of where no line before it can be joined.
const NOT_JOINED: &str = "This line begins with `..`, but the line shown before it does not end with `..`, so it does not join it.";

/// Holds each function of this module in `library`, under the name a program calls it by.
pub(crate) fn define(library: &mut Library) {
    library.define("count.choices", Builtin::new(count_choices));
    library.define("count.turns", Builtin::new(count_turns));
    library.define("count.visited", Builtin::new(count_visited));
    library.define("count.visits", Builtin::new(count_visits));
    library.define("display", Builtin::new(display).uncounted());
    library.define("__unjoined", Builtin::new(unjoined).uncounted());
}

/// `display(table)` shows a line: the table is shown with the line's beat, its `text` is the line's text, and the strings of its `tags` are the beat's tags. Where the table has `parts`, they are joined into its `text`, and a table among them that has a `tag` adds that to its `tags`.
///
/// The table says how the line ends by an entry that is true:
///
/// | Entry | The line |
/// | --- | --- |
/// | `continues` | joins the line before it, or is warned of where that line does not let it and no longer says that it `continues` |
/// | `open` | does not end, so whatever is shown next goes on with it |
/// | `glue` | offers its end to a line that `continues` |
/// | `caption` | holds its end for the menu that shows it |
/// | `extend` | ends, and the next line may still say that it `continues` |
///
/// A block of a definition is shown as a copy with every field it reads.
///
/// `display(...)` with anything else first shows a line of the text of its arguments, with a space between them. Where what the script writes is taken as a value, that text is added to it, and no line is shown.
fn display(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    if context.arguments() == 0 {
        context.end_line(LineEnd::Written);
        return Ok(0);
    }
    let table = match context.table(0) {
        Some(table) if context.is_block(table) => {
            let copy = context.copy_table(table)?;
            context.set(0, Value::Table(copy));
            copy
        }
        Some(table) => table,
        None => {
            let text = spaced(context)?;
            if context.is_capturing() {
                context.write(text)?;
                return Ok(0);
            }
            let table = context.new_table(0, 1)?;
            let key = context.string(b"text")?;
            context.raw_set(table, key, text)?;
            context.set(0, Value::Table(table));
            table
        }
    };
    let table = join_parts(context, table)?;
    let table = join_line(context, table)?;
    show_tags(context, table)?;
    context.show(table)?;
    if !says(context, table, b"open")? {
        let end = if says(context, table, b"glue")? {
            LineEnd::Offered
        } else if says(context, table, b"caption")? {
            LineEnd::Held
        } else if says(context, table, b"extend")? {
            LineEnd::Extended
        } else {
            LineEnd::Written
        };
        context.end_line(end);
    }
    Ok(0)
}

/// `count.choices()` returns how many choices the story has raised since one was last taken, those that a menu does not show among them.
#[expect(
    clippy::unnecessary_wraps,
    reason = "a library function returns a result, whether or not it can fail"
)]
fn count_choices(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let raised = context.choices();
    context.push(Value::Number(raised as f64));
    Ok(1)
}

/// `count.turns(place)` returns how many turns began since the story last visited the scene, the branch or the label, which is -1 for one it never visited, and `count.turns()` how many turns the story has begun.
///
/// The compiler writes a call of this function that names a place, and one of `count.visits` and `count.visited`, as an instruction of its own. The library holds the three for a script that reads `count` as a table, or that gives the name a table of its own later on.
fn count_turns(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let turns = match context.argument(0) {
        Some(place) => context.count_of(CountForm::TurnsSince, place)?,
        None => f64::from(context.turns()),
    };
    context.push(Value::Number(turns));
    Ok(1)
}

/// `count.visits(place)` returns how many times the story visited the scene, the branch or the label.
fn count_visits(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let visits = context.count_of(CountForm::Visits, context.value(0))?;
    context.push(Value::Number(visits));
    Ok(1)
}

/// `count.visited(place)` returns whether the story ever visited the scene, the branch or the label.
fn count_visited(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let visits = context.count_of(CountForm::Visited, context.value(0))?;
    context.push(Value::Bool(visits > 0.0));
    Ok(1)
}

/// `__unjoined()` warns that a line which begins with `..` joins no line, where the compiler has found that none can come before it.
fn unjoined(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    context.warn(NOT_JOINED.as_bytes())?;
    Ok(0)
}

/// The text of each argument with a space between them: story text where one of them is, and a string otherwise.
fn spaced(context: &mut NativeContext<'_>) -> Result<Value, NativeFault> {
    let given = context.arguments();
    let is_text = (0..given).any(|index| matches!(context.value(index), Value::Text(_)));
    for index in 0..given {
        let value = context.value(index);
        if !matches!(value, Value::Text(_)) {
            let text = context.text(value)?;
            context.set(index, text);
        }
    }
    let space = context.string(b" ")?;
    let mut texts = Vec::new();
    for index in 0..given {
        if index > 0 {
            texts.push(space);
        }
        texts.push(context.value(index));
    }
    if is_text {
        return context.story_text(&texts);
    }
    let mut joined = Buffer::default();
    for text in texts {
        joined.add(context.bytes(text).unwrap_or_default())?;
    }
    context.string(joined.bytes())
}

/// What `table` holds under the string `key`.
fn entry(
    context: &mut NativeContext<'_>,
    table: TableId,
    key: &[u8],
) -> Result<Value, NativeFault> {
    let key = context.string(key)?;
    Ok(context.raw_get(table, key))
}

/// Whether `table` holds true under the string `key`.
fn says(context: &mut NativeContext<'_>, table: TableId, key: &[u8]) -> Result<bool, NativeFault> {
    Ok(entry(context, table, key)? == Value::Bool(true))
}

/// The table to write to in the place of `table`: itself, or a copy where it is frozen, which stands in the call's first slot from then on.
fn writable(context: &mut NativeContext<'_>, table: TableId) -> Result<TableId, NativeFault> {
    if !context.is_frozen(table) {
        return Ok(table);
    }
    let copy = context.copy_table(table)?;
    context.set(0, Value::Table(copy));
    Ok(copy)
}

/// The values of `table`, in the order of their keys as numbers. A value whose key reads as no number comes after them.
fn in_order(context: &mut NativeContext<'_>, table: TableId) -> Vec<Value> {
    let entries = context.entries(table).into_iter();
    let mut entries: Vec<(f64, Value)> = entries
        .map(|(key, value)| (context.number(key).unwrap_or(f64::NAN), value))
        .collect();
    entries.sort_by(|(left, _), (right, _)| left.total_cmp(right));
    entries.into_iter().map(|(_, value)| value).collect()
}

/// Joins the `parts` of `table` into its `text`, and the tags among them into its `tags`, and gives the table that holds them. A table with no `parts` is given back as it is.
fn join_parts(context: &mut NativeContext<'_>, table: TableId) -> Result<TableId, NativeFault> {
    let Value::Table(parts) = entry(context, table, b"parts")? else {
        return Ok(table);
    };
    let parts = in_order(context, parts);
    let mut tags = Vec::new();
    for part in &parts {
        if let Value::Table(part) = part {
            let tag = entry(context, *part, b"tag")?;
            if context.bytes(tag).is_some() {
                tags.push(tag);
            }
        }
    }
    let table = writable(context, table)?;
    let text = context.story_text(&parts)?;
    let key = context.string(b"text")?;
    context.join(table, key, text)?;
    if !tags.is_empty() {
        let listed = context.new_table(tags.len(), 0)?;
        for (tag, place) in tags.into_iter().zip(1_u32..) {
            context.raw_set(listed, Value::Number(f64::from(place)), tag)?;
        }
        let key = context.string(b"tags")?;
        context.join(table, key, Value::Table(listed))?;
    }
    Ok(table)
}

/// Joins the line that `table` shows to the line before it where the table says that it `continues`, and gives the table to show. Where it joins none, the script is warned and the table shown says nothing of it.
fn join_line(context: &mut NativeContext<'_>, table: TableId) -> Result<TableId, NativeFault> {
    if !says(context, table, b"continues")? || context.join_line() {
        return Ok(table);
    }
    context.warn(NOT_JOINED.as_bytes())?;
    let table = writable(context, table)?;
    let key = context.string(b"continues")?;
    context.join(table, key, Value::Nil)?;
    Ok(table)
}

/// Writes the strings among the `tags` of `table` as the beat's tags.
fn show_tags(context: &mut NativeContext<'_>, table: TableId) -> Result<(), NativeFault> {
    if let Value::Table(tags) = entry(context, table, b"tags")? {
        for tag in in_order(context, tags) {
            context.show_tag(tag)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use alloc::string::{String, ToString};
    use alloc::sync::Arc;
    use alloc::vec::Vec;

    use spark_corpus::{Code, CorpusHost, Packed};
    use spark_program::Program;
    use spark_vm::native::{Builtin, NativeContext, NativeFault};
    use spark_vm::{
        Beat, RunOptions, Severity, Stop, StoryPart, SurfaceValue, Tracking, Vm, VmOptions,
    };

    use super::NOT_JOINED;

    fn freeze(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        if let Some(table) = context.table(0) {
            context.freeze(table);
        }
        Ok(0)
    }

    /// The code that makes a display table of `text` whose entries `says` are each true.
    fn table(text: &str, says: &[&str]) -> Vec<Code> {
        let mut code = Vec::from([Code::str("text"), Code::StoryText(text.into())]);
        for entry in says {
            code.extend([Code::str(entry), Code::True]);
        }
        let pairs = u32::try_from(says.len() + 1).unwrap();
        code.push(Code::MakeTable { pairs });
        code
    }

    fn shown(text: &str, says: &[&str]) -> Vec<Code> {
        let mut code = table(text, says);
        code.push(Code::run_std("display", 1));
        code
    }

    /// A VM of a story of one scene, whose code is `code`.
    fn vm(code: &[Vec<Code>]) -> Vm<CorpusHost> {
        let mut code = code.concat();
        code.push(Code::Done);
        let program = Program::from_bytes(&Packed::of_scene(&code).pack()).unwrap();
        let mut library = crate::library();
        library.define("freeze", Builtin::new(freeze));
        let made = Vm::new(
            Arc::new(program),
            Arc::new(library),
            CorpusHost::new(),
            VmOptions::default(),
        );
        made.unwrap().0
    }

    /// Each beat of the story `vm` plays, the one it leaves at its end last, and what it was warned of.
    fn played(vm: &mut Vm<CorpusHost>) -> (Vec<Beat>, Vec<String>) {
        let mut beats = Vec::new();
        let mut warned = Vec::new();
        loop {
            let ran = vm.run(&RunOptions::default());
            for raised in ran.diagnostics {
                assert_eq!(raised.severity, Severity::Warning);
                assert!(raised.address.is_some());
                warned.push(raised.message);
            }
            match ran.stop {
                Stop::Beat { beat } => beats.push(beat),
                Stop::Ended { last, .. } => {
                    beats.extend(last);
                    return (beats, warned);
                }
                other @ (Stop::Choices { .. }
                | Stop::Chose { .. }
                | Stop::StepLimit
                | Stop::DepthLimit
                | Stop::Breakpoint
                | Stop::Decision { .. }
                | Stop::Left { .. }) => {
                    panic!("{other:?}")
                }
            }
        }
    }

    fn texts(beats: &[Beat]) -> Vec<String> {
        let text = |beat: &Beat| {
            let parts = beat.parts.iter().map(|part| {
                let StoryPart::Text { text } = part else {
                    panic!("{part:?}");
                };
                String::from_utf8(text.to_vec()).unwrap()
            });
            parts.collect()
        };
        beats.iter().map(text).collect()
    }

    /// The text of each beat, and how many lines were warned that they join none.
    fn lines(code: &[Vec<Code>]) -> (Vec<String>, usize) {
        let (beats, warned) = played(&mut vm(code));
        assert!(warned.iter().all(|warning| warning == NOT_JOINED));
        (texts(&beats), warned.len())
    }

    fn expected(texts: &[&str], warned: usize) -> (Vec<String>, usize) {
        (texts.iter().map(ToString::to_string).collect(), warned)
    }

    #[test]
    fn a_line_ends_as_its_table_says() {
        let after = |says: &[&str], next: &[&str]| lines(&[shown("a", says), shown("b", next)]);
        let apart = |warned| expected(&["a\n", "b\n"], warned);
        let joined = expected(&["ab\n"], 0);

        assert_eq!(after(&[], &[]), apart(0));
        assert_eq!(after(&[], &["continues"]), apart(1));
        assert_eq!(after(&["open"], &[]), joined);
        assert_eq!(after(&["open"], &["continues"]), joined);
        assert_eq!(after(&["glue"], &[]), apart(0));
        assert_eq!(after(&["glue"], &["continues"]), joined);
        assert_eq!(after(&["caption"], &[]), apart(0));
        assert_eq!(after(&["caption"], &["continues"]), apart(1));
        assert_eq!(after(&["extend"], &["continues"]), apart(0));
        assert_eq!(lines(&[shown("a", &["glue"])]), expected(&["a"], 0));
    }

    #[test]
    fn a_line_that_joins_none_no_longer_says_that_it_continues_and_a_frozen_table_stays_as_it_is() {
        let says = |table: &SurfaceValue| {
            let SurfaceValue::Map(entries) = table else {
                panic!("{table:?}");
            };
            entries.iter().any(|(key, _)| **key == *b"continues")
        };
        for frozen in [false, true] {
            let mut code = table("a", &["continues"]);
            code.push(Code::set("line"));
            if frozen {
                code.extend([Code::get("line"), Code::run_std("freeze", 1)]);
            }
            code.extend([Code::get("line"), Code::run_std("display", 1)]);
            let mut vm = vm(&[code]);

            let (beats, warned) = played(&mut vm);

            assert_eq!(warned, [NOT_JOINED]);
            assert!(!says(&beats[0].display[0]), "frozen: {frozen}");
            assert_eq!(says(&vm.global("line").unwrap()), frozen);
        }
    }

    #[test]
    fn the_parts_of_a_table_are_its_text_and_the_tags_among_them_its_tags() {
        let code = [
            Code::str("parts"),
            Code::Int(3),
            Code::str(r"\*c"),
            Code::Int(1),
            Code::StoryText(r"a\* ".into()),
            Code::Int(2),
            Code::str("tag"),
            Code::str("loud"),
            Code::MakeTable { pairs: 1 },
            Code::MakeTable { pairs: 3 },
            Code::MakeTable { pairs: 1 },
            Code::run_std("display", 1),
        ];

        let (beats, _) = played(&mut vm(&[code.to_vec()]));

        assert_eq!(texts(&beats), ["a* \\*c\n"]);
        assert_eq!(beats[0].tags, [b"loud"[..].into()]);
        let SurfaceValue::Map(entries) = &beats[0].display[0] else {
            panic!("a table")
        };
        let keys: Vec<_> = entries.iter().map(|(key, _)| &**key).collect();
        assert_eq!(keys, [&b"parts"[..], b"text", b"tags"]);
    }

    #[test]
    fn the_line_joined_in_a_shown_table_is_a_write_of_the_story_s_and_no_change() {
        let joined = [
            Code::str("continues"),
            Code::True,
            Code::str("parts"),
            Code::Int(1),
            Code::StoryText("a".into()),
            Code::Int(2),
            Code::str("tag"),
            Code::str("loud"),
            Code::MakeTable { pairs: 1 },
            Code::MakeTable { pairs: 2 },
            Code::MakeTable { pairs: 2 },
            Code::run_std("display", 1),
        ];
        let written = [Code::str("b"), Code::run_std("display", 1)];
        let mut vm = vm(&[joined.to_vec(), written.to_vec()]);
        vm.track_changes(Tracking::On);
        vm.track_writes(Tracking::On);

        let (beats, warned) = played(&mut vm);

        assert_eq!(texts(&beats), ["a\n", "b\n"]);
        assert_eq!(warned, [NOT_JOINED]);
        assert_eq!(vm.take_changes().tables, []);
        assert_eq!(vm.take_write_summary().tables.len(), 1);
    }

    #[test]
    fn the_strings_of_a_table_s_tags_are_the_beat_s_in_the_order_of_their_keys() {
        let code = [
            Code::str("tags"),
            Code::Int(9),
            Code::str("last"),
            Code::Int(1),
            Code::str("first"),
            Code::Int(2),
            Code::True,
            Code::MakeTable { pairs: 3 },
            Code::MakeTable { pairs: 1 },
            Code::run_std("display", 1),
        ];

        let (beats, _) = played(&mut vm(&[code.to_vec()]));

        assert_eq!(beats[0].tags, [b"first"[..].into(), b"last"[..].into()]);
    }

    #[test]
    fn a_line_the_compiler_found_to_join_none_is_warned_of() {
        let code = Vec::from([Code::run_std("__unjoined", 0)]);

        assert_eq!(lines(&[code, shown("a", &[])]), expected(&["a\n"], 1));
    }
}
