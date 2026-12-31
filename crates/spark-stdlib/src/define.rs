//! The functions the compiler writes for `define`, `override` and `new`, and those a script goes through definitions with.
//!
//! What a definition is, how it is made and what it inherits is the VM's to know, so each function here reads what the compiler wrote and asks the VM for it through [`NativeContext`]. The names with two underscores are the compiler's own, and an argument of one is always of the kind the compiler writes there, except the table itself: a value that a script put in its place is given back as it is.

use spark_vm::heap::TableId;
use spark_vm::native::{
    Amending, Builtin, Clearing, DefinitionName, Library, NativeContext, NativeFault,
};
use spark_vm::value::Value;

use crate::{arguments, base};

/// The step of a walk through definitions by their names, which `instances` hands out.
const NAMED_STEP: &str = "__instances_step";

/// The step of a walk through definitions by their places, which `iinstances` hands out.
const PLACED_STEP: &str = "__iinstances_step";

/// The key under which the iterator of a walk by names keeps the place of the definition it gave last, in a table of its own.
const LAST: Value = Value::Number(1.0);

/// How many values the iterator of a walk holds before the names: that table, and the kind.
const NAMES: usize = 2;

/// Holds each function of this module in `library`, under the name a program calls it by.
pub(crate) fn define(library: &mut Library) {
    library.define("__amend", Builtin::new(amend).uncounted());
    library.define("__def", Builtin::new(def).uncounted());
    library.define("__definition", Builtin::new(definition).uncounted());
    library.define("__defs", Builtin::new(defs).uncounted());
    library.define(PLACED_STEP, Builtin::new(placed_step));
    library.define(NAMED_STEP, Builtin::new(named_step));
    library.define("__new", Builtin::new(new));
    library.define("iinstances", Builtin::new(iinstances));
    library.define("instances", Builtin::new(instances));
    library.define("props", Builtin::new(props));
}

/// The name of the definition whose own name is the second argument and whose kind's is the third.
fn name_of(context: &NativeContext<'_>) -> DefinitionName {
    DefinitionName {
        name: context.value(1),
        kind: context.value(2),
    }
}

/// `__def(table, name, kind, parent)` makes the table the definition of a `define`, or a kind where `kind` is the empty string, and returns the table the definition then is.
#[expect(
    clippy::unnecessary_wraps,
    reason = "a library function returns a result, whether or not it can fail"
)]
fn def(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let mut defined = context.value(0);
    if let Some(table) = context.table(0) {
        let name = name_of(context);
        defined = Value::Table(context.define(table, name, context.value(3)));
    }
    context.push(defined);
    Ok(1)
}

/// `__defs(table, name, kind, parent)` makes the table a definition as `__def` does, where the kind may have others above it and beneath it: each kind above lists the definition, and its parent may be one of a kind beneath.
#[expect(
    clippy::unnecessary_wraps,
    reason = "a library function returns a result, whether or not it can fail"
)]
fn defs(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let mut defined = context.value(0);
    if let Some(table) = context.table(0) {
        let name = name_of(context);
        defined = Value::Table(context.define_in_kinds(table, name, context.value(3)));
    }
    context.push(defined);
    Ok(1)
}

/// `__definition(kind, name)` returns the definition of that name, for a field that names it, which may be defined further down the script.
#[expect(
    clippy::unnecessary_wraps,
    reason = "a library function returns a result, whether or not it can fail"
)]
fn definition(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let named = context.definition_named(DefinitionName {
        name: context.value(1),
        kind: context.value(0),
    });
    context.push(Value::Table(named));
    Ok(1)
}

/// `__amend(table, name, kind, mode, literals, listed, clears)` joins what an `override` states to the definition of that name, or puts it in its place where `mode` is `replace`, and returns true. `literals` is the table with only the values that are written out, `listed` says that the compiler lists what the block states, which is nothing to the story, and `clears` that the table marks properties to clear.
#[expect(
    clippy::unnecessary_wraps,
    reason = "a library function returns a result, whether or not it can fail"
)]
fn amend(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    if let Value::Table(table) = context.value(0) {
        let name = name_of(context);
        let replaces = context.bytes(context.value(3)) == Some(b"replace");
        let amending = if replaces {
            Amending::Replaces
        } else {
            Amending::Merges
        };
        let clears = if matches!(context.value(6), Value::Nil | Value::Bool(false)) {
            Clearing::Nothing
        } else {
            Clearing::Marked
        };
        context.amend(table, name, amending, context.table(4), clears);
    }
    context.push(Value::Bool(true));
    Ok(1)
}

