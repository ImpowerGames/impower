//! Linking: what a program's instructions name, resolved once when a VM is made of the program or given the next version of it.
//!
//! A [`Linked`] holds, for each string of a program, what an instruction that names the string means by it: the library function it calls, the flow a read of a variable of that name falls back to, the slot of the global of that name, and whether a read of the name is the library's function whatever the script's globals hold. It holds where each symbol of the program stands and what the code there binds, which globals a story begins with slots for, and the tags and directives that a line's marks name. It depends on the program and the library and on no heap, so every VM made of the two shares one, and an instruction looks nothing up by name while it runs. A program that names a library function the library does not hold, or holds an instruction the VM does not run, has no `Linked`: [`link`] refuses it.
//!
//! What the instructions name is read from them statement by statement and kept, so [`Linked::updated`] reads the statements that an update wrote and no other. The rest follows from what every statement names together, so a program that was updated is linked as one that was read whole is.

use alloc::boxed::Box;
use alloc::collections::{BTreeMap, BTreeSet};
use alloc::string::String;
use alloc::sync::Arc;
use alloc::vec;
use alloc::vec::Vec;
use core::ops::Bound;

use spark_program::{
    Chunk, ChunkId, Data, Instruction, Mark, Place, PointerScope, Program, StrForm, StringIndex,
    SymbolId, SymbolKind,
};

use super::flow::Position;
use super::place::{self, Placed};
use crate::error::LinkError;
use crate::native::{BuiltinId, Counted, Library, Parameters};
use crate::story_part::{CompiledDirective, CompiledTag, directive_of, tag_of};

/// The name under which a script reads the table of its globals.
pub(super) const GLOBALS_TABLE: &[u8] = b"_G";

/// What the name of a built-in method begins with where a program calls one: the method's own name follows it, as `gsub` in `__method_gsub`.
pub(super) const METHOD_PREFIX: &[u8] = b"__method_";

/// The last bit of the set of shadowed namespaces, which every namespace past it shares.
const LAST_NAMESPACE: u8 = 63;

/// The place of a global among a story's globals.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) struct GlobalSlot(u32);

impl GlobalSlot {
    /// The slot at `index` of a story's globals, or `None` past the last a story can hold.
    pub(crate) fn at(index: usize) -> Option<Self> {
        u32::try_from(index).ok().map(Self)
    }

    /// The place, counted from 0.
    pub(crate) const fn index(self) -> usize {
        self.0 as usize
    }
}

/// The place of a global among those that linking found the names of, by which a story finds its slot.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct LinkedGlobal(u32);

impl LinkedGlobal {
    /// The place, counted from 0.
    pub(crate) const fn index(self) -> usize {
        self.0 as usize
    }
}

/// The library that a global of a name replaces the functions of, once a script gives the global a value.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Namespace {
    /// The namespace's bit in the set of shadowed namespaces.
    pub(crate) bit: u8,
    /// The global of the namespace's name.
    pub(crate) global: LinkedGlobal,
}

/// A library function as an instruction calls it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Linkage {
    /// The function's place in the library.
    pub(crate) id: BuiltinId,
    /// How many of a call's arguments the function is given.
    pub(crate) parameters: Parameters,
    /// Whether a call of the function counts among the calls a story made.
    pub(crate) counted: Counted,
    /// The namespace the function's name begins with, as `math` in `math.floor`, or `None` for a name with no namespace.
    pub(crate) namespace: Option<Namespace>,
}

/// What an instruction means by one string of a program.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Name {
    /// The library function of that name, when an instruction calls it or reads a variable of the name.
    pub(crate) function: Option<Linkage>,
    /// The scene or function of that name, which a read of a variable of the name falls back to.
    pub(crate) flow: Option<SymbolId>,
    /// The global of that name, when an instruction reads or writes a variable of the name.
    pub(crate) global: Option<LinkedGlobal>,
    /// Whether an instruction pushes the string as story text.
    pub(crate) story_text: bool,
    /// Whether the string is the name of the table of globals.
    pub(crate) globals_table: bool,
    /// Whether the string is a dotted name, as `math.floor` is: a read of it reads the variable its first part names and indexes that by each part after it.
    pub(crate) dotted: bool,
    /// Whether the library holds a constant or a namespace of that name, when an instruction reads a variable of the name.
    pub(crate) library_value: bool,
    /// Whether a read of the name is what the library holds under it whatever the table of globals holds: the library holds a function, a constant or a namespace of the name, no instruction of the program assigns a variable of the name's first part, and the script has no scene or function of that part's name or of the whole. Luau reads such a name once, when the script loads, and reads every other through the table of globals each time.
    pub(crate) imported: bool,
}

