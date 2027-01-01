//! What a program's declarations left: the constants, which a save leaves out, and where each object stands that a global led to.
//!
//! A definition belongs to the program, and so does a constant, so a loaded story keeps the tables its own declarations made of them. Something else can hold such a table all the same, and after a load it has to hold that very table and no copy. So a save writes beside each object the declarations made where it stands: the path that leads to it from a global, as the names of the fields on the way. [`Anchors`] holds the way to every such object, as the declarations left it.
//!
//! A path is the one that `packages/sparkdown/src/ts-vm/VariablesState.ts` gives: the global's name, then `.` and the key for each field, `@mt` for a metatable, and, inside a closure, whose captured variables stand under `.__closure_upvals`, `@cell.` and `@cv.` with the variable's number for its cell and for what the cell holds. What the notes of a metatable name stands under the field that the other VM's metatable holds it in.

use alloc::boxed::Box;
use alloc::collections::{BTreeMap, BTreeSet, VecDeque};
use alloc::vec::Vec;

use super::definitions::full_name;
use super::key_text;
use crate::heap::{
    CellId, ClosureId, Heap, HoldsTables, MOST_ABOVE, Marker, Role, Table, TableId, Trace,
    UserdataId,
};
use crate::value::Value;

/// The field of a closure that holds its captured variables, on a path.
const CAPTURES: &[u8] = b".__closure_upvals";

/// The way from a global to an object: the global's name and each step after it.
pub(super) type Path = Vec<Vec<u8>>;

/// An object that a path can lead to.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Reached {
    /// A table.
    Table(TableId),
    /// A closure.
    Closure(ClosureId),
    /// A userdata.
    Userdata(UserdataId),
    /// The cell of a variable that a closure captured.
    Cell(CellId),
}

/// One step from an object to another.
struct Step {
    /// What it adds to a path.
    names: Path,
    to: Reached,
    /// Whether it goes to a definition that the first object holds as the value of a field, and so out of what belongs to that object.
    is_held: bool,
}

impl Reached {
    /// The object that `value` is, or `None` for a value that is none.
    pub(super) const fn of(value: Value) -> Option<Self> {
        match value {
            Value::Table(table) => Some(Self::Table(table)),
            Value::Closure(closure) => Some(Self::Closure(closure)),
            Value::Userdata(userdata) => Some(Self::Userdata(userdata)),
            Value::Nil
            | Value::Void
            | Value::Bool(_)
            | Value::Number(_)
            | Value::String(_)
            | Value::Text(_)
            | Value::Tuple(_)
            | Value::Symbol(_)
            | Value::Builtin(_)
            | Value::Iterator(_)
            | Value::Tag(_)
            | Value::VarPtr(_) => None,
        }
    }

    /// The object as a value. A cell is a reference to its variable.
    pub(super) const fn value(self) -> Value {
        match self {
            Self::Table(table) => Value::Table(table),
            Self::Closure(closure) => Value::Closure(closure),
            Self::Userdata(userdata) => Value::Userdata(userdata),
            Self::Cell(cell) => Value::VarPtr(cell),
        }
    }

    /// Whether the heap still holds the object.
    fn is_kept(self, heap: &Heap) -> bool {
        match self {
            Self::Table(table) => heap.table(table).is_some(),
            Self::Closure(closure) => heap.closure(closure).is_some(),
            Self::Userdata(userdata) => heap.userdata(userdata).is_some(),
            Self::Cell(cell) => heap.cell(cell).is_some(),
        }
    }

