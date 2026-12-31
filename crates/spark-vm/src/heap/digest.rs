//! What a heap held at one time, as a number that two states share where no script can tell them apart.
//!
//! An object has no name that every state gives it: a story that reaches one place by two ways has made the objects it holds there twice, under other ids. So an object is named by how it is reached. The roots of a state are numbered, and [`Digests`] goes through them in order. An object belongs to the first root that reaches it, and its number there is its place among the objects of that root, breadth first. What a root holds is hashed with each object it refers to written as that pair, so the hash says which references lead to one object and which to two. A state's digest is the sum of what each root's hash comes to, and it follows nothing that no root reaches, whatever a snapshot names.
//!
//! # What it costs
//!
//! A root whose objects and references are as they were in another state has the hash it had there. [`Digests`] keeps what every root of one state came to, and [`Digests::with`] gives the digest of a state that differs from it in known places by hashing again the roots it cannot rely on: those that hold what changed, those that lost an object to an earlier root, and those that refer to an object whose name is another now. The answer is the one that hashing everything gives.
//!
//! # What is left out
//!
//! A field that the host wrote is no part of the story, and is passed over with its key. A key whose value was cleared keeps its place in a table, which a script can tell from the order of a walk. Where such a key is an object, it is written by its name if a root reaches the object and as a cleared object otherwise, so a digest never depends on whether the heap has collected it.

use alloc::collections::{BTreeMap, BTreeSet};
use alloc::vec::Vec;

use spark_program::Address;

use super::index::mix;
use super::strings::hash_of;
use super::{
    CellId, ClosureId, Heap, IteratorId, Kept, StringId, Table, TableId, TableVersionId, TextId,
    TupleId, UserdataId,
};
use crate::entries::Layered;
use crate::story_part::StoryPart;
use crate::value::{SurfaceValue, SymbolRef, Value};

/// What a hash is moved on by between two numbers, so that a run of zeros is told from a shorter one.
const STEP: u64 = 0x9e37_79b9_7f4a_7c15;

/// The number of the root that comes after every numbered one: where the story stood.
const LAST: u32 = u32::MAX;

/// Something that a digest names by how it is reached.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Object {
    Table(TableId),
    Cell(CellId),
    Closure(ClosureId),
    Tuple(TupleId),
    Text(TextId),
    Iterator(IteratorId),
    Userdata(UserdataId),
}

/// The name of an object in one state: the root it belongs to, and its place among the root's objects.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Name {
    root: u32,
    place: usize,
}

/// Something whose state a digest follows.
pub(crate) trait Digest {
    /// Writes everything of it that a script could tell, or that says how the story goes on.
    fn digest(&self, to: &mut Digester<'_, '_>);
}

/// The numbered roots of a state.
pub(crate) trait Roots {
    /// How many there are.
    fn count(&self) -> u32;

    /// Writes what the root `root` holds.
    fn write(&self, root: u32, to: &mut Digester<'_, '_>);
}

/// What a heap held when a snapshot was taken.
#[derive(Debug)]
pub(crate) struct Then<'heap> {
    heap: &'heap Heap,
    tables: Layered<'heap, TableId, TableVersionId>,
    cells: Layered<'heap, CellId, Value>,
    /// The table a script reads its globals through, which is one thing in every state and is written without what it holds.
    globals: Option<TableId>,
}

/// What one root came to.
#[derive(Debug, Default)]
struct Rooted {
    hash: u64,
    /// The objects that belong to it, by their places.
    objects: Vec<Object>,
    /// The earlier roots whose objects it refers to.
    refers: BTreeSet<u32>,
    /// The cleared keys of its tables that are objects, in the order they were met.
    cleared: Vec<Object>,
}

/// What the numbered roots of one state came to, from which the digest of a state near it is found.
#[derive(Debug, Default)]
pub(crate) struct Digests {
    /// The sum of what the hash of each root comes to.
    sum: u64,
    roots: Vec<Rooted>,
    names: BTreeMap<Object, Name>,
    /// For each root whose objects others refer to, those others.
    referring: BTreeMap<u32, Vec<u32>>,
    /// The roots that hold a cleared key that is an object.
    clearing: Vec<u32>,
}

