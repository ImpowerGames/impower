//! Programs packed from instructions, for a test of one instruction at a time.
//!
//! A [`Packed`] is a program a test writes out: scenes with their branches, functions and declarations, each a list of [`Statement`]s, and each statement a list of [`Code`], which is an instruction that names what it uses by its content. [`Packed::pack`] gives the bytes of the packed program, as `docs/engine/binary-program.md` lays one out, and the program's reader takes them as it takes any other. So a test of an instruction holds the instruction, the few around it that it needs, and nothing a compiler would add.
//!
//! The packer writes what it is given. It checks nothing a reader checks, so a test of what a VM does with a program no compiler writes can pack that program too, and [`Code::Raw`] writes any two words.

use alloc::collections::BTreeMap;
use core::hash::{Hash as _, Hasher as _};
use std::hash::DefaultHasher;

use spark_program::{
    CallResult, CalleePlace, CaptureForm, CountForm, Decision, DivertArguments, IntrinsicOp, Keep,
    LeaveTo, NativeForm, ReceiverPlace, Truth,
};

/// The version of the packed program this module writes.
const VERSION: u32 = 7;

/// The name of the scene a story begins in.
const START: &str = "start";

/// The uri of the one script a packed program is written in.
const SCRIPT: &[u8] = b"inmemory:///main.sd";

/// How a [`Code::SetVar`] writes its variable.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Write {
    /// To the variable the name reads, or to the global of the name where the function has no such local.
    Assign,
    /// To a local it declares.
    Local,
    /// To a global it declares.
    Global,
    /// To the local it declares for a function's `...`, which keeps every value it is given.
    Varargs,
    /// To the variable the name reads, keeping every value it is given: the flags of a write to `...` without the one that declares, which no compiler writes.
    Every,
}

/// A mark among the parts of a line. A tag and a directive are written out as the JSON text the compiler writes of each.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LineMark {
    /// A tag.
    Tag(String),
    /// A directive.
    Directive(String),
    /// Raw text.
    Raw(String),
    /// The edge where a printed value begins.
    ValueOpen,
    /// The edge where a printed value ends.
    ValueClose,
    /// A directive whose text is what is written up to the edge that closes it.
    DirectiveOpen(String),
    /// The edge where a directive's text ends.
    DirectiveClose,
}

/// One thing the form of a [`Code::Choice`] says of the choice.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ChoiceMark {
    /// It pops the text that its line shows once it is taken.
    Start,
    /// It pops text that only the menu shows, before the other.
    ChoiceOnly,
    /// It is taken by itself where nothing else was raised, and never shown.
    Fallback,
    /// It is raised until it is taken, which the instruction it goes on at counts.
    Once,
}

