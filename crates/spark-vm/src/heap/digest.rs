//! What a heap held at one time, as a number that two states share where no script can tell them apart.
//!
//! An object has no name that every state gives it: a story that reaches one place by two ways has made the objects it holds there twice, under other ids. So an object is named by how it is reached. The roots of a state are numbered, and [`Digests`] goes through them in order. An object belongs to the first root that reaches it, and its number there is its place among the objects of that root, breadth first. What a root holds is hashed with each object it refers to written as that pair, so the hash says which references lead to one object and which to two. A state's digest is the sum of what each root's hash comes to, and it follows nothing that no root reaches, whatever a snapshot names.
//!
//! Three things have a name of their own in every state. What a script can ask the story for, as the table `math` or a story text that the program holds, is that one object and never a copy of it, so it is written as which of them it is. And a global's cell is the global: what it holds is written as what the global holds, and a function that captured the global refers to it by the global. So a global that a function captured once, which nothing refers to any longer, is as it was before. And a table that a global holds itself belongs to that global, or to the first of them that do, wherever else it is reached: a value that refers to a type which a global holds refers to that global, and what the type holds is the type's root's alone.
//!
//! # What it costs
//!
//! A root whose objects and references are as they were in another state has the hash it had there. [`Digests`] keeps what every root of one state came to, and [`Digests::with`] gives the digest of a state that differs from it in known places by hashing again the roots it cannot rely on: those that hold what changed, those that lost an object to an earlier root, and those that refer to an object whose name is another now. Since a table that a global holds is a root's own, a change costs what the globals it is made in hold themselves, and not all that can be reached from them. The answer is the one that hashing everything gives.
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

/// The name of an object in one state: the root it belongs to, and its place there.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Name {
    root: u32,
    place: usize,
    among: Among,
}

/// What an object's place is counted among.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Among {
    /// The objects of the root.
    Objects,
    /// The variables that the root wrote, one of which is written in place of its cell.
    Variables,
    /// What the root holds itself, which is one table.
    Held,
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

    /// The value that the root `root` holds, which refers to a cell where it holds what it does in one of its own.
    fn value(&self, root: u32) -> Value;

    /// Writes what the root `root` holds.
    fn write(&self, root: u32, to: &mut Digester<'_, '_>);
}

/// The objects that a script can ask the story for at one time, and be given the same one each time.
#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct Asked<'heap> {
    /// The tables, each with a number that it goes by in every state.
    pub(crate) tables: &'heap [(TableId, u64)],
    /// The story texts of the program, in the order of their ids.
    pub(crate) texts: &'heap [TextId],
}

/// What a heap held when a snapshot was taken.
#[derive(Debug)]
pub(crate) struct Then<'heap> {
    heap: &'heap Heap,
    tables: Layered<'heap, TableId, TableVersionId>,
    cells: Layered<'heap, CellId, Value>,
    asked: Asked<'heap>,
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
    /// How many variables it wrote.
    variables: usize,
    /// The tables it refers to that a root holds itself.
    held: BTreeSet<TableId>,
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
    /// The cells that roots hold what they do in, each with its root.
    cells: BTreeMap<CellId, u32>,
    /// The table that each root holds itself.
    tables: Vec<Option<TableId>>,
    /// Each table that a root holds itself, with every root that does, in order. The first is the one it belongs to.
    holders: BTreeMap<TableId, Vec<u32>>,
    /// Each of those tables with the roots that refer to it.
    referring_to: BTreeMap<TableId, Vec<u32>>,
}