/// One pass over the roots of a state that have to be hashed.
struct Pass<'state> {
    then: &'state Then<'state>,
    known: &'state Digests,
    names: BTreeMap<Object, Name>,
    rooted: BTreeMap<u32, Rooted>,
    waiting: BTreeSet<u32>,
}

/// Writes one root into its hash.
pub(crate) struct Digester<'pass, 'state> {
    pass: &'pass mut Pass<'state>,
    root: u32,
    rooted: Rooted,
}

/// What `held` makes of the hash `hash`.
const fn joined(hash: u64, held: u64) -> u64 {
    mix(hash ^ held).wrapping_add(STEP)
}

/// What the hash of the root `root` adds to a digest.
const fn weight(root: u32, hash: u64) -> u64 {
    mix(joined(hash, root as u64))
}

/// Whether two values are the same one to the bit, which zero and negative zero are not.
pub(crate) fn is_same(first: Value, second: Value) -> bool {
    match (first, second) {
        (Value::Number(first), Value::Number(second)) => first.to_bits() == second.to_bits(),
        _ => first == second,
    }
}

impl Heap {
    /// What the heap held at the time of the newest of `layers`, which is the first of them, where the last keeps everything there was. `globals` is the table that the globals were read through then.
    pub(crate) fn then<'heap>(
        &'heap self,
        layers: &[&'heap Kept],
        globals: Option<TableId>,
    ) -> Then<'heap> {
        Then {
            heap: self,
            tables: Kept::tables_in(layers),
            cells: Kept::cells_in(layers),
            globals,
        }
    }
}

impl Then<'_> {
    /// The table as it was, or as it is where no layer names it.
    fn table(&self, table: TableId) -> Option<&Table> {
        let version = self.tables.get(table);
        let version = version.and_then(|version| self.heap.version(version));
        version.or_else(|| self.heap.table(table))
    }

    fn cell(&self, cell: CellId) -> Option<Value> {
        self.cells.get(cell).or_else(|| self.heap.cell(cell))
    }

    /// The tables and the cells that held something else at the time of the lowest layer, or were not there yet.
    fn changed(&self) -> impl Iterator<Item = Object> {
        let tables = self.tables.changed(|now, before| now == before);
        let cells = self.cells.changed(is_same);
        let tables = tables.map(Object::Table);
        tables.chain(cells.map(Object::Cell))
    }
}

impl Digests {
    /// What every root of `roots` comes to in the state that `then` is the heap of.
    pub(crate) fn of(then: &Then<'_>, roots: &dyn Roots) -> Self {
        let nothing = Self::default();
        let mut pass = Pass::over(then, &nothing);
        pass.waiting.extend(0..roots.count());
        pass.run(roots);
        let mut digests = Self {
            names: pass.names,
            ..Self::default()
        };
        for (root, rooted) in pass.rooted {
            digests.sum = digests.sum.wrapping_add(weight(root, rooted.hash));
            for earlier in &rooted.refers {
                digests.referring.entry(*earlier).or_default().push(root);
            }
            if !rooted.cleared.is_empty() {
                digests.clearing.push(root);
            }
            digests.roots.push(rooted);
        }
        digests
    }

    /// The digest of the state that `then` is the heap of, whose lowest layer is the state that these are of. `roots` are its numbered roots, `changed` those of them that hold something else than they did, and `last` is where the story stood.
    pub(crate) fn with(
        &self,
        then: &Then<'_>,
        roots: &dyn Roots,
        changed: impl Iterator<Item = u32>,
        last: &dyn Digest,
    ) -> u64 {
        let mut pass = Pass::over(then, self);
        pass.waiting.extend(changed);
        let known = u32::try_from(self.roots.len()).unwrap_or(LAST);
        pass.waiting.extend(known..roots.count());
        let objects = then.changed();
        let holding = objects.filter_map(|object| self.names.get(&object));
        pass.waiting.extend(holding.map(|name| name.root));
        pass.run(roots);
        let last = pass.hash(LAST, |to| last.digest(to));
        pass.rooted.insert(LAST, last);
        pass.sum()
    }
}