/// One instruction as a test writes it. A string, a number and a symbol are written out where a packed instruction holds their index, and a jump names the instruction of its statement that it lands on, counted from 0.
#[derive(Clone, Debug, PartialEq)]
pub enum Code {
    /// Marks where a line starts.
    LineStart,
    /// Writes text.
    Text(String),
    /// Writes a line end.
    Newline,
    /// Pops a value and writes its text.
    Out,
    /// Opens a tag of the beat.
    BeginTag,
    /// Closes the open tag of the beat.
    EndTag,
    /// Writes a whole tag of the beat.
    Tag(String),
    /// Opens a capture.
    BeginString,
    /// Closes the innermost open capture and pushes what it took.
    EndString(CaptureForm),
    /// Writes a mark among the parts of the line.
    Run(LineMark),
    /// Pushes a string.
    Str(Vec<u8>),
    /// Pushes a string as story text.
    StoryText(Vec<u8>),
    /// Pushes a whole number.
    Int(i32),
    /// Pushes a number.
    Num(f64),
    /// Pushes nil.
    Nil,
    /// Pushes what a call that returned nothing gives.
    Void,
    /// Pushes true.
    True,
    /// Pushes false.
    False,
    /// Pushes the value that names the symbol of this name.
    Sym(String),
    /// Pushes a reference to the variable the name reads.
    VarPtr(String),
    /// Pushes a reference to the global of the name.
    GlobalPtr(String),
    /// Pops `pairs` keys with their values and pushes a table of them.
    MakeTable {
        /// How many pairs.
        pairs: u32,
    },
    /// As [`Code::MakeTable`], with the last value taken as each of its values.
    MakeTableSpread {
        /// How many pairs.
        pairs: u32,
    },
    /// Pops the captured references and the symbol beneath them, and pushes a closure.
    MakeClosure {
        /// How many references the function captures.
        captures: u32,
        /// How many parameters the function has beside a `...`.
        arity: u16,
    },
    /// Pushes the top value again.
    Dup,
    /// Drops the top value.
    Pop,
    /// Pops this many values and pushes the one multiple value they make.
    Pack(u32),
    /// Pops a value and pushes this many of its values.
    Unpack(u32),
    /// Names the global whose first value a declaration computes next.
    DeclareValue(u32),
    /// Guards the code of a declaration's values up to the instruction `to`.
    GuardValue {
        /// The instruction the declaration goes on at when the guarded code fails.
        to: u32,
        /// How many values the guarded code computes.
        values: u16,
    },
    /// Pops a key and a base, and pushes the base's value at the key.
    Index,
    /// Pops a value, a key and a base, and writes the value at the key.
    StoreIndex,
    /// Pushes the value of the variable of this name.
    GetVar(String),
    /// Pops a value and writes it to the variable of this name.
    SetVar {
        /// The variable's name.
        name: String,
        /// How it is written.
        write: Write,
    },
    /// Opens a scope.
    BeginScope,
    /// Closes the innermost scope.
    EndScope,
    /// Pops an operator's operands and pushes what it gives.
    Intrinsic(IntrinsicOp),
    /// Calls a library function that reads nothing of the story.
    Native {
        /// The function's name.
        name: String,
        /// How many arguments the call wrote.
        arguments: u16,
        /// How they are taken off the stack.
        form: NativeForm,
    },
    /// Calls a library function with the top `arity` values.
    CallStd {
        /// The function's name.
        name: String,
        /// How many values the call takes.
        arity: u16,
        /// What becomes of the value the function returns.
        result: CallResult,
    },
    /// Goes on at the instruction `to`.
    Jump {
        /// The instruction.
        to: u32,
    },
    /// Pops a value, and jumps to the instruction `to` when it is not true.
    JumpIfFalse {
        /// The instruction.
        to: u32,
        /// What counts as true.
        truth: Truth,
        /// Whether the jump is a decision site.
        decision: Decision,
    },
    /// Jumps to the instruction `to` and keeps the top value when that decides the result.
    JumpIfKeep {
        /// The instruction.
        to: u32,
        /// Which value decides the result.
        keep: Keep,
        /// Whether the jump is a decision site.
        decision: Decision,
    },
    /// Calls the function of this name.
    Call {
        /// The function's name.
        function: String,
        /// How many arguments the call wrote.
        arguments: u16,
    },
    /// Calls what the variable of this name held before the arguments ran.
    CallVar {
        /// The variable's name.
        name: String,
        /// How many arguments the call wrote.
        arguments: u16,
    },
    /// Calls a value.
    CallValue {
        /// How many arguments the call wrote.
        arguments: u16,
        /// Where the value stands beside them.
        callee: CalleePlace,
    },
    /// Calls the top value as a method of the call's first argument.
    CallMethod {
        /// The method's name.
        name: String,
        /// How many arguments the call wrote, the receiver among them.
        arguments: u16,
        /// Where the receiver stands among them.
        receiver: ReceiverPlace,
    },
    /// Returns from a function.
    Return,
    /// Enters the body of one of the statement's blocks.
    EnterBlock(u32),
    /// Leaves the body of the nearest loop.
    Leave(LeaveTo),
    /// Pops the texts of a choice and raises it.
    Choice {
        /// The instruction the story goes on at when the choice is taken.
        to: u32,
        /// What the choice is, in any order.
        form: Vec<ChoiceMark>,
    },
    /// Stops the flow.
    Done,
    /// Stops the flow where a choice that the statement raised waits to be taken.
    DoneForChoices,
    /// Ends the story.
    End,
    /// Goes to the flow or the label of this name.
    JumpSym {
        /// Its name.
        name: String,
        /// Whether the divert wrote arguments.
        arguments: DivertArguments,
    },
    /// Goes to what the variable of this name holds.
    JumpVar(String),
    /// Goes as a tunnel to the flow or the label of this name.
    Tunnel {
        /// Its name.
        name: String,
        /// Whether the divert wrote arguments.
        arguments: DivertArguments,
    },
    /// Goes as a tunnel to what the variable of this name holds.
    TunnelVar(String),
    /// Pops a symbol's value or no value, and returns from a tunnel.
    TunnelReturn,
    /// Forks the thread, which goes on at the instruction `to` once the fork ends.
    Thread {
        /// The instruction.
        to: u32,
    },
    /// Counts a visit of the symbol of this name.
    Visit(String),
    /// Pushes how many times the symbol of this name was visited.
    GetCount(String),
    /// Pushes how many times the symbol of this name was visited before the visit it is in.
    VisitIndex(String),
    /// Pops a number of elements and a count beneath it, and pushes the element that the shuffle of the symbol of this name gives at that count.
    ShuffleIndex(String),
    /// Pops the value that names a symbol and pushes a count of it.
    CountOf(CountForm),
    /// Any instruction, by the fields of its two words.
    Raw {
        /// The opcode.
        opcode: u8,
        /// The flags.
        flags: u8,
        /// The 16-bit operand.
        aux: u16,
        /// The 32-bit operand.
        arg: i32,
    },
}

impl Code {
    /// Writes the text `text`.
    #[must_use]
    pub fn text(text: &str) -> Self {
        Self::Text(text.into())
    }

    /// Pushes the string `text`.
    #[must_use]
    pub fn str(text: &str) -> Self {
        Self::Str(text.into())
    }

    /// Pushes the value of the variable `name`.
    #[must_use]
    pub fn get(name: &str) -> Self {
        Self::GetVar(name.into())
    }

    /// Pops a value and assigns it to the variable `name`.
    #[must_use]
    pub fn set(name: &str) -> Self {
        Self::SetVar {
            name: name.into(),
            write: Write::Assign,
        }
    }

    /// Pops a value and declares the local `name` with it.
    #[must_use]
    pub fn local(name: &str) -> Self {
        Self::SetVar {
            name: name.into(),
            write: Write::Local,
        }
    }

    /// Pops a value and declares the global `name` with it.
    #[must_use]
    pub fn global(name: &str) -> Self {
        Self::SetVar {
            name: name.into(),
            write: Write::Global,
        }
    }

    /// Pushes the value that names the symbol `name`.
    #[must_use]
    pub fn sym(name: &str) -> Self {
        Self::Sym(name.into())
    }

    /// Pushes a reference to the variable `name`.
    #[must_use]
    pub fn var_ptr(name: &str) -> Self {
        Self::VarPtr(name.into())
    }

    /// Goes to the flow or the label `name`, for which the code before it wrote no arguments.
    #[must_use]
    pub fn jump_sym(name: &str) -> Self {
        Self::JumpSym {
            name: name.into(),
            arguments: DivertArguments::Omitted,
        }
    }

    /// Goes as a tunnel to the flow or the label `name`, for which the code before it wrote no arguments.
    #[must_use]
    pub fn tunnel(name: &str) -> Self {
        Self::Tunnel {
            name: name.into(),
            arguments: DivertArguments::Omitted,
        }
    }

    /// Calls the function `function` with `arguments` arguments.
    #[must_use]
    pub fn call(function: &str, arguments: u16) -> Self {
        Self::Call {
            function: function.into(),
            arguments,
        }
    }

    /// Calls the library function `name` with the top `arity` values, and pushes what it returns.
    #[must_use]
    pub fn call_std(name: &str, arity: u16) -> Self {
        Self::CallStd {
            name: name.into(),
            arity,
            result: CallResult::Push,
        }
    }

    /// Calls the library function `name` with the top `arity` values, and drops what it returns, as a line of text calls `display`.
    #[must_use]
    pub fn run_std(name: &str, arity: u16) -> Self {
        Self::CallStd {
            name: name.into(),
            arity,
            result: CallResult::Discard,
        }
    }