    /// The steps from this object to each that it leads to.
    fn steps(self, heap: &Heap, is_global: &dyn Fn(CellId) -> bool) -> Vec<Step> {
        let step = |name: Vec<u8>, to| Step {
            names: Vec::from([name]),
            to,
            is_held: false,
        };
        let mut steps = Vec::new();
        match self {
            Self::Table(table) => {
                let Some(held) = heap.table(table) else {
                    return steps;
                };
                for (key, value) in held.entries() {
                    if let (Some(to), Some(name)) = (Self::of(value), key_text(heap, key)) {
                        steps.push(Step {
                            is_held: heap.holds_definition(table, value, key),
                            ..step([b".", &*name].concat(), to)
                        });
                    }
                }
                for (name, noted) in noted_in(held) {
                    steps.push(step(name.to_vec(), Self::Table(noted)));
                }
                let metatable = held.metatable().filter(|_| !heap.is_block(table));
                steps.extend(metatable.map(|to| step(b"@mt".to_vec(), Self::Table(to))));
            }
            Self::Closure(closure) => {
                let captures = heap.closure(closure).map(|closure| closure.captures());
                for (number, cell) in captures.unwrap_or_default().iter().enumerate() {
                    if is_global(*cell) {
                        continue;
                    }
                    let step = |of: &str, to| Step {
                        names: Vec::from([
                            CAPTURES.to_vec(),
                            alloc::format!("@{of}.{number}").into_bytes(),
                        ]),
                        to,
                        is_held: false,
                    };
                    steps.push(step("cell", Self::Cell(*cell)));
                    let held = heap.cell(*cell).and_then(Self::of);
                    steps.extend(held.map(|held| step("cv", held)));
                }
            }
            Self::Userdata(userdata) => {
                let metatable = heap.userdata(userdata).and_then(|held| held.metatable());
                steps.extend(metatable.map(|to| step(b"@mt".to_vec(), Self::Table(to))));
            }
            Self::Cell(_) => {}
        }
        steps
    }
}

impl Reached {
    /// The objects in a table that no step names: each key that is one, and what stands under a key that no name of a member says.
    fn unnamed(self, heap: &Heap) -> Vec<Self> {
        let Self::Table(table) = self else {
            return Vec::new();
        };
        let entries = heap.table(table).into_iter().flat_map(Table::entries);
        let unnamed = entries.filter(|(key, _)| key_text(heap, *key).is_none());
        let unnamed = unnamed.flat_map(|(key, value)| [key, value]);
        unnamed.filter_map(Self::of).collect()
    }
}