impl<'state> Pass<'state> {
    const fn over(then: &'state Then<'state>, known: &'state Digests) -> Self {
        Self {
            then,
            known,
            names: BTreeMap::new(),
            rooted: BTreeMap::new(),
            waiting: BTreeSet::new(),
        }
    }

    /// Hashes each root that waits, in order. One that takes an object from a later root, or whose objects are named otherwise than they were, has the roots that relied on them wait as well, which are all later ones.
    fn run(&mut self, roots: &dyn Roots) {
        while let Some(root) = self.waiting.pop_first() {
            let rooted = self.hash(root, |to| roots.write(root, to));
            let known = self.known;
            if let Some(before) = known.roots.get(root as usize)
                && !rooted.objects.starts_with(&before.objects)
            {
                let referring = known.referring.get(&root);
                self.waiting.extend(referring.into_iter().flatten());
            }
            self.rooted.insert(root, rooted);
        }
    }

    /// What the root `root` comes to, which `write` writes: what it holds itself, and then what each object that belongs to it holds.
    fn hash(&mut self, root: u32, write: impl FnOnce(&mut Digester<'_, '_>)) -> Rooted {
        let mut digester = Digester {
            pass: self,
            root,
            rooted: Rooted::default(),
        };
        write(&mut digester);
        let mut place: usize = 0;
        while let Some(object) = digester.rooted.objects.get(place).copied() {
            digester.object(object);
            place = place.saturating_add(1);
        }
        digester.rooted
    }

    /// The name of `object` for the root `root`, which refers to it and has `objects` by now. An object that belongs to no earlier root is the root's own from now on.
    fn name_for(&mut self, object: Object, root: u32, objects: &mut Vec<Object>) -> Name {
        if let Some(name) = self.names.get(&object) {
            return *name;
        }
        if let Some(name) = self.known.names.get(&object) {
            if name.root < root && !self.rooted.contains_key(&name.root) {
                return *name;
            }
            if name.root > root {
                self.waiting.insert(name.root);
            }
        }
        let name = Name {
            root,
            place: objects.len(),
        };
        objects.push(object);
        self.names.insert(object, name);
        name
    }

    /// The name of `object` once every root is hashed, or `None` where no root reaches it.
    fn name_of(&self, object: Object) -> Option<Name> {
        let known = || {
            let name = self.known.names.get(&object).copied()?;
            (!self.rooted.contains_key(&name.root)).then_some(name)
        };
        self.names.get(&object).copied().or_else(known)
    }

    /// What all the roots come to together, once each that has to be is hashed.
    fn sum(&self) -> u64 {
        let known = |root: u32| self.known.roots.get(root as usize);
        let mut sum = self.known.sum;
        for (root, rooted) in &self.rooted {
            if let Some(before) = known(*root) {
                sum = sum.wrapping_sub(weight(*root, before.hash));
            }
            sum = sum.wrapping_add(weight(*root, rooted.hash));
        }
        let kept = self.known.clearing.iter();
        let kept = kept.filter(|root| !self.rooted.contains_key(root));
        let kept = kept.filter_map(|root| Some((*root, known(*root)?)));
        let hashed = self.rooted.iter().map(|(root, rooted)| (*root, rooted));
        for (root, rooted) in kept.chain(hashed) {
            for (place, object) in rooted.cleared.iter().enumerate() {
                if let Some(name) = self.name_of(*object) {
                    let place = joined(joined(STEP, place as u64), u64::from(name.root));
                    sum = sum.wrapping_add(weight(root, joined(place, name.place as u64)));
                }
            }
        }
        sum
    }
}