    /// Calls a value that stands beneath its `arguments` arguments.
    #[must_use]
    pub const fn call_value(arguments: u16) -> Self {
        Self::CallValue {
            arguments,
            callee: CalleePlace::BelowArguments,
        }
    }

    /// Pops a value, and jumps to the instruction `to` when Luau does not count it as true.
    #[must_use]
    pub const fn jump_if_false(to: u32) -> Self {
        Self::JumpIfFalse {
            to,
            truth: Truth::Luau,
            decision: Decision::None,
        }
    }
}

/// What the body of a block is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BodyKind {
    /// A body that runs once, as a branch's.
    Plain,
    /// A loop's body.
    Loop,
    /// A loop's body that runs each pass in a scope of its own.
    PassLoop,
    /// A function's body.
    Function,
}

/// The body of one block of a statement.
#[derive(Clone, Debug, PartialEq)]
pub struct Body {
    /// The body's statements.
    pub statements: Vec<Statement>,
    /// The instruction the statement goes on at when the body runs out.
    pub resume: u32,
    /// The instruction a `break` in the body goes on at, for a loop's body.
    pub break_to: Option<u32>,
    /// How many scopes the statement has open where it enters the body.
    pub scopes: u32,
    /// What the body is.
    pub kind: BodyKind,
}

impl Body {
    /// A body of `kind` that holds one statement of `code`, after which its statement goes on at the instruction `resume`.
    #[must_use]
    pub fn new(kind: BodyKind, code: &[Code], resume: u32) -> Self {
        Self {
            statements: vec![Statement::new(code)],
            resume,
            break_to: None,
            scopes: 0,
            kind,
        }
    }

    /// The same body, in which a `break` goes on at the instruction `to` of its statement.
    #[must_use]
    pub fn breaking_to(mut self, to: u32) -> Self {
        self.break_to = Some(to);
        self
    }

    /// The same body, holding `statements`.
    #[must_use]
    pub fn of(mut self, statements: &[Statement]) -> Self {
        self.statements = statements.to_vec();
        self
    }
}

/// One statement: its code, the bodies of its blocks and the symbols it defines.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Statement {
    /// The statement's instructions.
    pub code: Vec<Code>,
    /// The bodies its code enters, by the index an [`Code::EnterBlock`] names.
    pub blocks: Vec<Body>,
    /// The symbols the statement defines as functions, each with the instruction it names.
    pub exports: Vec<(String, u32)>,
    /// The symbols the statement defines as labels, each with the instruction it names.
    pub labels: Vec<(String, u32)>,
}

impl Statement {
    /// A statement of `code`, with no block.
    #[must_use]
    pub fn new(code: &[Code]) -> Self {
        Self {
            code: code.to_vec(),
            blocks: Vec::new(),
            exports: Vec::new(),
            labels: Vec::new(),
        }
    }

    /// The statement that is the label `name`: it counts the label, and a divert to the label lands there.
    #[must_use]
    pub fn label(name: &str) -> Self {
        let mut statement = Self::new(&[Code::Visit(name.into())]);
        statement.labels.push((name.into(), 0));
        statement
    }

    /// The same statement, with one more block, whose body is `body`.
    #[must_use]
    pub fn block(mut self, body: Body) -> Self {
        self.blocks.push(body);
        self
    }

    /// The same statement, which defines the symbol `name` as the function entered at its instruction `at`.
    #[must_use]
    pub fn export(mut self, name: &str, at: u32) -> Self {
        self.exports.push((name.into(), at));
        self
    }
}

/// A function a program declares at its top level.
#[derive(Clone, Debug, PartialEq)]
pub struct Function {
    name: String,
    parameters: Vec<String>,
    variadic: bool,
    statements: Vec<Statement>,
}

impl Function {
    /// The function `name`, with no parameter and an empty body.
    #[must_use]
    pub fn named(name: &str) -> Self {
        Self {
            name: name.into(),
            parameters: Vec::new(),
            variadic: false,
            statements: Vec::new(),
        }
    }

    /// The same function, taking the parameters `parameters`.
    #[must_use]
    pub fn parameters(mut self, parameters: &[&str]) -> Self {
        self.parameters = parameters.iter().map(|name| (*name).to_owned()).collect();
        self
    }

    /// The same function, taking a `...` after its parameters, which its body reads as the local `__varargs$`.
    #[must_use]
    pub fn variadic(mut self) -> Self {
        self.variadic = true;
        self
    }

    /// The same function, whose body is one statement of `code`.
    #[must_use]
    pub fn body(mut self, code: &[Code]) -> Self {
        self.statements = vec![Statement::new(code)];
        self
    }

    /// The same function, whose body is `statements`.
    #[must_use]
    pub fn statements(mut self, statements: &[Statement]) -> Self {
        self.statements = statements.to_vec();
        self
    }

    /// The function's entry, as a compiler writes it: its parameters bound last one first, its body entered, and nothing returned where the body returns nothing.
    fn entry(&self) -> Statement {
        let mut code = Vec::new();
        if self.variadic {
            code.push(Code::SetVar {
                name: "__varargs$".to_owned(),
                write: Write::Varargs,
            });
        }
        code.extend(self.parameters.iter().rev().map(|name| Code::local(name)));
        let enter = u32::try_from(code.len()).unwrap_or(u32::MAX);
        code.extend([Code::EnterBlock(0), Code::Void, Code::Return]);
        let body = Body {
            statements: self.statements.clone(),
            resume: enter.saturating_add(1),
            break_to: None,
            scopes: 0,
            kind: BodyKind::Function,
        };
        Statement {
            code,
            blocks: vec![body],
            exports: vec![(self.name.clone(), 0)],
            labels: Vec::new(),
        }
    }
}

/// A scene or a branch of a program, whose qualified name says which: `cellar` is a scene, and `cellar.stairs` a branch of it.
#[derive(Clone, Debug, PartialEq)]
pub struct Scene {
    name: String,
    parameters: Vec<String>,
    variadic: bool,
    statements: Vec<Statement>,
}