/// Where a symbol stands, and how many values the code there takes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Target {
    /// What the program defines the symbol as.
    pub(crate) kind: SymbolKind,
    /// The first instruction that runs there: the top of a scene or a branch, the entry of a function, or a label.
    pub(crate) position: Position,
    /// How many values the code there binds: the parameters of a flow, and the variables a function captured. A label binds none.
    pub(crate) bindings: usize,
    /// Whether the last parameter is `...`, which takes every argument past the others.
    pub(crate) variadic: bool,
}

impl Target {
    /// Whether the symbol is a scene or a branch, whose locals live in scopes of their own.
    pub(crate) const fn is_scene_or_branch(&self) -> bool {
        matches!(self.kind, SymbolKind::Scene | SymbolKind::Branch)
    }
}

/// A global a story begins with a slot for.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct GlobalName {
    /// The global's name.
    pub(crate) name: Box<[u8]>,
    /// The bit of the namespace the global shadows once it has a value, where it is the name of one.
    pub(crate) namespace: Option<u8>,
}

/// One way in which an instruction names something by a string.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Use {
    /// It pushes the string as story text.
    StoryText,
    /// It reads the variable the string names.
    Read,
    /// It writes a local that it declares.
    Declare,
    /// It writes a variable that is no local of its own making, so the program assigns the name.
    Assign,
    /// It takes a reference to the variable the string names.
    Refer,
    /// It calls the library function the string names.
    Call,
}

/// What the instructions of one statement name, by the strings and the ways they name it, in their order.
type Uses = Arc<[(StringIndex, Use)]>;

/// The tags of a program, or its directives, each as a line shows it, or `None` for one that no line can show.
type Shown<T> = Box<[Option<Arc<T>>]>;

/// What linking resolved of one program against one library.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Linked {
    /// What each statement of the program names, in the order of their chunks.
    statements: Box<[(ChunkId, Uses)]>,
    names: Box<[Name]>,
    tags: Shown<CompiledTag>,
    directives: Shown<CompiledDirective>,
    targets: Box<[Option<Target>]>,
    globals: Box<[GlobalName]>,
    flows: BTreeMap<Box<[u8]>, SymbolId>,
}

impl Linked {
    /// What an instruction means by the string `string`.
    pub(crate) fn name(&self, string: StringIndex) -> Name {
        self.names.get(string.get()).copied().unwrap_or_default()
    }

    /// What every string of the program means, in the order of the program's string table.
    pub(crate) fn names(&self) -> &[Name] {
        &self.names
    }

    /// Where `symbol` stands, or `None` for a symbol that the program defines nowhere or that is no place a story goes to by its name, as an alternator and a choice are none.
    pub(crate) fn place(&self, symbol: SymbolId) -> Option<Target> {
        let symbol = usize::try_from(symbol.get()).ok()?;
        self.targets.get(symbol).copied().flatten()
    }

    /// Where the function `symbol` is entered, or `None` when the program defines no function of that symbol.
    pub(crate) fn target(&self, symbol: SymbolId) -> Option<Target> {
        let place = self.place(symbol);
        place.filter(|place| place.kind == SymbolKind::Function)
    }

    /// The scene or function named `name`, or `None` when the program has none of that name.
    pub(crate) fn function(&self, name: &[u8]) -> Option<SymbolId> {
        self.flows.get(name).copied()
    }

    /// The name after `name` among those of the program's scenes and functions that a script can write, in the order of their bytes, or the first where that is `None`.
    pub(crate) fn name_after(&self, name: Option<&[u8]>) -> Option<&[u8]> {
        let from = name.map_or(Bound::Unbounded, Bound::Excluded);
        let mut names = self.flows.range::<[u8], _>((from, Bound::Unbounded));
        let written = names.find(|(name, _)| is_script_name(name));
        written.map(|(name, _)| &**name)
    }

    /// The tag at `index` of the program's, or `None` when it holds no such tag.
    pub(crate) fn tag(&self, index: u32) -> Option<Arc<CompiledTag>> {
        self.tags.get(index as usize)?.clone()
    }

    /// The directive at `index` of the program's, or `None` when it holds no such directive.
    pub(crate) fn directive(&self, index: u32) -> Option<Arc<CompiledDirective>> {
        self.directives.get(index as usize)?.clone()
    }

    /// The globals a story begins with slots for, in the order of their slots, each at the place that its [`LinkedGlobal`] gives.
    pub(crate) fn globals(&self) -> &[GlobalName] {
        &self.globals
    }