/// `__new(definition, ...)` returns an instance of the definition: a table that reads from the definition what it does not hold, and holds a copy of each field that is stored. The nearest `init` above is called with the instance and the other arguments. Where there is none, the instance takes the fields of the table that is the first of them.
fn new(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let Value::Table(definition) = context.value(0) else {
        let kind = context.type_name(context.value(0));
        return Err(context.error(format_args!(
            "new: {kind} value is not a class (expected a `define`d type name)"
        )));
    };
    let (made, init) = context.new_instance(definition);
    let instance = context.push(Value::Table(made));
    let given = context.table(1);
    let Some(init) = init else {
        if let Some(given) = given {
            context.give_fields(made, given);
            context.settle_written(given);
        }
        return Ok(1);
    };
    if let Some(given) = given {
        context.settle_written(given);
    }
    let passed = context.arguments();
    context.push(init);
    context.push(Value::Table(made));
    for index in 1..passed {
        context.push(context.value(index));
    }
    context.call(passed)?;
    context.push(context.value(instance));
    Ok(1)
}

/// Pushes the three values a `for` loop calls its iterator with, for one that goes through the definitions of the kind or below the definition that is the first argument, by the library's function `step` and from `start` on.
///
/// The names are those the kind lists when the walk begins, and the iterator holds them after [`NAMES`] values of its own.
fn walk(context: &mut NativeContext<'_>, step: &str, start: Value) -> Result<usize, NativeFault> {
    let kind = arguments::table(context, 0)?;
    let last = context.new_table(1, 0)?;
    let mut state = alloc::vec![Value::Table(last), Value::Table(kind)];
    let instances = context.instances(kind).into_iter();
    state.extend(instances.map(|(name, _)| name));
    let step = context.function(step).unwrap_or(Value::Nil);
    let iterator = context.new_iterator(step, &state);
    context.push(iterator.unwrap_or(Value::Nil));
    context.push(Value::Table(kind));
    context.push(start);
    Ok(3)
}

/// `instances(kind)` returns what a `for` loop needs to go through each definition of the kind, or each that inherits from the definition, as its name and its table.
fn instances(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    walk(context, NAMED_STEP, Value::Nil)
}

/// `iinstances(kind)` returns what a `for` loop needs to go through the definitions that [`instances`] goes through, as their places from 1 and their tables.
fn iinstances(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    walk(context, PLACED_STEP, Value::Number(0.0))
}

/// The name that the running iterator holds at `place`, counted from 1, or nil past the last.
fn name_at(context: &NativeContext<'_>, place: usize) -> Value {
    context.state(place.saturating_add(NAMES).saturating_sub(1))
}

/// The place, the name and the table of the first definition past the place `after` that still stands under its name, or `None` where there is none.
fn standing_after(context: &mut NativeContext<'_>, after: usize) -> Option<(usize, Value, Value)> {
    let Value::Table(kind) = context.state(1) else {
        return None;
    };
    let mut place = after;
    loop {
        place = place.saturating_add(1);
        let name = name_at(context, place);
        if name.is_nil() {
            return None;
        }
        if let Some(member) = context.instance_named(kind, name) {
            return Some((place, name, member));
        }
    }
}

/// The place of the definition whose name the loop gives back to the step, or 0 for nil, with which a walk begins. `None` for a name that the walk does not have.
fn place_reached(context: &mut NativeContext<'_>, last: TableId) -> Option<usize> {
    let reached = context.value(1);
    if reached.is_nil() {
        return Some(0);
    }
    context.overlook(last);
    let kept = context.raw_get(last, LAST);
    let kept = context.number(kept).unwrap_or(1.0) as usize;
    if name_at(context, kept) == reached {
        return Some(kept);
    }
    let mut places = 1..;
    let found = places.find(|place| {
        let name = name_at(context, *place);
        name.is_nil() || name == reached
    });
    found.filter(|place| !name_at(context, *place).is_nil())
}