impl Scene {
    /// The scene or the branch `name`, with no parameter, whose body is `statements`.
    #[must_use]
    pub fn named(name: &str, statements: &[Statement]) -> Self {
        Self {
            name: name.into(),
            parameters: Vec::new(),
            variadic: false,
            statements: statements.to_vec(),
        }
    }

    /// The same scene, taking the parameters `parameters`.
    #[must_use]
    pub fn parameters(mut self, parameters: &[&str]) -> Self {
        self.parameters = parameters.iter().map(|name| (*name).to_owned()).collect();
        self
    }

    /// The same scene, taking a `...` after its parameters, which its body reads as the local `__varargs$`.
    #[must_use]
    pub fn variadic(mut self) -> Self {
        self.variadic = true;
        self
    }

    /// The scene's statements as a compiler writes them, the first of which binds its parameters where it has any, last one first.
    fn body(&self) -> Vec<Statement> {
        let mut code = Vec::new();
        if self.variadic {
            code.push(Code::SetVar {
                name: "__varargs$".to_owned(),
                write: Write::Varargs,
            });
        }
        code.extend(self.parameters.iter().rev().map(|name| Code::local(name)));
        let entry = (!code.is_empty()).then(|| Statement::new(&code));
        entry.into_iter().chain(self.statements.clone()).collect()
    }
}

/// A program that a test writes out.
///
/// ```
/// use std::sync::Arc;
///
/// use spark_corpus::{Code, CorpusHost, Function, Packed};
/// use spark_program::{IntrinsicOp, Program};
/// use spark_vm::{SurfaceValue, Vm, VmOptions};
///
/// let mut story = Packed::new();
/// story.function(Function::named("add").parameters(&["a", "b"]).body(&[
///     Code::get("a"),
///     Code::get("b"),
///     Code::Intrinsic(IntrinsicOp::Add),
///     Code::Return,
/// ]));
///
/// let program = Arc::new(Program::from_bytes(&story.pack())?);
/// let library = Arc::new(spark_stdlib::library());
/// let (mut vm, _) = Vm::new(program, library, CorpusHost::new(), VmOptions::default())?;
/// let arguments = [SurfaceValue::Number(1.0), SurfaceValue::Number(2.0)];
///
/// assert_eq!(vm.call("add", &arguments)?.values, [SurfaceValue::Number(3.0)]);
/// # Ok::<(), Box<dyn std::error::Error>>(())
/// ```
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Packed {
    scenes: Vec<Scene>,
    functions: Vec<Function>,
    declarations: Vec<Statement>,
    later: Vec<Scene>,
}

impl Packed {
    /// A program that holds nothing: no scene, no function and no declaration.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// The program of one scene, `start`, whose one statement is `code`.
    #[must_use]
    pub fn of_scene(code: &[Code]) -> Self {
        let mut packed = Self::new();
        packed.scene(&[Statement::new(code)]);
        packed
    }

    /// Gives the program the scene `start`, which a story begins in, with `statements` as its body.
    pub fn scene(&mut self, statements: &[Statement]) -> &mut Self {
        self.add_scene(Scene::named(START, statements))
    }

    /// Adds a scene or a branch to the program. The one named `start` is where a story begins.
    pub fn add_scene(&mut self, scene: Scene) -> &mut Self {
        self.scenes.push(scene);
        self
    }

    /// Adds a scene or a branch that is written after everything else, so every id that the program without it has means the same with it, as it does in a compiler's next version of a program.
    pub fn add_later(&mut self, scene: Scene) -> &mut Self {
        self.later.push(scene);
        self
    }

    /// Adds a function to the program.
    pub fn function(&mut self, function: Function) -> &mut Self {
        self.functions.push(function);
        self
    }

    /// Adds a declaration, which runs when a story is made of the program, after those added before it.
    pub fn declare(&mut self, statement: Statement) -> &mut Self {
        self.declarations.push(statement);
        self
    }

    /// The bytes of the packed program.
    #[must_use]
    pub fn pack(&self) -> Vec<u8> {
        self.written().finish(None)
    }

    /// The bytes of the packed program as the next version of `was`, for which the compiler gave out the ids of its tables anew: a program of the generation after that of [`Packed::pack`], which says what became of each symbol of `was` by its name. The statements and the bodies keep the ids that `pack` gives them.
    #[must_use]
    pub fn pack_anew(&self, was: &Self) -> Vec<u8> {
        self.written().finish(Some(&was.written()))
    }

    /// The tables and sections of the program.
    fn written(&self) -> Writer {
        let mut writer = Writer::default();
        for scene in &self.scenes {
            writer.scene(scene);
        }
        for function in &self.functions {
            let symbol = writer.symbol(&function.name);
            writer.sequence(Owner::Flow { symbol, kind: 3 }, &[function.entry()]);
        }
        if !self.declarations.is_empty() {
            let sequence = writer.sequence(Owner::Declarations, &self.declarations);
            let declared = writer.sequences.get(sequence);
            writer.initialization = declared.map(|row| row.chunks.clone()).unwrap_or_default();
        }
        for scene in &self.later {
            writer.scene(scene);
        }
        writer
    }
}

/// Whose body a sequence is, as its row says it.
#[derive(Clone, Copy, Debug)]
enum Owner {
    Flow { symbol: u32, kind: i32 },
    Declarations,
    Block { chunk: u32, block: u32 },
}

/// One sequence, as its row is written.
#[derive(Clone, Debug)]
struct Row {
    owner: Owner,
    chunks: Vec<u32>,
    /// Whether the first statement binds the flow's parameters, which a compiler writes on no line of the body.
    binds: bool,
}

/// The tables and sections of a program as they fill.
#[derive(Debug, Default)]
struct Writer {
    strings: Vec<Vec<u8>>,
    numbers: Vec<f64>,
    tags: Vec<String>,
    directives: Vec<String>,
    symbols: Vec<String>,
    exported: BTreeMap<u32, i32>,
    sequences: Vec<Row>,
    chunks: Vec<Vec<i32>>,
    /// How many choices each of the chunks raises.
    choices: Vec<usize>,
    initialization: Vec<u32>,
}

