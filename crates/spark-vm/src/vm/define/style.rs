//! What an `override` of a style, or of the kind `style`, makes of the properties that are there.
//!
//! A property of a style can be written with hyphens or with underscores, and by more than one name, so joining two styles by their keys alone would leave two entries that set one property. [`joined`] joins them as the compiler joins the defaults of a style: a property that is written again takes the place of the earlier spelling, a block of properties is joined inside, and a property that is given a value again leaves the scheme variants (`@theme(...)`) of the earlier style without that property. It works on the *properties* of the two, a tree of keys that holds the story's values at its ends, and [`Story::style_table`] makes tables of the result, which keeps each table of the earlier style that holds what it held.

use alloc::borrow::Cow;
use alloc::string::String;
use alloc::vec::Vec;

use super::aliases::property_name;
use crate::heap::{Heap, Table, TableId, found_in, put_in};
use crate::value::Value;
use crate::vm::Story;

/// What a scheme variant's key begins with.
const SCHEME: &[u8] = b"@theme(";

/// The keys that name a definition, in the table of one that was only named.
const NAMES: [&[u8]; 2] = [b"$type", b"$name"];

/// One property of a style.
#[derive(Clone, Debug, PartialEq)]
enum Property {
    /// A value.
    Value(Value),
    /// A block of properties.
    Block(Properties),
    /// A property that the script writes and whose value came out as nil.
    Unset,
}

/// The properties of a style, in order.
type Properties = Vec<(Value, Property)>;

/// The property under `key`.
fn property(properties: &Properties, key: Value) -> Option<&Property> {
    let mut held = properties.iter();
    held.find(|(held, _)| *held == key)
        .map(|(_, property)| property)
}

/// Puts `value` under `key`, in the place the key has or after the last.
fn place(properties: &mut Properties, key: Value, value: Property) {
    match properties.iter_mut().find(|(held, _)| *held == key) {
        Some((_, held)) => *held = value,
        None => properties.push((key, value)),
    }
}

/// The bytes of the string `key`, or none for a key of another kind.
fn bytes(heap: &Heap, key: Value) -> &[u8] {
    if let Value::String(key) = key {
        heap.string(key).unwrap_or_default()
    } else {
        &[]
    }
}

/// The spelling with underscores that `key` shares with its spellings with hyphens, or `None` for a key that is the name of no property.
fn spelling(heap: &Heap, key: Value) -> Option<Vec<u8>> {
    let key = bytes(heap, key);
    let rest = key.strip_prefix(b"--").or_else(|| key.strip_prefix(b"__"));
    let is_variable = rest.is_some();
    let rest = rest.unwrap_or(key);
    let is_name = rest.first().is_some_and(u8::is_ascii_alphabetic)
        && rest
            .iter()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'));
    is_name.then(|| {
        let underscored = rest
            .iter()
            .map(|byte| if *byte == b'-' { b'_' } else { *byte });
        let variable = is_variable.then_some(*b"__").into_iter().flatten();
        variable.chain(underscored).collect()
    })
}

/// Whether `properties` are those of a table that names a definition.
fn names_definition(heap: &Heap, properties: &Properties) -> bool {
    properties
        .iter()
        .any(|(key, _)| NAMES.contains(&bytes(heap, *key)))
}

/// Whether `properties` are the name of a definition and nothing else.
fn only_names_definition(heap: &Heap, properties: &Properties) -> bool {
    let is_name = |(key, _): &(Value, Property)| NAMES.contains(&bytes(heap, *key));
    !properties.is_empty() && properties.iter().all(is_name)
}