/// The step of the walk that `instances` hands out.
fn named_step(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let Value::Table(last) = context.state(0) else {
        context.push(Value::Nil);
        return Ok(1);
    };
    let after = place_reached(context, last);
    let next = after.and_then(|after| standing_after(context, after));
    let Some((place, name, member)) = next else {
        context.push(Value::Nil);
        return Ok(1);
    };
    context.keep(last, LAST, Value::Number(place as f64))?;
    context.push(name);
    context.push(member);
    Ok(2)
}

/// The step of the walk that `iinstances` hands out.
fn placed_step(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let after = context.number(context.value(1)).unwrap_or(0.0) as usize;
    let Some((place, _, member)) = standing_after(context, after) else {
        context.push(Value::Nil);
        return Ok(1);
    };
    context.push(Value::Number(place as f64));
    context.push(member);
    Ok(2)
}

/// `props(table)` returns what a `for` loop needs to go through each field that the table holds or inherits and that is no function.
fn props(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let table = arguments::table(context, 0)?;
    let fields = context.properties(table);
    let flat = context.new_table(0, fields.len())?;
    for (key, value) in fields {
        context.raw_set(flat, key, value)?;
    }
    base::walk_entries(context, flat)
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use spark_corpus::{Code, Function};
    use spark_vm::{OnError, SurfaceValue, Tracking};

    use crate::fixture::{number, returned, text, vm};

    /// The code that makes the global `item` the kind of that name, with the field `weight` as 2, and `item.axe` a definition with the field `edge` as 3.
    fn item_and_axe() -> Vec<Code> {
        Vec::from([
            Code::str("weight"),
            Code::Int(2),
            Code::MakeTable { pairs: 1 },
            Code::str("item"),
            Code::str(""),
            Code::str(""),
            Code::call_std("__def", 4),
            Code::global("item"),
            Code::str("edge"),
            Code::Int(3),
            Code::MakeTable { pairs: 1 },
            Code::str("axe"),
            Code::str("item"),
            Code::str(""),
            Code::call_std("__def", 4),
            Code::Pop,
        ])
    }

    fn after(code: &[Code]) -> Result<Vec<SurfaceValue>, alloc::string::String> {
        returned(&[], &[&item_and_axe()[..], code, &[Code::Return]].concat())
    }

    #[test]
    fn a_definition_reads_from_its_kind_and_names_both() {
        let axe = |field: &str| {
            after(&[
                Code::get("item"),
                Code::str("axe"),
                Code::Index,
                Code::str(field),
                Code::Index,
            ])
        };

        assert_eq!(axe("edge"), Ok(Vec::from([number(3.0)])));
        assert_eq!(axe("weight"), Ok(Vec::from([number(2.0)])));
        assert_eq!(axe("$name"), Ok(Vec::from([text("axe")])));
        assert_eq!(axe("$type"), Ok(Vec::from([text("item")])));
    }

    #[test]
    fn a_kind_that_a_definition_names_before_any_define_wrote_it_is_a_global_that_changed() {
        let define = Function::named("define").body(&[
            Code::MakeTable { pairs: 0 },
            Code::str("axe"),
            Code::str("item"),
            Code::str(""),
            Code::call_std("__def", 4),
            Code::Return,
        ]);
        let mut vm = vm(&[define], &[Code::get("item"), Code::Return]);
        vm.track_changes(Tracking::On);
        let item = Vec::from(*b"item").into_boxed_slice();
        let read = vm.call_tracked("main", &[], OnError::Stops).unwrap().reads;
        assert!(read.globals.contains(&item));

        vm.call("define", &[]).unwrap();

        assert!(vm.take_changes().globals.contains(&item));
    }

    #[test]
    fn a_new_instance_and_a_walk_through_a_table_s_fields_change_nothing() {
        let given = [
            Code::str("edge"),
            Code::Int(9),
            Code::MakeTable { pairs: 1 },
        ];
        let axe = [Code::get("item"), Code::str("axe"), Code::Index];
        let new = [&axe[..], &given, &[Code::call_std("__new", 2)]].concat();
        let walk = [&axe[..], &[Code::call_std("props", 1)]].concat();
        for code in [new, walk] {
            let fill = [&item_and_axe()[..], &[Code::Void, Code::Return]].concat();
            let fill = Function::named("fill").body(&fill);
            let mut vm = vm(&[fill], &[&code[..], &[Code::Return]].concat());
            vm.call("fill", &[]).unwrap();
            vm.track_changes(Tracking::On);

            vm.call_tracked("main", &[], OnError::Stops).unwrap();

            assert_eq!(vm.take_changes().tables, []);
        }
    }

    #[test]
    fn an_instance_whose_definition_has_no_init_takes_the_fields_it_is_given() {
        let made = [
            Code::get("item"),
            Code::str("axe"),
            Code::Index,
            Code::str("edge"),
            Code::Int(9),
            Code::MakeTable { pairs: 1 },
            Code::call_std("__new", 2),
        ];

        let given = SurfaceValue::Map(Vec::from([
            (b"$type"[..].into(), text("item")),
            (b"$name"[..].into(), text("axe")),
            (b"edge"[..].into(), number(9.0)),
        ]));
        let instance = after(&made).unwrap();

        assert_ne!(instance, [given]);
        assert_eq!(
            instance,
            [SurfaceValue::Map(Vec::from([(
                b"edge"[..].into(),
                number(9.0)
            )]))]
        );
    }

    #[test]
    fn an_init_is_called_with_the_instance_and_the_arguments() {
        let init = Function::named("init")
            .parameters(&["self", "edge"])
            .body(&[
                Code::get("self"),
                Code::str("edge"),
                Code::get("edge"),
                Code::StoreIndex,
                Code::Int(5),
                Code::Return,
            ]);
        let code = [
            Code::str("init"),
            Code::get("init"),
            Code::MakeTable { pairs: 1 },
            Code::str("item"),
            Code::str(""),
            Code::str(""),
            Code::call_std("__def", 4),
            Code::Int(7),
            Code::call_std("__new", 2),
            Code::Return,
        ];

        assert_eq!(
            returned(&[init], &code),
            Ok(Vec::from([SurfaceValue::Map(Vec::from([(
                b"edge"[..].into(),
                number(7.0)
            )]))]))
        );
    }

    #[test]
    fn a_value_that_is_no_table_has_no_instance() {
        assert_eq!(
            returned(&[], &[Code::Nil, Code::call_std("__new", 1), Code::Return]),
            Err("new: nil value is not a class (expected a `define`d type name)".into())
        );
    }

    #[test]
    fn a_walk_through_a_kind_gives_its_definitions_in_order() {
        let first = |walk: &str| {
            after(&[
                Code::get("item"),
                Code::call_std(walk, 1),
                Code::Unpack(1),
                Code::local("step"),
                Code::get("step"),
                Code::call_value(0),
                Code::Unpack(1),
            ])
        };

        assert_eq!(first("instances"), Ok(Vec::from([text("axe")])));
        assert_eq!(first("iinstances"), Ok(Vec::from([number(1.0)])));
    }

    #[test]
    fn a_walk_passes_over_a_definition_that_was_taken_away_and_begins_again_from_nil() {
        let define = |name: &str| {
            [
                Code::MakeTable { pairs: 0 },
                Code::str(name),
                Code::str("item"),
                Code::str(""),
                Code::call_std("__def", 4),
                Code::Pop,
            ]
        };
        let walked = |walk: &str, control: Code, gone: &str| {
            let mut code = [define("saw"), define("bow")].concat();
            code.extend([
                Code::get("item"),
                Code::call_std(walk, 1),
                Code::Unpack(1),
                Code::local("step"),
                Code::get("item"),
                Code::str(gone),
                Code::Nil,
                Code::StoreIndex,
                Code::get("step"),
                Code::get("item"),
                control,
                Code::call_value(2),
                Code::Unpack(1),
            ]);
            after(&code)
        };

        assert_eq!(
            walked("instances", Code::str("axe"), "saw"),
            Ok(Vec::from([text("bow")]))
        );
        assert_eq!(
            walked("iinstances", Code::Int(1), "saw"),
            Ok(Vec::from([number(3.0)]))
        );
        assert_eq!(
            walked("instances", Code::Nil, "axe"),
            Ok(Vec::from([text("saw")]))
        );
        assert_eq!(
            walked("instances", Code::str("none"), "saw"),
            Ok(Vec::from([SurfaceValue::Nil]))
        );
    }
}