impl Writer {
    /// The index of the string `bytes`, which is added to the table when it holds none.
    fn string(&mut self, bytes: &[u8]) -> i32 {
        let held = self.strings.iter().position(|held| held == bytes);
        let index = held.unwrap_or_else(|| {
            self.strings.push(bytes.to_vec());
            self.strings.len() - 1
        });
        i32::try_from(index).unwrap_or(i32::MAX)
    }

    /// The index of the number `number`, which is added to the table when it holds none of the same bits.
    fn number(&mut self, number: f64) -> i32 {
        let same = |held: &f64| held.to_bits() == number.to_bits();
        let index = self.numbers.iter().position(same).unwrap_or_else(|| {
            self.numbers.push(number);
            self.numbers.len() - 1
        });
        i32::try_from(index).unwrap_or(i32::MAX)
    }

    /// The kind of `mark` and the index of what it names, which is added to its table when that holds none.
    fn mark(&mut self, mark: &LineMark) -> (u16, i32) {
        let pooled = |pool: &mut Vec<String>, text: &String| {
            let held = pool.iter().position(|held| held == text);
            let index = held.unwrap_or_else(|| {
                pool.push(text.clone());
                pool.len() - 1
            });
            i32::try_from(index).unwrap_or(i32::MAX)
        };
        match mark {
            LineMark::Tag(tag) => (0, pooled(&mut self.tags, tag)),
            LineMark::Directive(directive) => (1, pooled(&mut self.directives, directive)),
            LineMark::Raw(text) => (2, self.string(text.as_bytes())),
            LineMark::ValueOpen => (3, 0),
            LineMark::ValueClose => (4, 0),
            LineMark::DirectiveOpen(directive) => (5, pooled(&mut self.directives, directive)),
            LineMark::DirectiveClose => (6, 0),
        }
    }

    /// The id of the symbol `name`, which is added to the table when it holds none.
    fn symbol(&mut self, name: &str) -> u32 {
        let held = self.symbols.iter().position(|held| held == name);
        let index = held.unwrap_or_else(|| {
            self.symbols.push(name.to_owned());
            self.symbols.len() - 1
        });
        u32::try_from(index).unwrap_or(u32::MAX)
    }

    /// Writes the scene or the branch `scene`.
    fn scene(&mut self, scene: &Scene) {
        let symbol = self.symbol(&scene.name);
        let kind = if scene.name.contains('.') { 2 } else { 1 };
        let sequence = self.sequence(Owner::Flow { symbol, kind }, &scene.body());
        if let Some(row) = self.sequences.get_mut(sequence) {
            row.binds = scene.variadic || !scene.parameters.is_empty();
        }
    }

    /// Writes a sequence of `statements` and the bodies of their blocks, and gives its id.
    fn sequence(&mut self, owner: Owner, statements: &[Statement]) -> usize {
        let id = self.sequences.len();
        self.sequences.push(Row {
            owner,
            chunks: Vec::new(),
            binds: false,
        });
        for statement in statements {
            let chunk = self.chunks.len();
            self.chunks.push(Vec::new());
            let raised = statement.code.iter();
            let raised = raised.filter(|code| matches!(code, Code::Choice { .. }));
            self.choices.push(raised.count());
            let chunk_id = u32::try_from(chunk + 1).unwrap_or(u32::MAX);
            if let Some(row) = self.sequences.get_mut(id) {
                row.chunks.push(chunk_id);
            }
            let bodies: Vec<usize> = statement
                .blocks
                .iter()
                .zip(0_u32..)
                .map(|(body, block)| {
                    let owner = Owner::Block {
                        chunk: chunk_id,
                        block,
                    };
                    self.sequence(owner, &body.statements)
                })
                .collect();
            let written = self.chunk(chunk_id, statement, &bodies);
            if let Some(held) = self.chunks.get_mut(chunk) {
                *held = written;
            }
        }
        id
    }

    /// The words of the chunk `id` of `statement`, whose blocks' bodies are the sequences `bodies`.
    fn chunk(&mut self, id: u32, statement: &Statement, bodies: &[usize]) -> Vec<i32> {
        let code: Vec<[i32; 2]> = statement
            .code
            .iter()
            .zip(0_u32..)
            .map(|(code, index)| self.words(code, index))
            .collect();
        let offset =
            |instruction: u32| i32::try_from(instruction.saturating_mul(2)).unwrap_or(i32::MAX);
        let mut exports = Vec::new();
        let functions = statement.exports.iter().map(|export| (export, 3));
        let labels = statement.labels.iter().map(|export| (export, 4));
        for ((name, at), kind) in functions.chain(labels) {
            let symbol = self.symbol(name);
            self.exported.insert(symbol, kind);
            exports.extend([i32::try_from(symbol).unwrap_or(i32::MAX), offset(*at)]);
        }
        let mut blocks = Vec::new();
        for (body, sequence) in statement.blocks.iter().zip(bodies) {
            let form = match body.kind {
                BodyKind::Plain => 0,
                BodyKind::Loop => 1,
                BodyKind::PassLoop => 3,
                BodyKind::Function => 4,
            };
            blocks.extend([
                i32::try_from(*sequence).unwrap_or(i32::MAX),
                offset(body.resume),
                body.break_to.map_or(-1, offset),
                i32::try_from((body.scopes << 8) | form).unwrap_or(i32::MAX),
                1,
            ]);
        }
        let count = |words: usize, row: usize| i32::try_from(words / row).unwrap_or(i32::MAX);
        let mut chunk = vec![
            count(code.len() * 2, 1),
            0,
            count(exports.len(), 2),
            count(blocks.len(), 5),
            0,
            i32::try_from(id).unwrap_or(i32::MAX),
        ];
        let print = print_of(&statement.code);
        chunk.extend([print, print].as_flattened());
        chunk.extend(code.as_flattened());
        chunk.extend(exports);
        chunk.extend(blocks);
        chunk
    }