    /// What linking resolves of `program`, the next version of `was`, which this was resolved of, against the same library. It is what [`link`] gives.
    ///
    /// # Errors
    ///
    /// Those of [`link`].
    pub(crate) fn updated(
        &self,
        was: &Program,
        program: &Program,
        library: &Library,
    ) -> Result<Self, LinkError> {
        if !program.continues(was) {
            return link(program, library);
        }
        let tags = grown(&self.tags, program.tags(), tag_of);
        let directives = grown(&self.directives, program.directives(), directive_of);
        let mut held = self.statements.iter().peekable();
        let statements = program.chunks().map(|chunk| {
            while held.next_if(|(id, _)| *id < chunk.id()).is_some() {}
            let shared = was.chunk(chunk.id());
            let shared = shared.is_some_and(|was| Arc::ptr_eq(was, chunk));
            let uses = held.next_if(|(id, _)| *id == chunk.id());
            match uses.filter(|_| shared) {
                Some((id, uses)) => Ok((*id, Arc::clone(uses))),
                None => Ok((chunk.id(), uses_of(chunk, &tags, &directives)?)),
            }
        });
        let statements = statements.collect::<Result<_, _>>()?;
        resolve(program, library, statements, tags, directives)
    }
}

/// Whether a script can write `name` for something of its own to call or read: a name that begins with two underscores is the compiler's.
pub(super) fn is_script_name(name: &[u8]) -> bool {
    !name.starts_with(b"__")
}

/// Resolves what the instructions of `program` name against `library`.
///
/// # Errors
///
/// [`LinkError::UnknownFunction`] when the program calls a function that `library` does not hold, and [`LinkError::Instruction`] when it holds an instruction this VM does not run yet.
pub(crate) fn link(program: &Program, library: &Library) -> Result<Linked, LinkError> {
    let tags = grown(&[], program.tags(), tag_of);
    let directives = grown(&[], program.directives(), directive_of);
    let statements = program.chunks().map(|chunk| {
        let uses = uses_of(chunk, &tags, &directives)?;
        Ok((chunk.id(), uses))
    });
    let statements = statements.collect::<Result<_, _>>()?;
    resolve(program, library, statements, tags, directives)
}

/// What `held` has of the first of `entries`, and what `read` makes of each after those.
fn grown<T>(
    held: &[Option<Arc<T>>],
    entries: &[Data],
    read: impl Fn(&Data) -> Option<T>,
) -> Shown<T> {
    let added = entries.iter().skip(held.len());
    let added = added.map(|entry| read(entry).map(Arc::new));
    held.iter().cloned().chain(added).collect()
}

/// What the instructions of the statement `chunk` name.
///
/// # Errors
///
/// [`LinkError::Instruction`] for the first instruction that this VM does not run.
fn uses_of(
    chunk: &Chunk,
    tags: &[Option<Arc<CompiledTag>>],
    directives: &[Option<Arc<CompiledDirective>>],
) -> Result<Uses, LinkError> {
    let mut uses = Vec::new();
    for (index, instruction) in (0..).zip(chunk.code()) {
        let named = match named_by(*instruction) {
            Named::Nothing => None,
            Named::Mark(mark) if is_read(mark, tags, directives) => None,
            Named::String(string, by) => Some((string, by)),
            Named::Mark(_) | Named::NotRun => {
                return Err(LinkError::Instruction {
                    address: chunk.address(index),
                });
            }
        };
        uses.extend(named.filter(|named| !uses.contains(named)));
    }
    Ok(uses.into())
}

/// What an instruction names.
#[derive(Clone, Copy, Debug)]
enum Named {
    /// Nothing that linking resolves.
    Nothing,
    /// Something by a string.
    String(StringIndex, Use),
    /// A mark of a line.
    Mark(Mark),
    /// The VM does not run the instruction.
    NotRun,
}

/// Resolves what the instructions of `program` name together, where `statements` says what those of each statement do.
///
/// # Errors
///
/// [`LinkError::UnknownFunction`] when the program calls a function that `library` does not hold.
fn resolve(
    program: &Program,
    library: &Library,
    statements: Box<[(ChunkId, Uses)]>,
    tags: Shown<CompiledTag>,
    directives: Shown<CompiledDirective>,
) -> Result<Linked, LinkError> {
    let mut linker = Linker {
        program,
        library,
        names: vec![Name::default(); program.strings().len()],
        globals: Vec::new(),
        slots: BTreeMap::new(),
        namespaces: BTreeMap::new(),
        flows: flows_by_name(program),
        assigned: BTreeSet::new(),
    };
    let mut resolved = vec![0_u8; program.strings().len()];
    let mut named = Vec::new();
    for (string, by) in statements.iter().flat_map(|(_, uses)| &**uses) {
        let Some(ways) = resolved.get_mut(string.get()) else {
            continue;
        };
        let way = 1 << (*by as u8);
        if *ways & way != 0 {
            continue;
        }
        if *ways == 0 {
            named.push(*string);
        }
        *ways |= way;
        linker.name(*string, *by)?;
    }
    for string in named {
        let written = place::parse(linker.bytes(string));
        let first = written.first;
        let script = linker.assigned.contains(first) || linker.flows.contains_key(first);
        let Some(name) = linker.names.get_mut(string.get()) else {
            continue;
        };
        name.dotted = !written.members.is_empty();
        name.globals_table = first == GLOBALS_TABLE && !name.dotted;
        let held = name.function.is_some() || name.library_value;
        name.imported = held && name.flow.is_none() && !script;
    }
    let symbols = u32::try_from(program.symbol_count()).unwrap_or(u32::MAX);
    let targets = (0..symbols).map(|number| target_of(program, number));
    let flows = linker.flows.iter();
    Ok(Linked {
        statements,
        names: linker.names.into_boxed_slice(),
        tags,
        directives,
        targets: targets.collect(),
        globals: linker.globals.into_boxed_slice(),
        flows: flows
            .map(|(name, symbol)| (Box::from(*name), *symbol))
            .collect(),
    })
}