/// One pass over the roots of a state that have to be hashed.
struct Pass<'state> {
    then: &'state Then<'state>,
    known: &'state Digests,
    names: BTreeMap<Object, Name>,
    rooted: BTreeMap<u32, Rooted>,
    waiting: BTreeSet<u32>,
    /// The cells that roots hold what they do in, those of the known roots left out.
    cells: BTreeMap<CellId, u32>,
    /// The root that each table belongs to which a root holds or held itself, where that can be another than was known.
    owners: BTreeMap<TableId, Option<u32>>,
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
    /// What the heap held at the time of the newest of `layers`, which is the first of them, where the last keeps everything there was. `asked` is what a script could ask the story for.
    pub(crate) fn then<'heap>(
        &'heap self,
        layers: &[&'heap Kept],
        asked: Asked<'heap>,
    ) -> Then<'heap> {
        Then {
            heap: self,
            tables: Kept::tables_in(layers),
            cells: Kept::cells_in(layers),
            asked,
        }
    }
}

impl Heap {
    /// The metatable that `table` had at the time of the newest of `layers`.
    pub(crate) fn metatable_then(&self, layers: &[&Kept], table: TableId) -> Option<TableId> {
        self.then(layers, Asked::default())
            .table(table)?
            .metatable()
    }
}

