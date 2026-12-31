//! The program's constants, which a save leaves out, and the objects they hold, which a save names.
//!
//! A constant belongs to the program, so a loaded story keeps the value its own declarations gave it. Another variable can hold the constant's table all the same, and after a load it has to hold that very table and no copy. So a save writes beside such an object where it stands: the path that leads to it from a global, as the names of the fields on the way. [`Constants`] holds the path of every object that a constant leads to, as the declarations left it.
//!
//! A path is the one that `packages/sparkdown/src/ts-vm/VariablesState.ts` gives: the global's name, then `.` and the key for each field, `@mt` for a metatable, and, inside a closure, whose captured variables stand under `.__closure_upvals`, `@cell.` and `@cv.` with the variable's number for its cell and for what the cell holds.

use alloc::boxed::Box;
use alloc::collections::{BTreeMap, BTreeSet, VecDeque};
use alloc::vec::Vec;

use super::key_text;
use crate::heap::{CellId, ClosureId, Heap, TableId, UserdataId};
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
    fn is_held(self, heap: &Heap) -> bool {
        match self {
            Self::Table(table) => heap.table(table).is_some(),
            Self::Closure(closure) => heap.closure(closure).is_some(),
            Self::Userdata(userdata) => heap.userdata(userdata).is_some(),
            Self::Cell(cell) => heap.cell(cell).is_some(),
        }
    }

    /// The objects one step on from this one, each with the steps of its path.
    fn steps(self, heap: &Heap, is_global: &dyn Fn(CellId) -> bool) -> Vec<(Path, Self)> {
        let mut steps = Vec::new();
        match self {
            Self::Table(table) => {
                let Some(table) = heap.table(table) else {
                    return steps;
                };
                for (key, value) in table.entries() {
                    if let (Some(to), Some(key)) = (Self::of(value), key_text(heap, key)) {
                        steps.push((Vec::from([[b".", &*key].concat()]), to));
                    }
                }
                let metatable = table.metatable().map(Self::Table);
                steps.extend(metatable.map(|to| (Vec::from([b"@mt".to_vec()]), to)));
            }
            Self::Closure(closure) => {
                let captures = heap.closure(closure).map(|closure| closure.captures());
                for (number, cell) in captures.unwrap_or_default().iter().enumerate() {
                    if is_global(*cell) {
                        continue;
                    }
                    let step = |of: &str| {
                        let step = alloc::format!("@{of}.{number}");
                        Vec::from([CAPTURES.to_vec(), step.into_bytes()])
                    };
                    steps.push((step("cell"), Self::Cell(*cell)));
                    let held = heap.cell(*cell).and_then(Self::of);
                    steps.extend(held.map(|held| (step("cv"), held)));
                }
            }
            Self::Userdata(userdata) => {
                let metatable = heap.userdata(userdata).and_then(|held| held.metatable());
                let metatable = metatable.map(Self::Table);
                steps.extend(metatable.map(|to| (Vec::from([b"@mt".to_vec()]), to)));
            }
            Self::Cell(_) => {}
        }
        steps
    }
}

/// The names of a program's constants, and where each object that one of them leads to stands.
#[derive(Debug, Default)]
pub(crate) struct Constants {
    names: BTreeSet<Box<[u8]>>,
    paths: BTreeMap<Reached, Path>,
    /// The object at each path that leads to one: the path that a save written here names, and that of each other global that holds the object itself.
    objects: BTreeMap<Path, Reached>,
}

impl Constants {
    /// The constants `names`, where `globals` are the globals with a value and `is_global` says whether a cell is a global's own.
    pub(crate) fn of<'names>(
        names: impl Iterator<Item = &'names [u8]>,
        globals: &[(Vec<u8>, Value)],
        heap: &Heap,
        is_global: &dyn Fn(CellId) -> bool,
    ) -> Self {
        let mut constants = Self {
            names: names.map(Box::from).collect(),
            ..Self::default()
        };
        let mut reached = VecDeque::new();
        for (name, value) in globals {
            if let Some(object) = Reached::of(*value).filter(|_| constants.holds(name)) {
                reached.push_back((object, Vec::from([name.clone()])));
            }
        }
        while let Some((object, path)) = reached.pop_front() {
            if constants.paths.contains_key(&object) {
                continue;
            }
            for (steps, to) in object.steps(heap, is_global) {
                reached.push_back((to, [&*path, &*steps].concat()));
            }
            constants.objects.insert(path.clone(), object);
            constants.paths.insert(object, path);
        }
        for (name, value) in globals {
            if let Some(object) = Reached::of(*value)
                && constants.paths.contains_key(&object)
            {
                constants.objects.insert(Vec::from([name.clone()]), object);
            }
        }
        constants
    }

    /// Whether the global `name` is a constant.
    pub(crate) fn holds(&self, name: &[u8]) -> bool {
        self.names.contains(name)
    }

    /// Where `object` stands, or `None` where no constant leads to it.
    pub(super) fn path_of(&self, object: Reached) -> Option<&Path> {
        self.paths.get(&object)
    }

    /// The object of a constant's at `path`, where the heap still holds it. A path that begins at a variable leads to one where the variable holds an object of a constant's, or a table with one inside it, which `held` gives by the variable's name.
    pub(super) fn object_at(
        &self,
        path: &Path,
        heap: &Heap,
        held: &dyn Fn(&[u8]) -> Option<Value>,
    ) -> Option<Reached> {
        let found = self.objects.get(path).copied().or_else(|| {
            if self.paths.is_empty() {
                return None;
            }
            let (name, steps) = path.split_first()?;
            let mut object = Reached::of(held(name)?)?;
            let mut left = steps;
            while !left.is_empty() {
                let steps = object.steps(heap, &|_| false);
                let taken = steps.into_iter().find(|(steps, _)| left.starts_with(steps));
                let (steps, to) = taken?;
                left = left.get(steps.len()..)?;
                object = to;
            }
            self.paths.contains_key(&object).then_some(object)
        });
        found.filter(|object| object.is_held(heap))
    }
}
