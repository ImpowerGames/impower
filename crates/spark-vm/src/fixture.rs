//! A host, library functions and programs that the test modules of this crate share.
//!
//! The library functions stand in for the ones a script would call: each is the least that a test of the VM needs of it, written against [`NativeContext`] as a library's own are.

extern crate std;

use alloc::string::{String, ToString};
use alloc::sync::Arc;
use alloc::vec::Vec;
use core::cell::Cell;

use spark_corpus::{Body, BodyKind, Code, Function, Packed, Statement};
use spark_program::{Address, Instruction, Program};

use crate::error::{CallError, Diagnostic};
use crate::heap::TableId;
use crate::host::{Console, Host, LogLevel};
use crate::native::{Builtin, Library, NativeContext, NativeFault, Protected, ScriptError};
use crate::value::{SurfaceValue, Value};
use crate::vm::{Declared, RunOptions, Stop, Vm, VmOptions};

/// A line that a host was told the script printed: its text, the instruction that printed it and the messages of the warnings before it.
pub(crate) type Printed = (String, Option<Address>, Vec<String>);

/// A host that answers with zeros and keeps each address it is told the VM is at, and each line it is told the script printed.
#[derive(Debug, Default)]
pub(crate) struct Silent {
    /// The address of each progress call, in order.
    pub(crate) progress: Vec<Option<Address>>,
    /// Each line the script printed, in order.
    pub(crate) printed: Vec<Printed>,
    /// What the script asked of the player's console, in order.
    pub(crate) consoles: Vec<Console>,
}

impl Host for Silent {
    fn log(
        &mut self,
        _level: LogLevel,
        text: &str,
        at: Option<Address>,
        warned_before: &[Diagnostic],
    ) {
        let warned = warned_before.iter();
        let warned = warned.map(|warning| warning.message.clone()).collect();
        self.printed.push((text.to_string(), at, warned));
    }

    fn unix_time(&mut self) -> f64 {
        0.0
    }

    fn clock(&mut self) -> f64 {
        0.0
    }

    fn local_offset(&mut self, _unix_time: f64) -> i32 {
        0
    }

    fn toggle_console(&mut self, console: Console) {
        self.consoles.push(console);
    }

    fn progress(&mut self, at: Option<Address>) {
        self.progress.push(at);
    }
}

/// `pcall(f, ...)`: calls `f` with the other arguments, and returns true and what it returned, or false and what it raised.
pub(crate) fn pcall(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let Some(arguments) = context.arguments().checked_sub(1) else {
        return Err(context.error("missing argument #1"));
    };
    let returned = match context.call_protected(arguments)? {
        Protected::Returned(returned) => {
            context.insert(0, Value::Bool(true));
            returned
        }
        Protected::Raised => {
            context.insert(0, Value::Bool(false));
            1
        }
    };
    Ok(returned + 1)
}

/// `error(value)`: raises `value`, a string as a message and anything else as itself.
pub(crate) fn error(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let raised = context.value(0);
    let message = context
        .bytes(raised)
        .map(|bytes| String::from_utf8_lossy(bytes).into_owned());
    Err(match message {
        Some(message) => context.error(message),
        None => NativeFault::ScriptError(ScriptError::value(raised)),
    })
}

/// `assert(value, message)`: returns its arguments when `value` is true, and raises `message` otherwise.
pub(crate) fn assert(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    if !matches!(context.value(0), Value::Nil | Value::Bool(false)) {
        return Ok(context.arguments());
    }
    let message = context.value(1);
    let message = context.bytes(message).map_or_else(
        || "assertion failed!".to_string(),
        |bytes| String::from_utf8_lossy(bytes).into_owned(),
    );
    Err(context.error(message))
}

/// `select(n, ...)`: returns the arguments from the one numbered `n` on, or how many there are for `"#"`.
pub(crate) fn select(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let first = context.value(0);
    let rest = context.arguments().saturating_sub(1);
    if context.bytes(first) == Some(b"#") {
        context.push(Value::Number(rest as f64));
        return Ok(1);
    }
    let from = context.number(first).unwrap_or(1.0).max(1.0) as usize;
    Ok(rest.saturating_sub(from - 1))
}

/// `setmetatable(table, metatable)`: gives the table the metatable and returns the table.
pub(crate) fn setmetatable(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let Some(table) = context.table(0) else {
        return Err(context.error("invalid argument #1 to 'setmetatable' (table expected)"));
    };
    context.set_metatable(table, context.table(1))?;
    context.truncate(1);
    Ok(1)
}

/// `getmetatable(value)`: returns the value's metatable, or nil.
pub(crate) fn getmetatable(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let metatable = context.metatable(context.value(0));
    context.push(metatable.map_or(Value::Nil, Value::Table));
    Ok(1)
}