/// The tables that the notes of the metatable `held` name, each with the step that leads to it.
fn noted_in(held: &Table) -> Vec<(&'static [u8], TableId)> {
    let role = held.notes().and_then(|notes| notes.role.as_ref());
    let noted: [(&'static [u8], Option<TableId>); 2] = match role {
        Some(Role::Defined(defined)) => [
            (b".__displacedFields", defined.displaced),
            (b".__restatedFields", defined.restated),
        ],
        Some(Role::Changed { changes }) => [(b".__changes", Some(*changes)), (b"", None)],
        Some(Role::Block(_)) | None => [(b"", None), (b"", None)],
    };
    let noted = noted.into_iter();
    noted
        .filter_map(|(name, table)| Some((name, table?)))
        .collect()
}

/// The ways from an object to others, each with the object and whether it goes to a definition that a field holds.
type Leads = Vec<(Path, Reached, bool)>;

/// An object that the declarations made.
#[derive(Debug)]
struct Spot {
    object: Reached,
    /// The object it was first come to from, by its number, or `None` for one that a global holds.
    from: Option<usize>,
    /// What the way from there adds to the path, which is the global's name for one that a global holds.
    names: Path,
    /// Every object it leads to, and whether the way there goes to a definition that a field holds.
    leads: Leads,
    /// Whether a constant leads to it.
    is_constant: bool,
    /// Whether it is a block of a definition.
    is_block: bool,
    /// The name a save calls it by, where it is a kind or a definition.
    defined: Option<Vec<u8>>,
}

/// What an object is that the globals lead to.
#[derive(Default)]
struct Made {
    leads: Leads,
    is_block: bool,
    defined: Option<Vec<u8>>,
    is_constant: bool,
}

/// An object of the program's that a path leads to.
#[derive(Clone, Copy, Debug)]
pub(super) struct Found {
    pub(super) object: Reached,
    /// Whether a constant leads to it, so that it keeps what it holds whatever a save says.
    pub(super) is_constant: bool,
}

/// What a program's declarations left.
#[derive(Debug, Default)]
pub(crate) struct Anchors {
    constants: BTreeSet<Box<[u8]>>,
    /// Every global that had a value, in the order they were assigned.
    names: Vec<Box<[u8]>>,
    /// What each global held that held an object, in the order of the globals.
    globals: Vec<(Box<[u8]>, Reached)>,
    spots: Vec<Spot>,
    numbers: BTreeMap<Reached, usize>,
    /// The instances that a global held and that a save of the TypeScript VM says nothing of where a global still holds one, since they store no field. The story keeps them, so that the global can hold its own again.
    unsaid: Vec<TableId>,
}

impl Anchors {
    /// What the declarations left, where the constants are named `constants`, `globals` are the globals with a value and `is_global` says whether a cell is a global's own.
    pub(crate) fn of<'names>(
        constants: impl Iterator<Item = &'names [u8]>,
        globals: &[(Vec<u8>, Value)],
        heap: &Heap,
        is_global: &dyn Fn(CellId) -> bool,
    ) -> Self {
        let names = globals.iter().map(|(name, _)| name.as_slice().into());
        let held = globals.iter();
        let held =
            held.filter_map(|(name, value)| Some((name.as_slice().into(), Reached::of(*value)?)));
        let globals: Vec<(Box<[u8]>, Reached)> = held.collect();
        let tables = globals.iter().filter_map(|(_, object)| match object {
            Reached::Table(table) => Some(*table),
            Reached::Closure(_) | Reached::Userdata(_) | Reached::Cell(_) => None,
        });
        let mut anchors = Self {
            constants: constants.map(Box::from).collect(),
            names: names.collect(),
            unsaid: tables
                .filter(|table| stores_nothing(heap, *table))
                .collect(),
            globals,
            ..Self::default()
        };
        anchors.find_all(heap, is_global);
        anchors.mark_constants(heap, is_global);
        anchors
    }

    /// What the declarations made of what a story holds that went back to a snapshot of an earlier version of the program. These are the anchors of the snapshot's story, and `now` are those of what the declarations of this version left: they gave the constants, and the globals that the snapshot knows nothing of.
    pub(crate) fn beside(&self, now: &Self) -> Self {
        let is_now = |name: &[u8]| {
            now.constants.contains(name) || !self.names.iter().any(|held| **held == *name)
        };
        let kept = self.names.iter().filter(|name| !is_now(name));
        let new = now.names.iter().filter(|name| is_now(name));
        let names: Vec<Box<[u8]>> = kept.chain(new).cloned().collect();
        let globals = names.iter().filter_map(|name| {
            let holder = if is_now(name) { now } else { self };
            Some((name.clone(), holder.global(name)?))
        });
        let globals: Vec<(Box<[u8]>, Reached)> = globals.collect();
        let unsaid = self.unsaid.iter().chain(&now.unsaid).copied();
        let mut beside = Self {
            constants: now.constants.clone(),
            unsaid: unsaid.collect::<BTreeSet<_>>().into_iter().collect(),
            names,
            globals,
            ..Self::default()
        };
        beside.find_each(|object| {
            let spot = now.spot_of(object).or_else(|| self.spot_of(object));
            spot.map(|spot| Made {
                leads: spot.leads.clone(),
                is_block: spot.is_block,
                defined: spot.defined.clone(),
                is_constant: spot.is_constant,
            })
        });
        beside
    }

    /// Goes through everything the globals lead to, as `find_each` does, in `heap`.
    fn find_all(&mut self, heap: &Heap, is_global: &dyn Fn(CellId) -> bool) {
        self.find_each(|object| {
            let steps = object.steps(heap, is_global).into_iter();
            let leads = steps.map(|step| (step.names, step.to, step.is_held));
            let is_block = matches!(object, Reached::Table(table) if heap.is_block(table));
            let defined = object
                .value()
                .as_table()
                .and_then(|table| heap.defined(table));
            Some(Made {
                leads: leads.collect(),
                is_block,
                defined: defined.map(|own| full_name(heap, own)),
                is_constant: false,
            })
        });
    }

    /// Goes through everything the globals lead to, the nearest first, and to a definition that a field holds only once nothing else is left, so that the path of a definition is the one of the global that is it.
    fn find_each(&mut self, of: impl Fn(Reached) -> Option<Made>) {
        let mut next: VecDeque<(Reached, Option<usize>, Path)> = VecDeque::new();
        let mut held = VecDeque::new();
        for (name, object) in &self.globals {
            next.push_back((*object, None, Vec::from([name.to_vec()])));
        }
        while let Some((object, from, names)) = next.pop_front().or_else(|| held.pop_front()) {
            if self.numbers.contains_key(&object) {
                continue;
            }
            let number = self.spots.len();
            self.numbers.insert(object, number);
            let Made {
                leads,
                is_block,
                defined,
                is_constant,
            } = of(object).unwrap_or_default();
            for (names, to, is_held) in &leads {
                let queue = if *is_held { &mut held } else { &mut next };
                queue.push_back((*to, Some(number), names.clone()));
            }
            self.spots.push(Spot {
                object,
                from,
                names,
                leads,
                is_constant,
                is_block,
                defined,
            });
        }
    }

    /// Marks everything that belongs to a constant, what no path leads to included. A kind or a definition that a constant is or leads to is none of what belongs to it: a script writes to the fields it stores wherever it is held, and a save says what they are.
    fn mark_constants(&mut self, heap: &Heap, is_global: &dyn Fn(CellId) -> bool) {
        let constants = self.globals.iter();
        let constants = constants.filter(|(name, _)| self.constants.contains(name));
        let is_defined = |object: &Reached| matches!(object, Reached::Table(table) if heap.defined(*table).is_some());
        let constants = constants.map(|(_, object)| *object);
        let mut pending: Vec<Reached> = constants.filter(|object| !is_defined(object)).collect();
        let mut marked = BTreeSet::new();
        while let Some(object) = pending.pop() {
            if !marked.insert(object) {
                continue;
            }
            let number = self.numbers.get(&object);
            if let Some(spot) = number.and_then(|number| self.spots.get_mut(*number)) {
                spot.is_constant = true;
            }
            let steps = object.steps(heap, is_global).into_iter();
            let reached = steps.map(|step| step.to).chain(object.unnamed(heap));
            pending.extend(reached.filter(|object| !is_defined(object)));
        }
    }

    /// Whether the global `name` is a constant.
    pub(crate) fn is_constant(&self, name: &[u8]) -> bool {
        self.constants.contains(name)
    }

    /// The names of the globals that had a value, in the order they were assigned.
    pub(crate) fn names(&self) -> impl Iterator<Item = &[u8]> {
        self.names.iter().map(|name| &**name)
    }

    /// The object that each global held, by the global's name.
    pub(super) fn globals(&self) -> impl Iterator<Item = (&[u8], Reached)> {
        self.globals.iter().map(|(name, object)| (&**name, *object))
    }

    /// The object that the global `name` held.
    pub(super) fn global(&self, name: &[u8]) -> Option<Reached> {
        let mut globals = self.globals();
        globals.find_map(|(own, object)| (own == name).then_some(object))
    }

    fn spot_of(&self, object: Reached) -> Option<&Spot> {
        self.spots.get(*self.numbers.get(&object)?)
    }

    /// Where `object` stands, or `None` for one that the declarations did not make.
    pub(super) fn path_of(&self, object: Reached) -> Option<Path> {
        let mut parts = Vec::new();
        let mut spot = self.spot_of(object)?;
        loop {
            parts.push(&spot.names);
            match spot.from {
                Some(from) => spot = self.spots.get(from)?,
                None => break,
            }
        }
        Some(parts.into_iter().rev().flatten().cloned().collect())
    }

    /// The object at `path`, where the heap still holds it. A table that is come to through a definition that something else holds belongs to that definition, so no path but its own leads to it.
    pub(super) fn object_at(&self, path: &Path, heap: &Heap) -> Option<Found> {
        let (name, mut left) = path.split_first()?;
        let mut spot = self.spot_of(self.global(name)?)?;
        let mut passes_definition = false;
        while !left.is_empty() {
            let leads = spot.leads.iter();
            let mut leads = leads.filter(|(names, _, _)| left.starts_with(names));
            let (names, to, is_held) = leads.next()?;
            left = left.get(names.len()..)?;
            spot = self.spot_of(*to)?;
            let is_named = |table| heap.definition_named_by(table).is_some();
            passes_definition |= !left.is_empty()
                && (*is_held || matches!(to, Reached::Table(table) if is_named(*table)));
        }
        let object = spot.object;
        let is_own = !passes_definition || self.path_of(object).as_ref() == Some(path);
        (is_own && object.is_kept(heap)).then_some(Found {
            object,
            is_constant: spot.is_constant,
        })
    }

    /// Whether the declarations made `table` the kind or the definition that a save calls `name`.
    pub(super) fn was_defined(&self, table: TableId, name: &[u8]) -> bool {
        self.spot_of(Reached::Table(table))
            .is_some_and(|spot| spot.defined.as_deref() == Some(name))
    }

    /// Whether the declarations left `table` a block of a definition.
    pub(super) fn was_block(&self, table: TableId) -> bool {
        self.spot_of(Reached::Table(table))
            .is_some_and(|spot| spot.is_block)
    }
}