/// The properties of `base` with those of `given` over them.
fn joined(heap: &Heap, base: &Properties, given: &Properties) -> Properties {
    let is_name = |key: Value| bytes(heap, key).starts_with(b"$");
    let mut result: Properties = base
        .iter()
        .filter(|(key, _)| !is_name(*key))
        .cloned()
        .collect();
    for (key, value) in given {
        let mut inherited = property(base, *key);
        if let Some(own) = spelling(heap, *key) {
            let is_other =
                |other: Value| other != *key && spelling(heap, other).as_ref() == Some(&own);
            let others: Vec<Value> = result
                .iter()
                .filter_map(|(other, _)| is_other(*other).then_some(*other))
                .collect();
            if inherited.is_none() {
                inherited = others.iter().find_map(|other| property(base, *other));
            }
            respell(&mut result, *key, &others);
        }
        if let (Some(Property::Block(above)), Property::Block(own)) = (inherited, value) {
            result.retain(|(held, _)| held != key);
            let block = joined_block(heap, above, own);
            result.push((*key, Property::Block(block)));
        } else {
            place(&mut result, *key, value.clone());
        }
    }
    yield_schemes(heap, base, given, &mut result);
    result
}

/// The block that `own` makes over `above`. One that names a definition is a value, so it replaces what is there, and a block replaces it.
fn joined_block(heap: &Heap, above: &Properties, own: &Properties) -> Properties {
    if names_definition(heap, own) || only_names_definition(heap, above) {
        own.clone()
    } else {
        joined(heap, above, own)
    }
}

/// Writes the property that `others` spell another way as `key`, in the place of the first of them.
fn respell(properties: &mut Properties, key: Value, others: &[Value]) {
    if others.is_empty() {
        return;
    }
    let mut respelled = Properties::with_capacity(properties.len());
    let mut is_placed = false;
    for (held, value) in properties.drain(..) {
        if !others.contains(&held) {
            place(&mut respelled, held, value);
        } else if !is_placed {
            place(&mut respelled, key, value);
            is_placed = true;
        }
    }
    *properties = respelled;
}

/// Takes the properties that `given` gives a value out of the scheme variants of `base` in `result`, where `given` does not write them in the variant too, and puts the variants after everything else.
fn yield_schemes(heap: &Heap, base: &Properties, given: &Properties, result: &mut Properties) {
    let name = |key: Value| -> String {
        let key: Cow<'_, str> = String::from_utf8_lossy(bytes(heap, key));
        property_name(&key)
    };
    let is_scheme = |key: Value| bytes(heap, key).starts_with(SCHEME);
    let is_block = |value: &Property| matches!(value, Property::Block(block) if !names_definition(heap, block));
    let valued = given
        .iter()
        .filter(|(key, value)| !bytes(heap, *key).starts_with(b"$") && !is_block(value));
    let valued: Vec<String> = valued.map(|(key, _)| name(*key)).collect();
    for (key, scheme) in base.iter().filter(|(key, _)| is_scheme(*key)) {
        let Property::Block(scheme) = scheme else {
            continue;
        };
        let own = property(given, *key);
        let is_yielded = |key: Value| {
            let own_name = name(key);
            let is_part = |valued: &String| {
                let rest = own_name.strip_prefix(valued.as_str());
                rest.is_some_and(|rest| rest.is_empty() || rest.starts_with('-'))
            };
            let is_kept = matches!(own, Some(Property::Block(own)) if property(own, key).is_some());
            valued.iter().any(is_part)
                && !is_kept
                && scheme.iter().any(|(inherited, _)| *inherited == key)
        };
        if let Some((_, Property::Block(variant))) = result.iter_mut().find(|(held, _)| held == key)
        {
            variant.retain(|(key, _)| !is_yielded(*key));
        }
        if !valued.is_empty()
            && matches!(property(result, *key), Some(Property::Block(left)) if left.is_empty())
        {
            result.retain(|(held, _)| held != key);
        }
    }
    result.sort_by_key(|(key, _)| is_scheme(*key));
}

/// What a joined style is made from, at one block of it.
#[derive(Clone, Copy, Debug)]
struct Sources {
    /// The block of the earlier style.
    held: Option<TableId>,
    /// The block that is given.
    given: Option<TableId>,
    /// The block of the table that lists the properties the script writes.
    literals: Option<TableId>,
    /// Whether the style is that of the kind, in which a block that comes out empty is left out.
    of_kind: bool,
}