    /// The two words of `code`, which is the instruction `index` of its statement.
    #[expect(
        clippy::too_many_lines,
        reason = "the match has one arm for each instruction a test writes, and each arm gives the fields of its words"
    )]
    fn words(&mut self, code: &Code, index: u32) -> [i32; 2] {
        let jump = |to: u32| {
            let words = (i64::from(to) - i64::from(index) - 1) * 2;
            i32::try_from(words).unwrap_or(i32::MAX)
        };
        let count = |count: u32| i32::try_from(count).unwrap_or(i32::MAX);
        let (opcode, flags, aux, arg): (u8, u8, u16, i32) = match code {
            Code::LineStart => (1, 0, 0, 0),
            Code::Text(text) => (2, 0, 0, self.string(text.as_bytes())),
            Code::Newline => (3, 0, 0, 0),
            Code::Out => (15, 0, 0, 0),
            Code::BeginTag => (4, 0, 0, 0),
            Code::EndTag => (5, 0, 0, 0),
            Code::Tag(text) => (48, 0, 0, self.string(text.as_bytes())),
            Code::BeginString => (16, 0, 0, 0),
            Code::EndString(form) => (17, u8::from(*form == CaptureForm::StoryText), 0, 0),
            Code::Run(mark) => {
                let (kind, named) = self.mark(mark);
                (50, 0, kind, named)
            }
            Code::Str(text) => (6, 0, 0, self.string(text)),
            Code::StoryText(text) => (6, 1, 0, self.string(text)),
            Code::Int(number) => (7, 0, 0, *number),
            Code::Num(number) => (8, 1, 0, self.number(*number)),
            Code::Nil => (9, 0, 0, 0),
            Code::Void => (9, 0, 1, 0),
            Code::True => (9, 0, 2, 0),
            Code::False => (9, 0, 3, 0),
            Code::Sym(name) => (34, 0, 0, count(self.symbol(name))),
            Code::VarPtr(name) => (35, 0, 0, self.string(name.as_bytes())),
            Code::GlobalPtr(name) => (35, 2, 0, self.string(name.as_bytes())),
            Code::MakeTable { pairs } => (10, 0, 0, count(*pairs)),
            Code::MakeTableSpread { pairs } => (10, 1, 0, count(*pairs)),
            Code::MakeClosure { captures, arity } => (52, 0, *arity, count(*captures)),
            Code::Dup => (26, 0, 0, 0),
            Code::Pop => (11, 0, 0, 0),
            Code::Pack(values) => (27, 0, 0, count(*values)),
            Code::Unpack(values) => (28, 0, 0, count(*values)),
            Code::DeclareValue(global) => (51, 0, 0, count(*global)),
            Code::GuardValue { to, values } => (53, 0, *values, jump(*to)),
            Code::Index => (24, 0, 0, 0),
            Code::StoreIndex => (25, 0, 0, 0),
            Code::GetVar(name) => (22, 0, 0, self.string(name.as_bytes())),
            Code::SetVar { name, write } => {
                let flags = match write {
                    Write::Assign => 0,
                    Write::Local => 1,
                    Write::Global => 3,
                    Write::Varargs => 5,
                    Write::Every => 4,
                };
                (23, flags, 0, self.string(name.as_bytes()))
            }
            Code::BeginScope => (29, 0, 0, 0),
            Code::EndScope => (30, 0, 0, 0),
            Code::Intrinsic(operator) => {
                let name = self.string(operator_name(*operator).as_bytes());
                (18, 0, operator.operands(), name)
            }
            Code::Native {
                name,
                arguments,
                form,
            } => {
                let flags = match form {
                    NativeForm::Fixed => 0,
                    NativeForm::Call => 1,
                    NativeForm::ReceiverLast => 2,
                };
                (18, flags, *arguments, self.string(name.as_bytes()))
            }
            Code::CallStd {
                name,
                arity,
                result,
            } => {
                let flags = u8::from(*result == CallResult::Discard);
                (12, flags, *arity, self.string(name.as_bytes()))
            }
            Code::Jump { to } => (21, 0, 0, jump(*to)),
            Code::JumpIfFalse {
                to,
                truth,
                decision,
            } => {
                let flags =
                    u8::from(*truth == Truth::Luau) | (u8::from(*decision == Decision::Site) << 1);
                (20, flags, 0, jump(*to))
            }
            Code::JumpIfKeep { to, keep, decision } => {
                let flags =
                    u8::from(*keep == Keep::Or) | (u8::from(*decision == Decision::Site) << 1);
                (19, flags, 0, jump(*to))
            }
            Code::Call {
                function,
                arguments,
            } => (36, 0, *arguments, count(self.symbol(function))),
            Code::CallVar { name, arguments } => (37, 0, *arguments, self.string(name.as_bytes())),
            Code::CallValue { arguments, callee } => {
                let flags = u8::from(*callee == CalleePlace::AboveArguments) << 2;
                (33, flags, *arguments, 0)
            }
            Code::CallMethod {
                name,
                arguments,
                receiver,
            } => {
                let flags = 1 | (u8::from(*receiver == ReceiverPlace::Last) << 1);
                (33, flags, *arguments, self.string(name.as_bytes()))
            }
            Code::Return => (38, 0, 0, 0),
            Code::EnterBlock(block) => (31, 0, 0, count(*block)),
            Code::Leave(to) => (32, u8::from(*to == LeaveTo::Continue), 0, 0),
            Code::Choice { to, form } => {
                let marks = form.iter().map(|mark| match mark {
                    ChoiceMark::Start => 1,
                    ChoiceMark::ChoiceOnly => 2,
                    ChoiceMark::Fallback => 4,
                    ChoiceMark::Once => 8,
                });
                (
                    49,
                    marks.fold(0, |flags, mark: u8| flags | mark),
                    0,
                    jump(*to),
                )
            }
            Code::Done => (13, 0, 0, 0),
            Code::DoneForChoices => (13, 1, 0, 0),
            Code::End => (14, 0, 0, 0),
            Code::JumpSym { name, arguments } => {
                let flags = u8::from(*arguments == DivertArguments::Written) << 1;
                (39, flags, 0, count(self.symbol(name)))
            }
            Code::JumpVar(name) => (40, 0, 0, self.string(name.as_bytes())),
            Code::Tunnel { name, arguments } => {
                let flags = 1 | (u8::from(*arguments == DivertArguments::Written) << 1);
                (36, flags, 0, count(self.symbol(name)))
            }
            Code::TunnelVar(name) => (37, 1, 0, self.string(name.as_bytes())),
            Code::TunnelReturn => (41, 0, 0, 0),
            Code::Thread { to } => (42, 0, 0, jump(*to)),
            Code::Visit(name) => (43, 0, 0, count(self.symbol(name))),
            Code::GetCount(name) => (44, 0, 0, count(self.symbol(name))),
            Code::VisitIndex(name) => (46, 0, 0, count(self.symbol(name))),
            Code::ShuffleIndex(name) => (47, 0, 0, count(self.symbol(name))),
            Code::CountOf(form) => {
                let flags = match form {
                    CountForm::Visits => 0,
                    CountForm::TurnsSince => 1,
                    CountForm::Visited => 2,
                };
                (45, flags, 0, 0)
            }
            Code::Raw {
                opcode,
                flags,
                aux,
                arg,
            } => (*opcode, *flags, *aux, *arg),
        };
        let [low, high] = aux.to_le_bytes();
        [i32::from_le_bytes([opcode, flags, low, high]), arg]
    }

    /// The bytes of the program the writer holds, of the generation after that of `was` where there is one.
    fn finish(self, was: Option<&Self>) -> Vec<u8> {
        let place = |name: &String| {
            let place = self.symbols.iter().position(|held| held == name);
            place.map_or(-1, |id| i32::try_from(id).unwrap_or(i32::MAX))
        };
        let remap = |was: &Self| ids(&was.symbols.iter().map(place).collect::<Vec<_>>());
        let remaps = was.map(remap).into_iter();
        let generation = u32::from(was.is_some());
        let mut symbol_remaps = words(&[i32::from(was.is_some())]);
        symbol_remaps.extend(remaps.flatten());
        let symbols = self.symbols.len();
        let flows: Vec<i32> = self
            .sequences
            .iter()
            .zip(0_i32..)
            .filter(|(row, _)| matches!(row.owner, Owner::Flow { .. }))
            .map(|(_, id)| id)
            .collect();
        let flow_symbols: Vec<u32> = self
            .sequences
            .iter()
            .filter_map(|row| match row.owner {
                Owner::Flow { symbol, .. } => Some(symbol),
                Owner::Declarations | Owner::Block { .. } => None,
            })
            .collect();
        let kinds: Vec<(u32, Vec<u8>)> = self
            .exported
            .iter()
            .filter(|(symbol, _)| !flow_symbols.contains(symbol))
            .map(|(symbol, kind)| (*symbol, words(&[*kind])))
            .collect();
        let sequences: Vec<(u32, Vec<u8>)> = self
            .sequences
            .iter()
            .zip(0_u32..)
            .map(|(row, id)| (id, sequence_row(row, &self.sequences)))
            .collect();
        let chunks: Vec<(u32, Vec<u8>)> = self
            .chunks
            .iter()
            .zip(1_u32..)
            .map(|(chunk, id)| (id, words(chunk)))
            .collect();
        let parts: Vec<(u32, Vec<u8>)> = self
            .chunks
            .iter()
            .zip(&self.choices)
            .zip(1_u32..)
            .filter_map(|((chunk, choices), id)| Some((id, parts_of(*choices, *chunk.get(3)?)?)))
            .collect();
        let count_ids: Vec<Vec<u8>> = (0..symbols)
            .map(|id| words(&[i32::try_from(id).unwrap_or(i32::MAX)]))
            .collect();
        let strings: Vec<Vec<u8>> = self.strings.iter().map(|string| text(string)).collect();
        let numbers: Vec<Vec<u8>> = self
            .numbers
            .iter()
            .map(|number| number.to_le_bytes().to_vec())
            .collect();
        let names: Vec<Vec<u8>> = self
            .symbols
            .iter()
            .map(|name| text(name.as_bytes()))
            .collect();
        let pool = |pool: &[String]| {
            let texts: Vec<Vec<u8>> = pool.iter().map(|entry| text(entry.as_bytes())).collect();
            entries(&texts)
        };
        let initialization: Vec<i32> = self
            .initialization
            .iter()
            .map(|chunk| i32::try_from(*chunk).unwrap_or(i32::MAX))
            .collect();
        let sections = [
            entries(&strings),
            entries(&numbers),
            entries(&names),
            entries(&count_ids),
            symbol_remaps,
            keyed(&kinds),
            keyed(&[]),
            keyed(&[]),
            keyed(&sequences),
            keyed(&chunks),
            ids(&flows),
            ids(&initialization),
            ids(&[]),
            ids(&[]),
            keyed(&parts),
            pool(&self.tags),
            pool(&self.directives),
        ];
        let counted = u32::try_from(symbols).unwrap_or(u32::MAX);
        file(generation, counted, &sections)
    }
}

