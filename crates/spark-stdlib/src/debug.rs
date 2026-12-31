// Copyright (c) 2019-2025 Roblox Corporation
// Copyright (c) 1994–2019 Lua.org, PUC-Rio.
// The functions follow VM/src/ldblib.cpp of Luau, under the MIT licence in crates/spark-vm/LICENSE-LUAU.txt.

//! Luau's `debug` library: what the calls that are running are, and where they stand.
//!
//! A level counts the calls from the newest, as `error` counts them: 0 is the function of this library itself, 1 what called it, and so on down to the story's own flow, which is a call like any other here and has the name of the scene or the branch it is in. The two functions under `debug.console` are Sparkdown's own, and ask the host for the player's console.

use core::fmt::Write;

use spark_vm::Console;
use spark_vm::heap::{Buffer, NoMemory};
use spark_vm::native::{Builtin, Described, Library, NativeContext, NativeFault, RunsAs, Source};
use spark_vm::value::Value;

use crate::arguments;

/// The source of a function of the library, as Luau names that of a function written in C.
const LIBRARY_SOURCE: &[u8] = b"[C]";

/// Holds each function of this module in `library`, under the name a program calls it by.
pub(crate) fn define(library: &mut Library) {
    library.define("debug.console.close", Builtin::new(close_console));
    library.define("debug.console.open", Builtin::new(open_console));
    library.define("debug.info", Builtin::new(info));
    library.define("debug.traceback", Builtin::new(traceback));
}

/// `debug.console.open()` asks the host to open the player's console.
#[expect(
    clippy::unnecessary_wraps,
    reason = "a library function returns a result, whether or not it can fail"
)]
fn open_console(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    context.toggle_console(Console::Open);
    Ok(0)
}

/// `debug.console.close()` asks the host to close the player's console.
#[expect(
    clippy::unnecessary_wraps,
    reason = "a library function returns a result, whether or not it can fail"
)]
fn close_console(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    context.toggle_console(Console::Closed);
    Ok(0)
}

/// `debug.traceback(message, level)` returns a line for each call of the script that is running, the newest first, from the one that `level`, or 1, counts to: the script and the line the call stands at, and the function's name, or the word `scene` and the name of the scene or the branch for the story's own flow. The message, where it is given, is the first line. A function of the library has no line.
fn traceback(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let message = context.argument(0).filter(|message| !message.is_nil());
    let mut trace = Buffer::default();
    if message.is_some() {
        trace.add(&arguments::string(context, 0)?)?;
        trace.add(b"\n")?;
    }
    let level = arguments::integer_or(context, 1, 1)?;
    let level = usize::try_from(level)
        .map_err(|_| arguments::refused(context, 1, "level can't be negative"))?;
    let calls = (level..).map_while(|level| context.described_call(level));
    for call in calls {
        let (source, kind) = match &call.runs {
            RunsAs::Library => continue,
            RunsAs::Function(source) => (source, "function"),
            RunsAs::Flow(source) => (source, "scene"),
        };
        trace.add(&source.script)?;
        write!(trace, ":{}", source.line).map_err(|_| NoMemory)?;
        if let Some(name) = &call.name {
            write!(trace, " {kind} ").map_err(|_| NoMemory)?;
            trace.add(name)?;
        }
        trace.add(b"\n")?;
    }
    let trace = context.string(trace.bytes())?;
    context.push(trace);
    Ok(1)
}

/// `debug.info(functionOrLevel, options)` returns what each letter of `options` asks of the function, or of the call that the level counts to, in order:
///
/// | Letter | What it gives |
/// | --- | --- |
/// | `s` | the name of the script, or `[C]` for a function of the library |
/// | `l` | the line the call stands at, or the one the function begins at, and -1 for a function of the library |
/// | `n` | the function's name, or the empty string where it has none |
/// | `f` | the function itself, which is nil for the story's own flow |
/// | `a` | how many parameters the function has, and whether it takes a `...` |
///
/// It returns nothing for a level past the last call. Any other letter, and one that stands twice, raises an error.
fn info(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let given = context.value(0);
    let level = context.number(given).map(|level| level as i32);
    let is_function = context.type_name(given) == "function";
    let described = match level.map(usize::try_from) {
        Some(Ok(level)) => {
            arguments::string(context, 1)?;
            context.described_call(level)
        }
        Some(Err(_)) => {
            return Err(arguments::refused(context, 0, "level can't be negative"));
        }
        None if is_function => {
            arguments::string(context, 1)?;
            context.described(given)
        }
        None => return Err(arguments::refused(context, 0, "function or level expected")),
    };
    let Some(described) = described else {
        return Ok(0);
    };
    let options = Buffer::of(&arguments::string(context, 1)?)?;
    let options = options.bytes();
    let floor = context.slots();
    for (place, option) in options.iter().enumerate() {
        let earlier = options.get(..place).unwrap_or_default();
        if option.is_ascii_lowercase() && earlier.contains(option) {
            return Err(arguments::refused(context, 1, "duplicate option"));
        }
        answer(context, &described, *option)?;
    }
    Ok(context.slots().saturating_sub(floor))
}