impl Story {
    /// The properties of `table`, where a block that stands somewhere else is read with what it inherits.
    fn style_properties(&mut self, table: TableId) -> Properties {
        let entries = self.heap.own_entries(table);
        self.properties_in(&entries, Some(table))
    }

    /// The properties that `entries` are, which stand in the table `holder` where there is one.
    fn properties_in(&mut self, entries: &[(Value, Value)], holder: Option<TableId>) -> Properties {
        let mut properties = Properties::new();
        for (key, value) in entries {
            let is_here =
                holder.is_some_and(|holder| self.heap.placed_at(*value, holder, *key).is_some());
            let elsewhere = value
                .as_table()
                .filter(|table| self.heap.is_block(*table) && !is_here);
            let block = match elsewhere {
                Some(table) => Some((self.heap.block_fields(table), None)),
                None => {
                    let record = self.heap.as_record(*value);
                    record.map(|record| (self.heap.own_entries(record), Some(record)))
                }
            };
            let inner = block.and_then(|(entries, holder)| {
                self.deeper(None, |story| Some(story.properties_in(&entries, holder)))
            });
            let property = inner.map_or(Property::Value(*value), Property::Block);
            place(&mut properties, *key, property);
        }
        properties
    }

    /// The properties that the script writes in `literals`, none of which has a value.
    fn literal_properties(&mut self, literals: TableId) -> Properties {
        let mut properties = Properties::new();
        for (key, value) in self.heap.own_entries(literals) {
            let inner = self
                .heap
                .as_record(value)
                .and_then(|inner| self.deeper(None, |story| Some(story.literal_properties(inner))));
            place(
                &mut properties,
                key,
                inner.map_or(Property::Unset, Property::Block),
            );
        }
        properties
    }

    /// A table of the style that `table` makes over `held`. `literals` lists the properties the script writes in it, those whose value came out as nil among them, which take the place of an earlier spelling all the same.
    pub(super) fn joined_style(
        &mut self,
        held: Option<TableId>,
        table: TableId,
        literals: Option<TableId>,
    ) -> TableId {
        self.joined_style_of(Sources {
            held,
            given: Some(table),
            literals,
            of_kind: false,
        })
    }

    fn joined_style_of(&mut self, sources: Sources) -> TableId {
        let base = sources.held.map(|held| self.style_properties(held));
        let given = sources.given.map(|given| self.style_properties(given));
        let written = sources
            .literals
            .map(|literals| self.literal_properties(literals));
        let given = with_literals(&given.unwrap_or_default(), &written.unwrap_or_default());
        let properties = joined(&self.heap, &base.unwrap_or_default(), &given);
        self.style_table(&properties, sources)
    }

    /// The key that `table` holds the property `key` under, which can be another spelling of it.
    fn style_key(&self, table: Option<TableId>, key: Value) -> Value {
        let Some(table) = table else {
            return key;
        };
        let Some(own) = spelling(&self.heap, key) else {
            return key;
        };
        if self.heap.held(table, key).is_some() {
            return key;
        }
        let keys = self.heap.own_entries(table).into_iter().map(|(key, _)| key);
        let mut others = keys.filter(|other| spelling(&self.heap, *other).as_ref() == Some(&own));
        others.next().unwrap_or(key)
    }

    /// Whether `table` holds just the values that `properties` give.
    fn holds_style(&self, table: TableId, properties: &Properties) -> bool {
        let fields = self.heap.block_fields(table);
        fields.len() == properties.len()
            && properties.iter().all(|(key, property)| {
                let field = found_in(&fields, *key);
                match property {
                    Property::Unset => false,
                    Property::Value(value) => field == Some(*value),
                    Property::Block(inner) => field
                        .and_then(|field| self.heap.as_record(field))
                        .is_some_and(|field| self.holds_style(field, inner)),
                }
            })
    }