/// The parts of a statement that raises `choices` choices and has `blocks` blocks, each headed by a part of its own, or `None` for one with neither.
fn parts_of(choices: usize, blocks: i32) -> Option<Vec<u8>> {
    if choices == 0 && blocks == 0 {
        return None;
    }
    let choices = i32::try_from(choices).unwrap_or(i32::MAX);
    let mut parts = words(&[0, 0, choices]);
    for choice in 0..choices {
        parts.extend(text(format!("{choice:x}").as_bytes()));
        parts.extend(words(&[-1, -1]));
    }
    parts.extend(words(&[blocks]));
    for block in 0..blocks {
        parts.extend(text(format!("{block:x}").as_bytes()));
        parts.extend(words(&[-1, block]));
    }
    Some(parts)
}

/// The two words that stand for `code` as the fingerprint of a statement and as the layout of its code, which a compiler takes from the statement's source: the same for the same code, and others for other code.
fn print_of(code: &[Code]) -> [i32; 2] {
    let mut hasher = DefaultHasher::new();
    format!("{code:?}").hash(&mut hasher);
    let [a, b, c, d, e, f, g, h] = hasher.finish().to_le_bytes();
    [[a, b, c, d], [e, f, g, h]].map(i32::from_le_bytes)
}

/// The name a program calls `operator` by.
const fn operator_name(operator: IntrinsicOp) -> &'static str {
    match operator {
        IntrinsicOp::Add => "+",
        IntrinsicOp::Subtract => "-",
        IntrinsicOp::Multiply => "*",
        IntrinsicOp::Divide => "/",
        IntrinsicOp::FloorDivide => "//",
        IntrinsicOp::Modulo => "%",
        IntrinsicOp::Power => "POW",
        IntrinsicOp::Negate => "_",
        IntrinsicOp::Equal => "==",
        IntrinsicOp::NotEqual => "!=",
        IntrinsicOp::Less => "<",
        IntrinsicOp::LessOrEqual => "<=",
        IntrinsicOp::Greater => ">",
        IntrinsicOp::GreaterOrEqual => ">=",
        IntrinsicOp::Concat => "..",
        IntrinsicOp::Length => "LEN",
        IntrinsicOp::Not => "not",
        IntrinsicOp::And => "and",
        IntrinsicOp::Or => "or",
        IntrinsicOp::Truthy => "TRUTHY",
        IntrinsicOp::Min => "MIN",
        IntrinsicOp::Max => "MAX",
        IntrinsicOp::Floor => "FLOOR",
        IntrinsicOp::Ceiling => "CEILING",
        IntrinsicOp::Int => "INT",
        IntrinsicOp::Float => "FLOAT",
    }
}