/// The scenes and functions of `program` by their names.
fn flows_by_name(program: &Program) -> BTreeMap<&[u8], SymbolId> {
    let flows = program.flows().iter();
    let flows = flows.filter_map(|sequence| match program.sequence(*sequence)?.place() {
        Place::Flow {
            symbol,
            kind: SymbolKind::Scene | SymbolKind::Function,
            ..
        } => Some((program.symbol_name(symbol)?, symbol)),
        Place::Flow {
            kind:
                SymbolKind::Branch | SymbolKind::Label | SymbolKind::Alternator | SymbolKind::Choice,
            ..
        }
        | Place::Declarations { .. }
        | Place::Block { .. } => None,
    });
    flows.collect()
}

/// Where the symbol numbered `number` stands: at its entry, as a function and a label do, or at the top of its sequence, as a scene and a branch do. `None` when the program defines the symbol nowhere or gives it no place.
fn target_of(program: &Program, number: u32) -> Option<Target> {
    let symbol = program.symbol(number)?;
    let definition = program.definition(symbol)?;
    let kind = definition.kind?;
    let (sequence, place, instruction) = match (definition.entry, definition.sequence) {
        (Some(entry), _) => {
            let (sequence, place) = program.holder(entry.chunk())?;
            (sequence, place, entry.offset() / 2)
        }
        (None, Some(sequence)) if kind != SymbolKind::Function => {
            (program.sequence(sequence)?, 0, 0)
        }
        (None, _) => return None,
    };
    let chunk = sequence.chunks().get(place);
    let code = chunk.and_then(|chunk| chunk.code().get(instruction as usize..));
    let code = code.unwrap_or_default();
    let bound = |instruction: &&Instruction| matches!(instruction, Instruction::SetVar { .. });
    let variadic = matches!(
        code.first(),
        Some(Instruction::SetVar { assignment, .. }) if assignment.keeps_every_value()
    );
    Some(Target {
        kind,
        position: Position::new(sequence.id(), place, instruction),
        bindings: code.iter().take_while(bound).count(),
        variadic,
    })
}

/// What `instruction` names.
const fn named_by(instruction: Instruction) -> Named {
    match instruction {
        Instruction::Str {
            string,
            form: StrForm::StoryText,
        } => Named::String(string, Use::StoryText),
        Instruction::GetVar(name) | Instruction::JumpVar(name) | Instruction::TunnelVar(name) => {
            Named::String(name, Use::Read)
        }
        Instruction::SetVar { name, assignment } if !assignment.is_root_slotted() => {
            let is_local = assignment.declares() && !assignment.is_global();
            Named::String(name, if is_local { Use::Declare } else { Use::Assign })
        }
        Instruction::VarPtr {
            name,
            scope: PointerScope::Nearest | PointerScope::Global,
        } => Named::String(name, Use::Refer),
        Instruction::CallStd { name, .. } | Instruction::Native { name, .. } => {
            Named::String(name, Use::Call)
        }
        Instruction::Run(mark) => Named::Mark(mark),
        Instruction::LineStart(_)
        | Instruction::Text(_)
        | Instruction::Newline
        | Instruction::Out
        | Instruction::BeginTag
        | Instruction::EndTag
        | Instruction::Tag(_)
        | Instruction::BeginString
        | Instruction::EndString(_)
        | Instruction::Str {
            form: StrForm::String,
            ..
        }
        | Instruction::Int(_)
        | Instruction::Num(_)
        | Instruction::Const(_)
        | Instruction::Sym(_)
        | Instruction::MakeTable { .. }
        | Instruction::MakeClosure { .. }
        | Instruction::Dup
        | Instruction::Pop
        | Instruction::Pack(_)
        | Instruction::Unpack(_)
        | Instruction::DeclareValue(_)
        | Instruction::GuardValue { .. }
        | Instruction::Index
        | Instruction::StoreIndex
        | Instruction::BeginScope
        | Instruction::EndScope
        | Instruction::Intrinsic(_)
        | Instruction::Jump { .. }
        | Instruction::JumpIfFalse { .. }
        | Instruction::JumpIfKeep { .. }
        | Instruction::Call { .. }
        | Instruction::CallVar { .. }
        | Instruction::CallValue { .. }
        | Instruction::CallMethod { .. }
        | Instruction::Return
        | Instruction::EnterBlock(_)
        | Instruction::Leave(_)
        | Instruction::GetCount(_)
        | Instruction::VisitIndex(_)
        | Instruction::ShuffleIndex(_)
        | Instruction::CountOf(_)
        | Instruction::Visit(_)
        | Instruction::JumpSym { .. }
        | Instruction::Tunnel { .. }
        | Instruction::TunnelReturn
        | Instruction::Thread { .. }
        | Instruction::Choice { .. }
        | Instruction::Done(_)
        | Instruction::End => Named::Nothing,
        Instruction::VarPtr {
            scope: PointerScope::RootSlot,
            ..
        }
        | Instruction::SetVar { .. } => Named::NotRun,
    }
}