    /// A table of `properties`. A block keeps the table that `sources` hold for it where that holds just the same and is no part of a definition.
    fn style_table(&mut self, properties: &Properties, sources: Sources) -> TableId {
        let mut fields = Vec::new();
        for (key, property) in properties {
            let block = match property {
                Property::Unset => continue,
                Property::Value(value) => {
                    fields.push((*key, *value));
                    continue;
                }
                Property::Block(block) => block,
            };
            let name = self.style_key(sources.held, *key);
            let record = |table: Option<TableId>, key: Value| {
                let value = self.heap.held(table?, key)?;
                self.heap.as_record(value)
            };
            let own = record(sources.given, *key);
            let literal = record(sources.literals, *key);
            let names_definition = |table: Option<TableId>| {
                table.is_some_and(|table| self.heap.only_names_definition(table))
            };
            let inherited = record(sources.held, name);
            let is_replaced =
                own.or(literal).is_some() && (names_definition(inherited) || names_definition(own));
            let above = inherited.filter(|_| !is_replaced);
            let source = above.or(own);
            let is_placed = above.zip(sources.held).is_some_and(|(above, held)| {
                let above = Value::Table(above);
                self.heap.placed_at(above, held, name).is_some()
            });
            let is_filled =
                is_placed || source.is_none_or(|source| self.is_written(Value::Table(source)));
            let is_joined = above.is_some() && own.or(literal).is_some();
            if let Some(source) = source
                && !is_filled
                && !is_joined
                && self.holds_style(source, block)
            {
                fields.push((*key, Value::Table(source)));
                continue;
            }
            let inner = self.style_table(
                block,
                Sources {
                    held: above,
                    given: own,
                    literals: literal,
                    of_kind: sources.of_kind,
                },
            );
            if is_filled {
                self.mark_written(inner);
            } else {
                self.settle_written(inner);
                let metatable = self
                    .own_metatable(own)
                    .or_else(|| self.own_metatable(above));
                self.set_role(inner, metatable);
            }
            let is_empty = self.heap.own_entries(inner).is_empty();
            if source.is_some() || !sources.of_kind || !is_empty {
                fields.push((*key, Value::Table(inner)));
            }
        }
        self.table_with(&fields)
    }

    /// The metatable of `table`, where it is not the one that makes it a block.
    fn own_metatable(&self, table: Option<TableId>) -> Option<TableId> {
        let table = table.filter(|table| !self.heap.is_block(*table))?;
        self.heap.table(table).and_then(Table::metatable)
    }

    /// Joins what `table` states to the properties that the kind `kind` of styles gives every style.
    pub(super) fn join_style_kind(
        &mut self,
        kind: TableId,
        table: TableId,
        literals: Option<TableId>,
    ) {
        let mut members = self.heap.own_entries(kind);
        members.retain(|(key, member)| self.heap.is_member(kind, *member, *key));
        let mut defaults = self.heap.inherited_entries(kind);
        defaults.retain(|(key, value)| found_in(&members, *key) != Some(*value));
        let held = self.table_with(&defaults);
        let joined = self.joined_style_of(Sources {
            held: Some(held),
            given: Some(table),
            literals,
            of_kind: true,
        });
        let joined = self.heap.own_entries(joined);
        self.writes(kind);
        let mut fields = joined.clone();
        for (key, member) in &members {
            put_in(&mut fields, *key, *member);
        }
        self.refill(kind, &fields);
        for (key, _) in members {
            let value = found_in(&joined, key);
            if value.is_some() || found_in(&defaults, key).is_some() {
                self.set_field(kind, key, value.unwrap_or(Value::Nil));
            }
        }
    }
}