/// `newproxy()`: returns a userdata with a metatable of its own.
pub(crate) fn newproxy(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let metatable = context.new_table(0, 0)?;
    context.push(Value::Table(metatable));
    let proxy = context.new_userdata(Some(metatable));
    context.push(proxy);
    Ok(1)
}

/// `type(value)`: returns what Luau calls the value's type.
pub(crate) fn type_of(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let name = context.type_name(context.value(0));
    let name = context.string(name.as_bytes())?;
    context.push(name);
    Ok(1)
}

/// `freeze(table)`: freezes the table and returns it.
pub(crate) fn freeze(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let Some(table) = context.table(0) else {
        return Err(context.error("invalid argument #1 to 'freeze' (table expected)"));
    };
    context.freeze(table);
    context.truncate(1);
    Ok(1)
}

std::thread_local! {
    /// The table that `watch` was last given on this thread, which the thread holds no reference to.
    static WATCHED: Cell<Option<TableId>> = const { Cell::new(None) };
}

/// `watch(table)`: remembers the table without keeping it alive, for `watched` to ask after. The table holds a value under the key 1.
pub(crate) fn watch(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    WATCHED.set(context.table(0));
    Ok(0)
}

/// `watched()`: whether the heap still holds the table that `watch` remembered.
pub(crate) fn watched(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let held = WATCHED.get().is_some_and(|table| {
        let first = context.raw_get(table, Value::Number(1.0));
        !first.is_nil()
    });
    context.push(Value::Bool(held));
    Ok(1)
}

/// `churn()`: makes enough tables that nothing holds for the heap to ask for a collection.
pub(crate) fn churn(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    for _ in 0..4 {
        context.new_table(4096, 0)?;
    }
    Ok(0)
}

/// `holding(function)`: makes a table, gives it to `watch`, keeps it in a slot while it calls the function, and returns what the function returned.
pub(crate) fn holding(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let table = context.new_table(1, 0)?;
    context.push(Value::Table(table));
    context.raw_set(table, Value::Number(1.0), Value::Bool(true))?;
    WATCHED.set(Some(table));
    context.push(context.value(0));
    context.call(0)
}

/// `handles(function, handler)`: calls the function, and returns what it returned, or what the handler returned for the error it raised.
pub(crate) fn handles(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let handler = context.pop();
    context.call_handled(0, handler)?;
    Ok(1)
}

/// `draw()`: returns the next draw of the story's random generator.
pub(crate) fn draw(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let drawn = f64::from(context.draw());
    context.push(Value::Number(drawn));
    Ok(1)
}

/// The library the tests of this crate link their programs against.
pub(crate) fn library() -> Library {
    let mut library = Library::new();
    library.define("watch", Builtin::new(watch));
    library.define("watched", Builtin::new(watched));
    library.define("churn", Builtin::new(churn));
    library.define("holding", Builtin::new(holding));
    library.define("freeze", Builtin::new(freeze));
    library.define("pcall", Builtin::new(pcall));
    library.define("handles", Builtin::new(handles));
    library.define("draw", Builtin::new(draw));
    library.define("error", Builtin::new(error));
    library.define("assert", Builtin::new(assert));
    library.define("select", Builtin::new(select));
    library.define("setmetatable", Builtin::new(setmetatable));
    library.define("getmetatable", Builtin::new(getmetatable));
    library.define("newproxy", Builtin::new(newproxy));
    library.define("type", Builtin::new(type_of));
    library
}

/// A VM of `story`, linked against `library`.
pub(crate) fn vm_with(story: &Packed, library: Library) -> Vm<Silent> {
    let program = Arc::new(Program::from_bytes(&story.pack()).unwrap());
    let options = VmOptions::default();
    Vm::new(program, Arc::new(library), Silent::default(), options)
        .unwrap()
        .0
}

/// A VM of `story`, linked against the tests' library, and what its declarations raised and decided.
pub(crate) fn declared(story: &Packed) -> (Vm<Silent>, Declared) {
    let program = Arc::new(Program::from_bytes(&story.pack()).unwrap());
    let options = VmOptions::default();
    Vm::new(program, Arc::new(library()), Silent::default(), options).unwrap()
}

/// A VM of `story`, linked against the tests' library.
pub(crate) fn vm(story: &Packed) -> Vm<Silent> {
    vm_with(story, library())
}

/// The program of the functions `functions`.
pub(crate) fn story(functions: &[Function]) -> Packed {
    let mut story = Packed::new();
    for function in functions {
        story.function(function.clone());
    }
    story
}

/// The function `main`, with no parameter, whose body is one statement of `code`.
pub(crate) fn main(code: &[Code]) -> Function {
    Function::named("main").body(code)
}