/// Whether the tag or the directive that `mark` names is one that a line can show.
fn is_read(
    mark: Mark,
    tags: &[Option<Arc<CompiledTag>>],
    directives: &[Option<Arc<CompiledDirective>>],
) -> bool {
    let at = |index: u32| index as usize;
    match mark {
        Mark::Tag(tag) => tags.get(at(tag)).is_some_and(Option::is_some),
        Mark::Directive(directive) | Mark::DirectiveOpen(directive) => {
            directives.get(at(directive)).is_some_and(Option::is_some)
        }
        Mark::Raw(_) | Mark::ValueOpen | Mark::ValueClose | Mark::DirectiveClose => true,
    }
}

/// The tables a linking fills as it goes through what a program's instructions name.
struct Linker<'program> {
    program: &'program Program,
    library: &'program Library,
    names: Vec<Name>,
    globals: Vec<GlobalName>,
    slots: BTreeMap<Vec<u8>, LinkedGlobal>,
    namespaces: BTreeMap<&'program [u8], u8>,
    flows: BTreeMap<&'program [u8], SymbolId>,
    assigned: BTreeSet<Vec<u8>>,
}

impl<'program> Linker<'program> {
    /// Resolves what the string `string` names where an instruction names something by it as `by` says.
    fn name(&mut self, string: StringIndex, by: Use) -> Result<(), LinkError> {
        match by {
            Use::StoryText => {
                if let Some(name) = self.names.get_mut(string.get()) {
                    name.story_text = true;
                }
            }
            Use::Read => self.read(string),
            Use::Declare | Use::Refer => self.refer(string),
            Use::Assign => {
                let written = place::parse(self.bytes(string)).path();
                self.assigned.insert(written);
                self.refer(string);
            }
            Use::Call => self.function(string)?,
        }
        Ok(())
    }

    /// The bytes of the string `string` of the program.
    fn bytes(&self, string: StringIndex) -> &'program [u8] {
        self.program.strings().get(string).unwrap_or_default()
    }

    /// The slot of the global named `name`, which is given one when it has none.
    fn slot(&mut self, name: &[u8]) -> Option<LinkedGlobal> {
        if let Some(slot) = self.slots.get(name) {
            return Some(*slot);
        }
        let slot = u32::try_from(self.globals.len()).ok().map(LinkedGlobal)?;
        self.globals.push(GlobalName {
            name: name.into(),
            namespace: None,
        });
        self.slots.insert(name.to_vec(), slot);
        Some(slot)
    }

    /// Resolves the variable that an instruction reads by the string `name`: its global's slot, unless the name is dotted and so is no variable's own name, and what a read of it falls back to.
    fn read(&mut self, name: StringIndex) {
        let written = place::parse(self.bytes(name));
        if written.members.is_empty() {
            self.variable(name, written.first);
        }
        self.fallbacks(name, &written);
    }

    /// Resolves the variable that an instruction writes or takes a reference to by the string `name`, which it names by its whole spelling without the mark, dots included: only a read takes a dotted name apart.
    fn refer(&mut self, name: StringIndex) {
        let written = place::parse(self.bytes(name)).path();
        self.variable(name, &written);
    }

    /// Gives the variable that the string `name` names the slot of its global, which is named `global`: the string without the mark of a declaration, since a global never carries one.
    fn variable(&mut self, name: StringIndex, global: &[u8]) {
        let slot = self.slot(global);
        if let Some(held) = self.names.get_mut(name.get()) {
            held.global = slot;
        }
    }

    /// Resolves what a read of the variable `name`, which is written as `written`, falls back to where the story holds no variable of the name: the scene or function of that name, and the library function of that name. Both are named without the mark of a declaration.
    fn fallbacks(&mut self, name: StringIndex, written: &Placed<'program>) {
        let path = written.path();
        let flow = self.flows.get(path.as_slice()).copied();
        let namespace = (!written.members.is_empty()).then_some(written.first);
        let function = self.linkage(&path, namespace);
        let library_value = is_script_name(&path) && self.library.holds_value(&path);
        if let Some(held) = self.names.get_mut(name.get()) {
            held.flow = flow;
            held.library_value = library_value;
            held.function = held.function.or(function);
        }
    }

    /// Resolves the library function that an instruction calls by the string `name`.
    fn function(&mut self, name: StringIndex) -> Result<(), LinkError> {
        let bytes = self.bytes(name);
        let unknown = || LinkError::UnknownFunction {
            name: String::from_utf8_lossy(bytes).into_owned(),
        };
        let dot = bytes.iter().position(|byte| *byte == b'.');
        let namespace = dot.and_then(|dot| bytes.get(..dot));
        let function = self.linkage(bytes, namespace).ok_or_else(unknown)?;
        if let Some(held) = self.names.get_mut(name.get()) {
            held.function = Some(function);
        }
        Ok(())
    }

    /// The library function named `name` as an instruction calls it, or `None` when the library holds none. `namespace` is the part of the name before its first dot, where it has one.
    fn linkage(&mut self, name: &[u8], namespace: Option<&'program [u8]>) -> Option<Linkage> {
        let id = self.library.find(name)?;
        let builtin = self.library.builtin(id)?;
        let namespace = namespace.and_then(|namespace| self.namespace(namespace));
        Some(Linkage {
            id,
            parameters: builtin.parameters(),
            counted: builtin.counted(),
            namespace,
        })
    }

    /// The namespace named `name`, whose global is given a slot and whose bit is the next one where it has none.
    fn namespace(&mut self, name: &'program [u8]) -> Option<Namespace> {
        let global = self.slot(name)?;
        let next = u8::try_from(self.namespaces.len()).unwrap_or(LAST_NAMESPACE);
        let bit = *self
            .namespaces
            .entry(name)
            .or_insert(next.min(LAST_NAMESPACE));
        if let Some(held) = self.globals.get_mut(global.index()) {
            held.namespace = Some(bit);
        }
        Some(Namespace { bit, global })
    }
}