impl<'state> Digester<'_, 'state> {
    /// Writes a number.
    pub(crate) const fn number(&mut self, number: u64) {
        self.rooted.hash = joined(self.rooted.hash, number);
    }

    /// Writes how many there are of something, or where something is.
    pub(crate) const fn count(&mut self, count: usize) {
        self.number(count as u64);
    }

    /// Writes whether something holds.
    pub(crate) const fn flag(&mut self, holds: bool) {
        self.number(holds as u64);
    }

    /// Writes what may not be there, with `some` where it is.
    pub(crate) fn option<T>(&mut self, held: Option<T>, some: impl FnOnce(&mut Self, T)) {
        self.flag(held.is_some());
        if let Some(held) = held {
            some(self, held);
        }
    }

    /// Writes how many `held` gives, and each with `one`.
    pub(crate) fn list<T>(
        &mut self,
        held: impl ExactSizeIterator<Item = T>,
        mut one: impl FnMut(&mut Self, T),
    ) {
        self.count(held.len());
        for held in held {
            one(self, held);
        }
    }

    /// Writes an address of the program.
    pub(crate) const fn address(&mut self, address: Address) {
        self.number(address.to_number().cast_unsigned());
    }

    /// Writes bytes.
    pub(crate) fn bytes(&mut self, bytes: &[u8]) {
        self.count(bytes.len());
        self.number(hash_of(bytes));
    }

    /// Writes a string of the heap.
    pub(crate) fn string(&mut self, string: StringId) {
        let hash = self.pass.then.heap.strings.hash(string.0);
        self.number(hash.unwrap_or_default());
    }

    /// Writes a value, where an object is its name.
    pub(crate) fn value(&mut self, value: Value) {
        match value {
            Value::Nil => self.number(0),
            Value::Void => self.number(1),
            Value::Bool(false) => self.number(2),
            Value::Bool(true) => self.number(3),
            Value::Number(number) => {
                self.number(4);
                let number = if number.is_nan() { f64::NAN } else { number };
                self.number(number.to_bits());
            }
            Value::String(string) => {
                self.number(5);
                self.string(string);
            }
            Value::Tag(string) => {
                self.number(6);
                self.string(string);
            }
            Value::Symbol(symbol) => {
                self.number(7);
                self.symbol(symbol);
            }
            Value::Builtin(builtin) => {
                self.number(8);
                self.count(builtin.index());
            }
            Value::Table(table) => self.table(table),
            Value::Closure(closure) => self.refer(Object::Closure(closure)),
            Value::Tuple(tuple) => self.refer(Object::Tuple(tuple)),
            Value::Text(text) => self.text(text),
            Value::Iterator(iterator) => self.refer(Object::Iterator(iterator)),
            Value::Userdata(userdata) => self.refer(Object::Userdata(userdata)),
            Value::VarPtr(cell) => self.cell(cell),
        }
    }

    /// Writes the name of a captured variable's cell.
    pub(crate) fn cell(&mut self, cell: CellId) {
        self.refer(Object::Cell(cell));
    }

    /// Writes the name of story text.
    pub(crate) fn text(&mut self, text: TextId) {
        self.refer(Object::Text(text));
    }

    /// Writes the name of a table.
    pub(crate) fn table(&mut self, table: TableId) {
        if self.pass.then.globals == Some(table) {
            self.number(9);
        } else {
            self.refer(Object::Table(table));
        }
    }

    /// Writes what the table that the globals are read through holds itself, where a script gave it anything. Its metatable is written where `is_given` says that a script gave it that.
    pub(crate) fn globals_table(&mut self, is_given: bool) {
        let then = self.pass.then;
        let table = then.globals.and_then(|id| Some((id, then.table(id)?)));
        let written = table.filter(|(_, table)| {
            is_given || table.is_frozen() || table.array_size() > 0 || table.hash_size() > 0
        });
        self.option(written, |to, (id, table)| {
            to.contents(id, table);
            to.option(table.metatable().filter(|_| is_given), Self::table);
        });
    }

    /// Writes the parts of story text.
    pub(crate) fn parts(&mut self, parts: &[StoryPart]) {
        self.list(parts.iter(), |to, part| match part {
            StoryPart::Text { text } => {
                to.number(0);
                to.bytes(text);
            }
            StoryPart::Raw { text } => {
                to.number(1);
                to.bytes(text);
            }
            StoryPart::Tag { .. } | StoryPart::Directive { .. } => to.plain(&part.plain()),
        });
    }

    fn plain(&mut self, value: &SurfaceValue) {
        match value {
            SurfaceValue::Nil => self.number(2),
            SurfaceValue::Bool(false) => self.number(3),
            SurfaceValue::Bool(true) => self.number(4),
            SurfaceValue::Number(number) => {
                self.number(5);
                self.number(number.to_bits());
            }
            SurfaceValue::String(string) => {
                self.number(6);
                self.bytes(string);
            }
            SurfaceValue::List(values) => {
                self.number(7);
                self.list(values.iter(), Self::plain);
            }
            SurfaceValue::Map(entries) => {
                self.number(8);
                self.list(entries.iter(), |to, (key, value)| {
                    to.bytes(key);
                    to.plain(value);
                });
            }
        }
    }

    fn symbol(&mut self, symbol: SymbolRef) {
        self.number(u64::from(symbol.symbol()));
        self.number(u64::from(symbol.generation()));
    }

    /// Writes the name of `object`.
    fn refer(&mut self, object: Object) {
        let objects = &mut self.rooted.objects;
        let name = self.pass.name_for(object, self.root, objects);
        if name.root != self.root {
            self.rooted.refers.insert(name.root);
        }
        self.number(10);
        self.number(u64::from(name.root));
        self.count(name.place);
    }

    /// Writes what an object that belongs to the root holds.
    fn object(&mut self, object: Object) {
        let then: &'state Then<'state> = self.pass.then;
        let heap = then.heap;
        match object {
            Object::Table(id) => self.option(then.table(id), |to, table| {
                to.number(11);
                to.contents(id, table);
                to.option(table.metatable(), Self::table);
            }),
            Object::Cell(cell) => self.option(then.cell(cell), |to, held| {
                to.number(12);
                to.value(held);
            }),
            Object::Closure(closure) => self.option(heap.closure(closure), |to, closure| {
                to.number(13);
                to.symbol(closure.function());
                to.number(u64::from(closure.arity()));
                to.list(closure.captures().iter(), |to, cell| to.cell(*cell));
            }),
            Object::Tuple(tuple) => self.option(heap.tuple(tuple), |to, values| {
                to.number(14);
                to.list(values.iter(), |to, value| to.value(*value));
            }),
            Object::Text(text) => self.option(heap.text(text), |to, parts| {
                to.number(15);
                to.parts(parts);
            }),
            Object::Iterator(iterator) => self.option(heap.iterator(iterator), |to, iterator| {
                to.number(16);
                to.count(iterator.step().index());
                to.list(iterator.state().iter(), |to, value| to.value(*value));
            }),
            Object::Userdata(userdata) => self.option(heap.userdata(userdata), |to, userdata| {
                to.number(17);
                to.option(userdata.metatable(), Self::table);
            }),
        }
    }

    /// Writes everything of `table`, the state of the table `id`, but its metatable.
    fn contents(&mut self, id: TableId, table: &Table) {
        let host = self.pass.then.heap.host_keys(id).unwrap_or_default();
        self.flag(table.is_frozen());
        self.count(table.boundary());
        self.list(table.slots().iter().enumerate(), |to, (slot, value)| {
            let key = || Value::Number(slot.saturating_add(1) as f64);
            let is_host = !host.is_empty() && host.contains(&key());
            to.value(if is_host { Value::Nil } else { *value });
        });
        self.number(table.spare());
        for (key, value) in table.places().filter(|(key, _)| !host.contains(key)) {
            if value.is_nil() {
                self.cleared(key);
            } else {
                self.number(18);
                self.value(key);
                self.value(value);
            }
        }
        self.number(19);
    }

    /// Writes a key whose value was cleared. One that is an object is named once it is known which objects the state reaches.
    fn cleared(&mut self, key: Value) {
        self.number(20);
        let object = match key {
            Value::Table(table) => Object::Table(table),
            Value::Closure(closure) => Object::Closure(closure),
            Value::Tuple(tuple) => Object::Tuple(tuple),
            Value::Text(text) => Object::Text(text),
            Value::Iterator(iterator) => Object::Iterator(iterator),
            Value::Userdata(userdata) => Object::Userdata(userdata),
            Value::VarPtr(cell) => Object::Cell(cell),
            Value::Nil
            | Value::Void
            | Value::Bool(_)
            | Value::Number(_)
            | Value::String(_)
            | Value::Tag(_)
            | Value::Symbol(_)
            | Value::Builtin(_) => return self.value(key),
        };
        self.number(21);
        self.rooted.cleared.push(object);
    }
}