/// The properties `given` with those that the script writes and that have no value among them, which `literals` lists.
fn with_literals(given: &Properties, literals: &Properties) -> Properties {
    let mut all = literals.clone();
    for (key, value) in given {
        let value = match (value, property(literals, *key)) {
            (Property::Block(own), Some(Property::Block(literal))) => {
                Property::Block(with_literals(own, literal))
            }
            (value, _) => value.clone(),
        };
        place(&mut all, *key, value);
    }
    all
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::{Properties, Property, joined};
    use crate::heap::Heap;
    use crate::value::Value;

    /// Properties whose names are `names`, with 1, 2 and so on after `from` as their values.
    fn valued(heap: &mut Heap, names: &[&str], from: f64) -> Properties {
        let names = names.iter().zip(1_u32..);
        names
            .map(|(name, place)| {
                let value = Value::Number(from + f64::from(place));
                (
                    Value::String(heap.intern(name.as_bytes())),
                    Property::Value(value),
                )
            })
            .collect()
    }

    /// The names of `properties` in order, with those of a block after its own.
    fn names(heap: &Heap, properties: &Properties) -> Vec<Vec<u8>> {
        let mut names = Vec::new();
        for (key, property) in properties {
            names.push(super::bytes(heap, *key).to_vec());
            if let Property::Block(block) = property {
                names.extend(self::names(heap, block));
            }
        }
        names
    }

    #[test]
    fn a_property_written_again_takes_the_place_of_its_other_spelling() {
        let mut heap = Heap::new();
        let base = valued(&mut heap, &["text-size", "gap"], 0.0);
        let given = valued(&mut heap, &["text_size"], 10.0);

        let style = joined(&heap, &base, &given);

        assert_eq!(
            names(&heap, &style),
            [b"text_size".to_vec(), b"gap".to_vec()]
        );
        assert_eq!(style[0].1, Property::Value(Value::Number(11.0)));
    }

    #[test]
    fn a_property_given_a_value_leaves_the_scheme_variants_that_do_not_write_it_again() {
        let mut heap = Heap::new();
        let scheme = Value::String(heap.intern(b"@theme(dark)"));
        let variant = valued(&mut heap, &["color", "gap", "text-color-link"], 20.0);
        let mut base = valued(&mut heap, &["text-color"], 0.0);
        base.insert(0, (scheme, Property::Block(variant)));
        let given = valued(&mut heap, &["textColor"], 10.0);

        let style = joined(&heap, &base, &given);

        let expected = [&b"text-color"[..], b"textColor", b"@theme(dark)", b"gap"];
        assert_eq!(names(&heap, &style), expected.map(<[u8]>::to_vec));
    }

    #[test]
    fn a_block_over_the_name_of_a_picture_replaces_it() {
        let mut heap = Heap::new();
        let mut base = valued(&mut heap, &["image"], 0.0);
        let picture = valued(&mut heap, &["$type", "$name"], 10.0);
        base[0].1 = Property::Block(picture);
        let block = valued(&mut heap, &["color"], 20.0);
        let given = [(base[0].0, Property::Block(block))].to_vec();

        let style = joined(&heap, &base, &given);

        let expected = [&b"image"[..], b"color"];
        assert_eq!(names(&heap, &style), expected.map(<[u8]>::to_vec));
    }

    #[test]
    fn a_property_given_the_name_of_a_picture_leaves_the_scheme_variants_too() {
        let mut heap = Heap::new();
        let scheme = Value::String(heap.intern(b"@theme(dark)"));
        let variant = valued(&mut heap, &["image"], 20.0);
        let mut base = valued(&mut heap, &["image"], 0.0);
        base.push((scheme, Property::Block(variant)));
        let image = base[0].0;
        let picture = valued(&mut heap, &["$type", "$name"], 10.0);
        let given = [(image, Property::Block(picture))].to_vec();

        let style = joined(&heap, &base, &given);

        let expected = [&b"image"[..], b"$type", b"$name"];
        assert_eq!(names(&heap, &style), expected.map(<[u8]>::to_vec));
    }
}