#[cfg(test)]
mod tests {
    use alloc::string::ToString;
    use alloc::vec::Vec;

    use spark_corpus::{Area, Code, Function, Packed};
    use spark_program::{NativeForm, Program};

    use super::{LAST_NAMESPACE, Linked, link};
    use crate::error::LinkError;
    use crate::fixture::{library, type_of};
    use crate::native::{Builtin, Counted, Library, Parameters};

    fn linked(packed: &Packed, library: &Library) -> (Program, Result<Linked, LinkError>) {
        let program = Program::from_bytes(&packed.pack()).unwrap();
        let linked = link(&program, library);
        (program, linked)
    }

    /// What `linked` holds for the string `name` of `program`.
    fn named(program: &Program, linked: &Linked, name: &str) -> super::Name {
        let mut strings = program.strings().iter();
        let index = strings.position(|held| held == name.as_bytes()).unwrap();
        linked.names()[index]
    }

    fn native(name: &str) -> Code {
        Code::Native {
            name: name.into(),
            arguments: 1,
            form: NativeForm::Call,
        }
    }

    #[test]
    fn a_name_an_instruction_reads_or_writes_has_the_slot_of_its_global() {
        let packed = Packed::of_scene(&[
            Code::Int(1),
            Code::set("score"),
            Code::get("lives"),
            Code::get("_G"),
            Code::str("text"),
            Code::Done,
        ]);

        let (program, linked) = linked(&packed, &library());
        let linked = linked.unwrap();

        let slot = |name: &str| named(&program, &linked, name).global;
        let globals: Vec<&[u8]> = linked
            .globals()
            .iter()
            .map(|global| &*global.name)
            .collect();
        assert_eq!(globals, [&b"score"[..], b"lives", b"_G"]);
        assert_eq!(slot("score").map(|slot| slot.index()), Some(0));
        assert_eq!(slot("lives").map(|slot| slot.index()), Some(1));
        assert_eq!(slot("text"), None);
        assert!(named(&program, &linked, "_G").globals_table);
        assert!(!named(&program, &linked, "score").globals_table);
    }

    #[test]
    fn a_name_read_as_a_variable_falls_back_to_the_function_of_that_name() {
        let mut packed = Packed::of_scene(&[
            Code::get("helper"),
            Code::get("pcall"),
            Code::get("nowhere"),
            Code::Done,
        ]);
        packed.function(Function::named("helper").parameters(&["a", "b"]).variadic());

        let (program, linked) = linked(&packed, &library());
        let linked = linked.unwrap();

        let helper = named(&program, &linked, "helper").flow.unwrap();
        let target = linked.target(helper).unwrap();
        assert_eq!(linked.function(b"helper"), Some(helper));
        assert_eq!((target.bindings, target.variadic), (3, true));
        assert!(named(&program, &linked, "pcall").function.is_some());
        assert_eq!(named(&program, &linked, "pcall").flow, None);
        assert_eq!(
            named(&program, &linked, "nowhere"),
            super::Name {
                global: named(&program, &linked, "nowhere").global,
                ..super::Name::default()
            }
        );
    }