impl Then<'_> {
    /// The number of a table that a script can ask the story for, or `None` for any other.
    fn number_of(&self, table: TableId) -> Option<u64> {
        let asked = self.asked.tables.iter().find(|(asked, _)| *asked == table);
        asked.map(|(_, number)| *number)
    }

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
        pass.find_owners(roots);
        let tables: Vec<Option<TableId>> = (0..roots.count())
            .map(|root| pass.held_by(root, roots))
            .collect();
        pass.run(roots);
        let mut digests = Self {
            names: pass.names,
            cells: pass.cells,
            ..Self::default()
        };
        for (root, table) in (0..).zip(&tables) {
            if let Some(table) = table {
                digests.holders.entry(*table).or_default().push(root);
            }
        }
        digests.tables = tables;
        for (root, rooted) in pass.rooted {
            digests.sum = digests.sum.wrapping_add(weight(root, rooted.hash));
            for earlier in &rooted.refers {
                digests.referring.entry(*earlier).or_default().push(root);
            }
            for table in &rooted.held {
                digests.referring_to.entry(*table).or_default().push(root);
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
        let mut pass = self.pass(then, roots, changed);
        let last = pass.hash(LAST, |to| last.digest(to));
        pass.rooted.insert(LAST, last);
        pass.sum()
    }

    /// The numbered roots that have to be hashed for the state that `then` is the heap of, hashed.
    fn pass<'state>(
        &'state self,
        then: &'state Then<'state>,
        roots: &dyn Roots,
        changed: impl Iterator<Item = u32>,
    ) -> Pass<'state> {
        let mut pass = Pass::over(then, self);
        pass.waiting.extend(changed);
        let known = u32::try_from(self.roots.len()).unwrap_or(LAST);
        pass.waiting.extend(known..roots.count());
        let cells = then.changed().filter_map(|object| {
            if let Object::Cell(cell) = object {
                self.cells.get(&cell).copied()
            } else {
                None
            }
        });
        pass.waiting.extend(cells);
        pass.find_owners(roots);
        let holding: Vec<u32> = then
            .changed()
            .filter_map(|object| {
                let own = if let Object::Table(table) = object {
                    pass.owner_of(table)
                } else {
                    None
                };
                own.or_else(|| Some(self.names.get(&object)?.root))
            })
            .collect();
        pass.waiting.extend(holding);
        pass.run(roots);
        pass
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
            cells: BTreeMap::new(),
            owners: BTreeMap::new(),
        }
    }

    /// Notes the cell of each root that waits, which are all those that hold something else than was known, and finds the root that each table belongs to which one of them holds or held. Where that is another root now, every root that refers to the table waits as well.
    fn find_owners(&mut self, roots: &dyn Roots) {
        let known = self.known;
        let changed = self.waiting.clone();
        let mut holding: BTreeMap<TableId, Option<u32>> = BTreeMap::new();
        for root in changed.iter().rev() {
            if let Value::VarPtr(cell) = roots.value(*root) {
                self.cells.insert(cell, *root);
            }
            if let Some(before) = known.tables.get(*root as usize).copied().flatten() {
                holding.entry(before).or_default();
            }
            if let Some(table) = self.held_by(*root, roots) {
                holding.insert(table, Some(*root));
            }
        }
        for (table, first) in holding {
            let holders = known.holders.get(&table);
            let before = holders.and_then(|holders| holders.first()).copied();
            let kept = holders.into_iter().flatten();
            let kept = kept.copied().find(|root| !changed.contains(root));
            let owner = [first, kept].into_iter().flatten().min();
            if owner != before {
                let referring = known.referring_to.get(&table);
                self.waiting.extend(referring.into_iter().flatten());
                let named = known.names.get(&Object::Table(table));
                self.waiting.extend(named.map(|name| name.root));
            }
            self.owners.insert(table, owner);
        }
    }

    /// The table that `root` holds itself, where no script can ask the story for it.
    fn held_by(&self, root: u32, roots: &dyn Roots) -> Option<TableId> {
        let held = roots.value(root);
        let value = if let Value::VarPtr(cell) = held {
            self.then.cell(cell)?
        } else {
            held
        };
        value
            .as_table()
            .filter(|table| self.then.number_of(*table).is_none())
    }

    /// The root that `table` belongs to because the root holds it itself, or `None` for a table that no root does.
    fn owner_of(&self, table: TableId) -> Option<u32> {
        let known = || self.known.holders.get(&table)?.first().copied();
        self.owners.get(&table).copied().unwrap_or_else(known)
    }

    /// The root that holds what it does in `cell`.
    fn root_in(&self, cell: CellId) -> Option<u32> {
        let own = self.cells.get(&cell);
        own.or_else(|| self.known.cells.get(&cell)).copied()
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
            among: Among::Objects,
        };
        objects.push(object);
        self.names.insert(object, name);
        name
    }

    /// The name of `object` once every root is hashed, or `None` where no root reaches it.
    fn name_of(&self, object: Object) -> Option<Name> {
        if let Object::Table(table) = object
            && let Some(root) = self.owner_of(table)
        {
            return Some(Name {
                root,
                place: 0,
                among: Among::Held,
            });
        }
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
                    let mut hash = joined(STEP, place as u64);
                    for part in [name.among as u64, u64::from(name.root), name.place as u64] {
                        hash = joined(hash, part);
                    }
                    sum = sum.wrapping_add(weight(root, hash));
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

    /// Writes the name of a captured variable's cell, which is that of the root where a root holds what it does in it.
    pub(crate) fn cell(&mut self, cell: CellId) {
        if let Some(root) = self.pass.root_in(cell) {
            self.number(23);
            self.number(u64::from(root));
        } else {
            self.refer(Object::Cell(cell));
        }
    }

    /// Writes a variable that holds `value`, or whose cell `value` refers to where the variable is `captured`. A captured one whose cell nothing referred to so far is written as what it holds, as one that is not captured is, and whatever refers to the cell from then on refers to it as this variable.
    pub(crate) fn variable(&mut self, value: Value, captured: bool) {
        let place = self.rooted.variables;
        self.rooted.variables = place.saturating_add(1);
        let (true, Value::VarPtr(cell)) = (captured, value) else {
            self.number(25);
            return self.value(value);
        };
        let object = Object::Cell(cell);
        if self.pass.name_of(object).is_some() || self.pass.root_in(cell).is_some() {
            self.number(24);
            return self.cell(cell);
        }
        let name = Name {
            root: self.root,
            place,
            among: Among::Variables,
        };
        self.pass.names.insert(object, name);
        self.number(25);
        self.value(self.pass.then.cell(cell).unwrap_or(Value::Nil));
    }

    /// What a root's own cell holds, or `None` where it holds no value at all.
    pub(crate) fn held_in(&self, cell: CellId) -> Option<Value> {
        let held = self.pass.then.cell(cell);
        held.filter(|held| !matches!(held, Value::Void))
    }

    /// Writes the name of story text.
    pub(crate) fn text(&mut self, text: TextId) {
        if let Ok(place) = self.pass.then.asked.texts.binary_search(&text) {
            self.number(27);
            self.count(place);
        } else {
            self.refer(Object::Text(text));
        }
    }

    /// Writes the name of a table.
    pub(crate) fn table(&mut self, table: TableId) {
        if let Some(number) = self.pass.then.number_of(table) {
            self.number(9);
            self.number(number);
        } else if let Some(root) = self.pass.owner_of(table) {
            let object = Object::Table(table);
            if root == self.root && self.rooted.held.insert(table) {
                self.rooted.objects.push(object);
            }
            self.rooted.held.insert(table);
            self.number(28);
            self.number(u64::from(root));
        } else {
            self.refer(Object::Table(table));
        }
    }

    /// Writes what `globals`, the table that the globals are read through, holds itself, where a script gave it anything. Its metatable is written where `is_given` says that a script gave it that.
    pub(crate) fn globals_table(&mut self, globals: Option<TableId>, is_given: bool) {
        let then = self.pass.then;
        let table = globals.and_then(|id| Some((id, then.table(id)?)));
        let written = table.filter(|(id, table)| {
            let host = then.heap.host_keys(*id).unwrap_or_default();
            let holds = table.places().any(|(key, _)| !host.contains(&key));
            let is_sized = table.array_size() > 0 || table.spare() > 1;
            is_given || table.is_frozen() || holds || is_sized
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
        self.number(name.among as u64);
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
        let notes = table.notes().filter(|notes| !notes.is_blank());
        self.option(notes, |to, notes| notes.digest(to));
    }

    /// Writes a key whose value was cleared. One that is an object is named once it is known which objects the state reaches.
    fn cleared(&mut self, key: Value) {
        self.number(20);
        let object = match key {
            Value::Table(table) if self.pass.then.number_of(table).is_some() => {
                return self.table(table);
            }
            Value::Text(text) if self.pass.then.asked.texts.binary_search(&text).is_ok() => {
                return self.text(text);
            }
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

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::{Asked, Digester, Digests, Roots};
    use crate::heap::{Heap, Table, TableId};
    use crate::value::Value;

    /// Roots that each hold one value.
    struct Values(Vec<Value>);

    impl Roots for Values {
        fn count(&self) -> u32 {
            u32::try_from(self.0.len()).unwrap()
        }

        fn value(&self, root: u32) -> Value {
            self.0[root as usize]
        }

        fn write(&self, root: u32, to: &mut Digester<'_, '_>) {
            to.value(self.0[root as usize]);
        }
    }

    fn write(heap: &mut Heap, table: TableId, key: f64, value: Value) {
        let mut table = heap.table_mut(table).unwrap();
        table.set(Value::Number(key), value).unwrap();
    }

    #[test]
    fn a_change_to_what_a_root_holds_hashes_nothing_that_another_root_holds_itself() {
        let mut heap = Heap::new();
        let [own, kind] = [(); 2].map(|()| heap.new_table(Table::new()));
        for key in 0..100 {
            let entry = heap.new_table(Table::new());
            write(&mut heap, kind, f64::from(key), Value::Table(entry));
        }
        write(&mut heap, own, 1.0, Value::Table(kind));
        let roots = Values([own, kind].map(Value::Table).into());
        let whole = heap.keep_all();
        let digests = Digests::of(&heap.then(&[&whole], Asked::default()), &roots);
        let mut hashed = |table| {
            write(&mut heap, table, 0.5, Value::Bool(true));
            let change = heap.keep_written();
            let then = heap.then(&[&change, &whole], Asked::default());
            let pass = digests.pass(&then, &roots, core::iter::empty());
            let hashed = pass.rooted.values().map(|rooted| rooted.objects.len());
            hashed.sum::<usize>()
        };

        assert_eq!(hashed(own), 1);
        assert_eq!(hashed(kind), 101);
    }
}