/// The row of a sequence: whose body it is, the script it is written in and its chunks, each on a line of its own but one that binds parameters, which stands before the first.
fn sequence_row(row: &Row, sequences: &[Row]) -> Vec<u8> {
    let whole = |number: u32| i32::try_from(number).unwrap_or(i32::MAX);
    let flow_of = |owner: Owner| {
        let mut owner = owner;
        loop {
            match owner {
                Owner::Flow { symbol, kind } => return (whole(symbol), kind),
                Owner::Declarations => return (-1, -1),
                Owner::Block { chunk, .. } => {
                    let holder = sequences.iter().find(|held| held.chunks.contains(&chunk));
                    match holder {
                        Some(holder) => owner = holder.owner,
                        None => return (-1, -1),
                    }
                }
            }
        }
    };
    let (flow, kind) = flow_of(row.owner);
    let (owner, block, first_line) = match row.owner {
        Owner::Flow { .. } | Owner::Declarations => (-1, -1, 0),
        Owner::Block { chunk, block } => (whole(chunk), whole(block), -1),
    };
    let lines = i32::try_from(row.chunks.len()).unwrap_or(i32::MAX);
    let mut bytes = words(&[flow, kind, owner, block, first_line, lines]);
    bytes.extend(text(SCRIPT));
    bytes.extend(
        u32::try_from(row.chunks.len())
            .unwrap_or(u32::MAX)
            .to_le_bytes(),
    );
    let first = -i32::from(row.binds);
    for (chunk, line) in row.chunks.iter().zip(first..) {
        bytes.extend(chunk.to_le_bytes());
        bytes.extend(line.to_le_bytes());
    }
    bytes
}

/// The bytes of `words`, each least significant byte first.
fn words(words: &[i32]) -> Vec<u8> {
    words.iter().flat_map(|word| word.to_le_bytes()).collect()
}

/// A text, or a byte string where the bytes are no text: its length, its bytes and the padding after them.
fn text(bytes: &[u8]) -> Vec<u8> {
    let length = u32::try_from(bytes.len()).unwrap_or(u32::MAX);
    let mark = if core::str::from_utf8(bytes).is_ok() {
        0
    } else {
        1 << 31
    };
    let mut text = (length | mark).to_le_bytes().to_vec();
    text.extend(bytes);
    text.resize(text.len().next_multiple_of(4), 0);
    text
}

/// A list section that holds `entries` from its first entry.
fn entries(entries: &[Vec<u8>]) -> Vec<u8> {
    let count = i32::try_from(entries.len()).unwrap_or(i32::MAX);
    let mut bytes = words(&[0, count]);
    bytes.extend(entries.concat());
    bytes
}

/// A keyed section that holds `records`, each a key and a body, in the order of their keys.
fn keyed(records: &[(u32, Vec<u8>)]) -> Vec<u8> {
    let count = i32::try_from(records.len()).unwrap_or(i32::MAX);
    let mut bytes = words(&[0, count]);
    for (key, body) in records {
        bytes.extend(key.to_le_bytes());
        bytes.extend(u32::try_from(body.len()).unwrap_or(u32::MAX).to_le_bytes());
    }
    for (_, body) in records {
        bytes.extend(body);
        bytes.resize(bytes.len().next_multiple_of(4), 0);
    }
    bytes
}

/// A section that is a count and that many ids.
fn ids(ids: &[i32]) -> Vec<u8> {
    let mut bytes = words(&[i32::try_from(ids.len()).unwrap_or(i32::MAX)]);
    bytes.extend(words(ids));
    bytes
}

/// A file of `sections`, in the order of the directory, for a first root of the generation `generation` whose tables count `counted` symbols.
fn file(generation: u32, counted: u32, sections: &[Vec<u8>]) -> Vec<u8> {
    const DIRECTORY: usize = 36;
    let mut bytes = b"SPARKPGM".to_vec();
    bytes.extend(VERSION.to_le_bytes());
    bytes.extend(generation.to_le_bytes());
    bytes.extend(0_u32.to_le_bytes());
    bytes.extend(words(&[-1, -1]));
    bytes.extend(counted.to_le_bytes());
    bytes.extend(1_u32.to_le_bytes());
    bytes.resize(DIRECTORY + sections.len() * 8, 0);
    for (index, section) in sections.iter().enumerate() {
        bytes.resize(bytes.len().next_multiple_of(8), 0);
        let place = [bytes.len(), section.len()].map(|at| u32::try_from(at).unwrap_or(u32::MAX));
        let entry = DIRECTORY + index * 8;
        if let Some(slot) = bytes.get_mut(entry..entry + 8) {
            slot.copy_from_slice(&place.map(u32::to_le_bytes).concat());
        }
        bytes.extend(section);
    }
    bytes
}