    #[test]
    fn a_library_s_name_is_imported_unless_the_program_assigns_it_or_defines_a_function_of_it() {
        let mut library = library();
        library.define("math.floor", Builtin::new(type_of));
        library.define("string.rep", Builtin::new(type_of));
        let mut packed = Packed::of_scene(&[
            Code::get("pcall"),
            Code::get("select"),
            Code::get("error"),
            Code::get("assert"),
            Code::get("type"),
            Code::get("nowhere"),
            Code::get("math.floor"),
            Code::get("math.nope"),
            Code::get("string.rep"),
            Code::Nil,
            Code::local("error"),
            Code::Nil,
            Code::global("assert"),
            Code::Done,
        ]);
        let assigns = [
            Code::Nil,
            Code::set("select"),
            Code::Nil,
            Code::set("string"),
            Code::Void,
            Code::Return,
        ];
        packed.function(Function::named("never").body(&assigns));
        packed.function(Function::named("type"));

        let (program, linked) = linked(&packed, &library);
        let linked = linked.unwrap();

        let imported = |name: &str| named(&program, &linked, name).imported;
        let dotted = |name: &str| named(&program, &linked, name).dotted;
        assert!(imported("pcall"));
        assert!(imported("error"), "a local of the name is no assignment");
        assert!(imported("math.floor"));
        assert!(!imported("select"), "an instruction assigns it");
        assert!(!imported("assert"), "an instruction declares the global");
        assert!(!imported("type"), "the script has a function of the name");
        assert!(!imported("nowhere"), "the library holds none");
        assert!(!imported("math.nope"), "the library holds none");
        assert!(
            !imported("string.rep"),
            "an instruction assigns its first part"
        );
        assert!(dotted("math.floor") && dotted("math.nope") && dotted("string.rep"));
        assert!(!dotted("pcall") && !dotted("nowhere"));
        assert_eq!(named(&program, &linked, "math.floor").global, None);
    }

    #[test]
    fn a_marked_name_is_linked_as_the_name_without_its_mark() {
        let mut library = library();
        library.define("math.floor", Builtin::new(type_of));
        let mut packed = Packed::of_scene(&[
            Code::get("total~global"),
            Code::get("n~1,"),
            Code::get("pcall~global"),
            Code::get("select"),
            Code::get("helper~2"),
            Code::get("_G~global"),
            Code::get("_G~1.x"),
            Code::get("math~global.floor"),
            Code::Nil,
            Code::set("select~global"),
            Code::Nil,
            Code::local("error~1"),
            Code::Done,
        ]);
        packed.function(Function::named("helper"));

        let (program, linked) = linked(&packed, &library);
        let linked = linked.unwrap();

        let name = |name: &str| named(&program, &linked, name);
        let globals: Vec<&[u8]> = linked
            .globals()
            .iter()
            .map(|global| &*global.name)
            .collect();
        assert_eq!(
            globals,
            [
                &b"total"[..],
                b"n",
                b"pcall",
                b"select",
                b"helper",
                b"_G",
                b"math",
                b"error"
            ]
        );
        assert_eq!(
            name("total~global").global.map(|slot| slot.index()),
            Some(0)
        );
        assert_eq!(name("n~1,").global.map(|slot| slot.index()), Some(1));
        assert!(name("pcall~global").imported);
        assert!(!name("select").imported, "a marked name assigns it");
        assert!(name("helper~2").flow.is_some());
        assert!(name("_G~global").globals_table);
        assert!(name("_G~1.x").dotted && !name("_G~1.x").globals_table);
        assert!(name("math~global.floor").dotted && name("math~global.floor").imported);
        assert_eq!(name("math~global.floor").global, None);
    }

    #[test]
    fn a_dotted_name_that_is_written_or_referred_to_is_a_variable_of_its_whole_spelling() {
        let mut library = library();
        library.define("math.floor", Builtin::new(type_of));
        library.define("math.abs", Builtin::new(type_of));
        let packed = Packed::of_scene(&[
            Code::get("math.abs"),
            Code::Nil,
            Code::set("math.floor"),
            Code::Nil,
            Code::set("a~1.b"),
            Code::var_ptr("c.d"),
            Code::get("e.f"),
            Code::Done,
        ]);

        let (program, linked) = linked(&packed, &library);
        let linked = linked.unwrap();

        let name = |name: &str| named(&program, &linked, name);
        let slot = |written: &str| name(written).global.map(|slot| slot.index());
        let globals: Vec<&[u8]> = linked
            .globals()
            .iter()
            .map(|global| &*global.name)
            .collect();
        assert_eq!(globals, [&b"math"[..], b"math.floor", b"a.b", b"c.d"]);
        assert_eq!(slot("math.floor"), Some(1));
        assert_eq!(slot("a~1.b"), Some(2));
        assert_eq!(slot("c.d"), Some(3));
        assert_eq!(slot("e.f"), None);
        assert_eq!(slot("math.abs"), None);
        assert!(name("math.abs").imported, "no write names `math`");
    }