/// Pushes what the letter `option` of `debug.info` asks of `described`.
fn answer(
    context: &mut NativeContext<'_>,
    described: &Described,
    option: u8,
) -> Result<(), NativeFault> {
    let source = match &described.runs {
        RunsAs::Library => None,
        RunsAs::Function(source) | RunsAs::Flow(source) => Some(source),
    };
    match option {
        b's' => {
            let script = source.map_or(LIBRARY_SOURCE, |source: &Source| &source.script);
            let script = context.string(script)?;
            context.push(script);
        }
        b'l' => {
            let line = source.map_or(-1, |source| source.line);
            context.push(Value::Number(line as f64));
        }
        b'n' => {
            let name = context.string(described.name.as_deref().unwrap_or_default())?;
            context.push(name);
        }
        b'f' => {
            context.push(described.function);
        }
        b'a' => {
            context.push(Value::Number(described.parameters as f64));
            context.push(Value::Bool(described.variadic));
        }
        _ => return Err(arguments::refused(context, 1, "invalid option")),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use alloc::string::String;
    use alloc::sync::Arc;
    use alloc::vec::Vec;

    use spark_corpus::{Code, Function, Packed};
    use spark_program::{Address, Program};
    use spark_vm::{Console, Diagnostic, Host, LogLevel, SurfaceValue, Vm, VmOptions};

    use crate::fixture::{number, returned, text};

    /// What `debug.info` gives for `options` of what `asked` pushes, in a function that a protected call calls.
    fn info(asked: Code, options: &str) -> Result<Vec<SurfaceValue>, String> {
        let asks = Function::named("asks").parameters(&["a", "b"]).body(&[
            asked,
            Code::str(options),
            Code::call_std("debug.info", 2),
            Code::Return,
        ]);
        let code = [Code::get("asks"), Code::call_std("pcall", 1), Code::Return];
        returned(&[asks], &code).map(|values| values.get(1..).unwrap_or_default().to_vec())
    }

    #[test]
    fn a_level_counts_the_calls_from_the_function_that_asks() {
        assert_eq!(
            info(Code::Int(0), "nsl").unwrap(),
            [text("info"), text("[C]"), number(-1.0)]
        );
        assert_eq!(info(Code::Int(1), "n").unwrap(), [text("asks")]);
        assert_eq!(
            info(Code::Int(2), "na").unwrap(),
            [text("pcall"), number(0.0), SurfaceValue::Bool(true)]
        );
        assert_eq!(info(Code::Int(3), "n").unwrap(), [text("main")]);
        assert_eq!(info(Code::Int(99), "n").unwrap(), []);
    }

    #[test]
    fn a_function_stands_in_the_place_of_a_level() {
        let two = [number(2.0), SurfaceValue::Bool(false)];

        assert_eq!(info(Code::get("asks"), "a").unwrap(), two);
        assert_eq!(
            info(Code::get("math.sqrt"), "ns").unwrap(),
            [text("sqrt"), text("[C]")]
        );
    }

    /// A host that keeps what the script asks of the console.
    #[derive(Debug, Default)]
    struct Player(Vec<Console>);

    impl Host for Player {
        fn log(&mut self, _: LogLevel, _: &str, _: Option<Address>, _: &[Diagnostic]) {}

        fn unix_time(&mut self) -> f64 {
            0.0
        }

        fn clock(&mut self) -> f64 {
            0.0
        }

        fn local_offset(&mut self, _: f64) -> i32 {
            0
        }

        fn toggle_console(&mut self, console: Console) {
            self.0.push(console);
        }

        fn progress(&mut self, _: Option<Address>) {}
    }

    #[test]
    fn the_console_is_asked_of_the_host() {
        let mut story = Packed::new();
        story.function(Function::named("main").body(&[
            Code::run_std("debug.console.open", 0),
            Code::run_std("debug.console.close", 0),
            Code::Nil,
            Code::Return,
        ]));
        let program = Arc::new(Program::from_bytes(&story.pack()).unwrap());
        let library = Arc::new(crate::library());
        let made = Vm::new(program, library, Player::default(), VmOptions::default());
        let mut vm = made.unwrap().0;

        vm.call("main", &[]).unwrap();

        assert_eq!(vm.host_mut().0, [Console::Open, Console::Closed]);
    }
}