/// What a call of the function `name` of `vm` returned, or the message of the error it raised.
pub(crate) fn called(vm: &mut Vm<Silent>, name: &str) -> Result<Vec<SurfaceValue>, String> {
    match vm.call(name, &[]) {
        Ok(called) => Ok(called.values),
        Err(CallError::Raised { diagnostics, .. }) => Err(diagnostics
            .last()
            .map(|raised| raised.message.clone())
            .unwrap_or_default()),
        Err(error @ (CallError::UnknownFunction | CallError::Paused)) => Err(error.to_string()),
    }
}

/// What the function `main` returns when its body is one statement of `code`, or the message of the error it raises.
pub(crate) fn evaluate(code: &[Code]) -> Result<Vec<SurfaceValue>, String> {
    called(&mut vm(&story(&[main(code)])), "main")
}

/// What the function `main` returns when its body is one statement of `code` and the program holds `functions` beside it, or the message of the error it raises.
pub(crate) fn evaluate_beside(
    functions: &[Function],
    code: &[Code],
) -> Result<Vec<SurfaceValue>, String> {
    let mut all = functions.to_vec();
    all.push(main(code));
    called(&mut vm(&story(&all)), "main")
}

/// What the function `main` returns when its body is `statements`, or the message of the error it raises.
pub(crate) fn evaluate_statements(statements: &[Statement]) -> Result<Vec<SurfaceValue>, String> {
    let main = Function::named("main").statements(statements);
    called(&mut vm(&story(&[main])), "main")
}

/// The address of the first instruction of `vm`'s program that `is` holds for.
pub(crate) fn address_where(vm: &Vm<Silent>, is: impl Fn(&Instruction) -> bool) -> Address {
    let mut chunks = vm.program().chunks();
    let found = chunks.find_map(|chunk| {
        let index = chunk.code().iter().position(&is)?;
        Some(chunk.address(u32::try_from(index).unwrap()))
    });
    found.unwrap()
}

/// What a script catches for an error that says `message` and that the instruction at `address` of `vm`'s program raised: the message after the script and the line of the instruction.
pub(crate) fn caught_at(vm: &Vm<Silent>, address: Address, message: &str) -> SurfaceValue {
    let line = vm.program().location_of(address).unwrap().start_line + 1;
    text(&alloc::format!("main:{line}: {message}"))
}

/// A number as a call returns it.
pub(crate) fn number(number: f64) -> SurfaceValue {
    SurfaceValue::Number(number)
}

/// A string as a call returns it.
pub(crate) fn text(text: &str) -> SurfaceValue {
    SurfaceValue::String(text.as_bytes().into())
}

/// The statement `local <name> = function(<parameters>) <body> end`, for a function that captures the locals `captures` of the function it is written in. `symbol` is the function's symbol, whose name begins with a zero byte as an anonymous symbol's does.
pub(crate) fn local_function(
    name: &str,
    symbol: &str,
    parameters: &[&str],
    captures: &[&str],
    body: &[Code],
) -> Statement {
    let mut code = Vec::from([Code::sym(symbol)]);
    code.extend(captures.iter().map(|name| Code::var_ptr(name)));
    code.push(Code::MakeClosure {
        captures: u32::try_from(captures.len()).unwrap(),
        arity: u16::try_from(parameters.len()).unwrap(),
    });
    code.push(Code::local(name));
    let entry = u32::try_from(code.len() + 1).unwrap();
    let bound = u32::try_from(parameters.len() + captures.len()).unwrap();
    code.push(Code::Jump {
        to: entry + bound + 3,
    });
    code.extend(parameters.iter().rev().map(|name| Code::local(name)));
    code.extend(captures.iter().rev().map(|name| Code::local(name)));
    code.extend([Code::EnterBlock(0), Code::Void, Code::Return]);
    Statement::new(&code).export(symbol, entry).block(Body::new(
        BodyKind::Function,
        body,
        entry + bound + 1,
    ))
}

/// Runs `vm` with no limit and gives why it stopped.
pub(crate) fn run(vm: &mut Vm<Silent>) -> Stop {
    vm.run(&RunOptions::default()).stop
}

/// The statements that make the local `t` a table whose metatable holds, under each key of `handlers`, a function of the parameters and the body given with the key.
pub(crate) fn table_with_metatable(handlers: &[(&str, &[&str], &[Code])]) -> Vec<Statement> {
    let mut statements = Vec::new();
    let mut metatable = Vec::new();
    for (index, (key, parameters, body)) in handlers.iter().enumerate() {
        let name = alloc::format!("handler{index}");
        let symbol = alloc::format!("\0handler{index}");
        statements.push(local_function(&name, &symbol, parameters, &[], body));
        metatable.extend([Code::str(key), Code::get(&name)]);
    }
    let mut code = Vec::from([Code::MakeTable { pairs: 0 }]);
    code.extend(metatable);
    code.extend([
        Code::MakeTable {
            pairs: u32::try_from(handlers.len()).unwrap(),
        },
        Code::call_std("setmetatable", 2),
        Code::local("t"),
    ]);
    statements.push(Statement::new(&code));
    statements
}