    #[test]
    fn a_call_through_a_variable_links_nothing_of_the_name_it_carries() {
        let called = |name: &str| Code::CallVar {
            name: name.into(),
            arguments: 0,
        };
        let packed = Packed::of_scene(&[called("lone"), called("pcall"), Code::Done]);

        let (program, linked) = linked(&packed, &library());
        let linked = linked.unwrap();

        assert!(linked.globals().is_empty());
        assert_eq!(named(&program, &linked, "lone").global, None);
        assert_eq!(named(&program, &linked, "pcall").global, None);
        assert_eq!(named(&program, &linked, "pcall").function, None);
    }

    #[test]
    fn a_library_function_an_instruction_calls_is_linked_with_how_it_is_called() {
        let mut library = library();
        library.define("math.floor", Builtin::new(type_of).taking(1));
        library.define("math.ceil", Builtin::new(type_of).uncounted());
        library.define("string.len", Builtin::new(type_of));
        let packed = Packed::of_scene(&[
            native("math.floor"),
            native("math.ceil"),
            native("string.len"),
            Code::call_std("type", 1),
            Code::Done,
        ]);

        let (program, linked) = linked(&packed, &library);
        let linked = linked.unwrap();

        let function = |name: &str| named(&program, &linked, name).function.unwrap();
        let (floor, ceil, length) = (
            function("math.floor"),
            function("math.ceil"),
            function("string.len"),
        );
        assert_eq!(
            (floor.parameters, floor.counted),
            (Parameters::Fixed(1), Counted::Call)
        );
        assert_eq!(
            (ceil.parameters, ceil.counted),
            (Parameters::Written, Counted::Nothing)
        );
        assert_eq!(floor.namespace, ceil.namespace);
        assert_ne!(floor.namespace, length.namespace);
        assert_eq!(function("type").namespace, None);
        let shadowed = linked.globals().iter().map(|global| global.namespace);
        assert_eq!(shadowed.collect::<Vec<_>>(), [Some(0), Some(1)]);
    }

    #[test]
    fn every_namespace_past_the_set_s_last_bit_shares_that_bit() {
        let mut library = Library::new();
        let names: Vec<_> = (0..70)
            .map(|number| alloc::format!("n{number}.f"))
            .collect();
        for name in &names {
            library.define(name, Builtin::new(type_of));
        }
        let code: Vec<Code> = names.iter().map(|name| native(name)).collect();

        let (program, linked) = linked(&Packed::of_scene(&code), &library);
        let linked = linked.unwrap();

        let bit = |name: &str| {
            let function = named(&program, &linked, name).function.unwrap();
            function.namespace.unwrap().bit
        };
        assert_eq!(bit("n0.f"), 0);
        assert_eq!(bit("n62.f"), 62);
        assert_eq!(bit("n63.f"), LAST_NAMESPACE);
        assert_eq!(bit("n69.f"), LAST_NAMESPACE);
    }

    #[test]
    fn a_program_that_calls_a_function_the_library_does_not_hold_is_refused_by_its_name() {
        let packed = Packed::of_scene(&[native("math.nowhere"), Code::Done]);

        let (_, linked) = linked(&packed, &library());

        let refused = linked.unwrap_err();
        assert_eq!(
            refused,
            LinkError::UnknownFunction {
                name: "math.nowhere".to_string()
            }
        );
    }

    /// What `link` gives for `program` with a library that holds whatever the program calls, which `held` grows into.
    fn linked_with(program: &Program, held: &mut Library) -> Option<Linked> {
        loop {
            match link(program, held) {
                Ok(linked) => return Some(linked),
                Err(LinkError::UnknownFunction { name }) => {
                    held.define(&name, Builtin::new(type_of));
                }
                Err(LinkError::Instruction { .. }) => return None,
            }
        }
    }

    #[test]
    fn what_an_update_leaves_linked_is_what_linking_its_program_afresh_gives() {
        let mut updated = 0;
        for area in spark_corpus::areas().unwrap() {
            for case in Area::read(&area).unwrap().case_names() {
                let updates = spark_corpus::updates(&area, case).unwrap();
                if updates.is_empty() {
                    continue;
                }
                let packed = spark_corpus::program(&area, case).unwrap();
                let mut was = Program::from_bytes(&packed).unwrap();
                let mut library = library();
                let mut linked = linked_with(&was, &mut library);
                for update in updates {
                    let next = was.with_update(&update.update).unwrap();
                    let fresh = linked_with(&next, &mut library);
                    if let Some(linked) = &linked {
                        let next = linked.updated(&was, &next, &library).ok();
                        assert_eq!(next, fresh, "{area}/{case}, step {}", update.step);
                        updated += 1;
                    }
                    (was, linked) = (next, fresh);
                }
            }
        }
        assert!(updated > 0);
    }
}