impl Trace for Anchors {
    fn trace(&self, marker: &mut Marker<'_>) {
        for table in &self.unsaid {
            marker.table(*table);
        }
    }
}

/// Whether `table` is an instance of a definition that stores no field.
fn stores_nothing(heap: &Heap, table: TableId) -> bool {
    let above = heap.index_of(table);
    above.is_some_and(|above| heap.defined(above).is_some())
        && heap.defined(table).is_none()
        && heap.changed(table).is_none()
        && heap.stored_fields(table, MOST_ABOVE).is_empty()
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::{Anchors, Path, Reached};
    use crate::heap::{Defined, Heap, Role, Table, TableId, Trace};
    use crate::value::Value;

    fn path(steps: &[&str]) -> Path {
        steps.iter().map(|step| step.as_bytes().to_vec()).collect()
    }

    /// A table of `fields`.
    fn table(heap: &mut Heap, fields: &[(&str, TableId)]) -> TableId {
        let mut table = Table::new();
        for (name, held) in fields {
            let name = Value::String(heap.intern(name.as_bytes()));
            table.set(name, Value::Table(*held)).unwrap();
        }
        heap.new_table(table)
    }

    /// What declarations left that gave each of `globals` a table, where `constant` is a constant.
    fn anchors(heap: &Heap, globals: &[(&str, TableId)], constant: &str) -> Anchors {
        let globals = globals.iter();
        let globals = globals.map(|(name, held)| (name.as_bytes().to_vec(), Value::Table(*held)));
        let globals: Vec<(Vec<u8>, Value)> = globals.collect();
        Anchors::of([constant.as_bytes()].into_iter(), &globals, heap, &|_| {
            false
        })
    }

    #[test]
    fn a_path_leads_from_a_global_to_an_object_and_a_constant_keeps_what_it_leads_to() {
        let mut heap = Heap::new();
        let inner = table(&mut heap, &[]);
        let metatable = table(&mut heap, &[("__index", inner)]);
        let bag = table(&mut heap, &[("inner", inner)]);
        heap.table_mut(bag).unwrap().set_metatable(Some(metatable));
        let loose = table(&mut heap, &[]);
        let limits = table(&mut heap, &[("loose", loose)]);
        let anchors = anchors(&heap, &[("bag", bag), ("limits", limits)], "limits");

        for (steps, object, is_constant) in [
            (&["bag"][..], bag, false),
            (&["bag", ".inner"], inner, false),
            (&["bag", "@mt"], metatable, false),
            (&["limits", ".loose"], loose, true),
        ] {
            let object = Reached::Table(object);
            assert_eq!(anchors.path_of(object), Some(path(steps)));
            let found = anchors.object_at(&path(steps), &heap).unwrap();
            assert_eq!((found.object, found.is_constant), (object, is_constant));
        }
        let around = anchors.object_at(&path(&["bag", "@mt", ".__index"]), &heap);
        assert_eq!(around.unwrap().object, Reached::Table(inner));
        for steps in [&["bag", ".none"][..], &["none"], &[]] {
            assert!(anchors.object_at(&path(steps), &heap).is_none());
        }
        heap.collect(&());
        assert!(anchors.object_at(&path(&["bag"]), &heap).is_none());
    }

    #[test]
    fn what_a_constant_holds_under_an_object_and_the_object_itself_are_the_constant_s_too() {
        let mut heap = Heap::new();
        let shared = table(&mut heap, &[]);
        let held = table(&mut heap, &[("shared", shared)]);
        let key = table(&mut heap, &[]);
        let limits = table(&mut heap, &[]);
        let mut entry = heap.table_mut(limits).unwrap();
        entry.set(Value::Table(key), Value::Table(held)).unwrap();
        drop(entry);
        let bag = table(&mut heap, &[("key", key), ("shared", shared)]);
        let anchors = anchors(&heap, &[("bag", bag), ("limits", limits)], "limits");

        for (steps, is_constant) in [
            (&["bag"][..], false),
            (&["bag", ".key"], true),
            (&["bag", ".shared"], true),
        ] {
            let found = anchors.object_at(&path(steps), &heap).unwrap();
            assert_eq!(found.is_constant, is_constant, "{steps:?}");
        }
    }

    #[test]
    fn what_a_definition_holds_is_come_to_through_its_own_global_and_not_through_a_field() {
        let mut heap = Heap::new();
        let stats = table(&mut heap, &[]);
        let axe = table(&mut heap, &[("stats", stats)]);
        let [name, kind] = [&b"axe"[..], b"weapon"].map(|name| heap.intern(name));
        let role = Role::Defined(Defined {
            name,
            kind: Some(kind),
            undeclared: false,
            displaced: None,
            restated: None,
        });
        let role = heap.role_table(role, None);
        heap.table_mut(axe).unwrap().set_metatable(Some(role));
        let soldier = table(&mut heap, &[("held", axe)]);
        let anchors = anchors(
            &heap,
            &[("soldier", soldier), ("$weapon_axe", axe)],
            "soldier",
        );

        let stats = Reached::Table(stats);
        assert_eq!(
            anchors.path_of(stats),
            Some(path(&["$weapon_axe", ".stats"]))
        );
        let found = anchors.object_at(&path(&["$weapon_axe", ".stats"]), &heap);
        assert!(found.is_some_and(|found| found.object == stats && !found.is_constant));
        let through = anchors.object_at(&path(&["soldier", ".held", ".stats"]), &heap);
        assert!(through.is_none());
        let held = anchors.object_at(&path(&["soldier", ".held"]), &heap);
        assert!(held.is_some_and(|held| held.object == Reached::Table(axe)));
    }

    #[test]
    fn an_instance_that_stores_nothing_is_kept_for_its_global() {
        let mut heap = Heap::new();
        let kind = table(&mut heap, &[]);
        let name = heap.intern(b"item");
        let role = Role::Defined(Defined {
            name,
            kind: None,
            undeclared: false,
            displaced: None,
            restated: None,
        });
        let role = heap.role_table(role, None);
        heap.table_mut(kind).unwrap().set_metatable(Some(role));
        let metatable = table(&mut heap, &[("__index", kind)]);
        let instance = table(&mut heap, &[]);
        heap.table_mut(instance)
            .unwrap()
            .set_metatable(Some(metatable));
        let plain = table(&mut heap, &[]);
        let anchors = anchors(&heap, &[("worn", instance), ("bag", plain)], "none");

        heap.collect(&anchors as &dyn Trace);

        assert!(anchors.object_at(&path(&["worn"]), &heap).is_some());
        assert!(anchors.object_at(&path(&["bag"]), &heap).is_none());
    }
}
