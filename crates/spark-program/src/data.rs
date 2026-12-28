//! Plain data: the values a struct definition, a tag and a directive are made of.
//!
//! A [`Data`] is one value and everything inside it, written out in order in one flat list, and a [`Datum`] is a view of one value of it. Lists and maps nest as deep as the bytes they were read from do, so nothing here follows them by calling itself: a value is built, compared, copied and dropped in one pass over the list, whatever its depth. A map names a key once and holds its entries in the order a JavaScript object keeps them: the keys that are whole numbers below 4,294,967,295 first, ascending, and the rest in the order they were added. [`Builder`] refuses any other order, so two maps of the same entries are equal.

use alloc::boxed::Box;
use alloc::collections::BTreeSet;
use alloc::vec::Vec;

use crate::table::Real;

/// The keys at or past which a whole number is a name like any other.
const WHOLE_KEYS: u32 = u32::MAX;

/// One value, with all the values inside it after it.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Node {
    Nil,
    Bool(bool),
    Number(Real),
    Text(Box<[u8]>),
    /// A list, and how many of the nodes after it are its own.
    List(usize),
    /// A map, and how many of the nodes after it are its own: each key, a text, and then its value.
    Map(usize),
}

/// A value of a program's definitions, tags or directives, with everything inside it.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Data {
    nodes: Box<[Node]>,
}

impl Data {
    /// The value.
    #[must_use]
    pub fn get(&self) -> Datum<'_> {
        Values { nodes: &self.nodes }.next().unwrap_or(Datum::Nil)
    }
}

/// One value of a [`Data`].
#[derive(Clone, Copy, Debug)]
pub enum Datum<'data> {
    /// No value.
    Nil,
    /// True or false.
    Bool(bool),
    /// A number.
    Number(f64),
    /// A text's bytes: UTF-8, in which a lone surrogate takes the three bytes of its code point.
    Text(&'data [u8]),
    /// A list's values, in order.
    List(Values<'data>),
    /// A map's entries, in order.
    Map(Entries<'data>),
}

impl<'data> Datum<'data> {
    /// The bytes of a text, or `None` for any other value.
    #[must_use]
    pub const fn text(self) -> Option<&'data [u8]> {
        match self {
            Self::Text(text) => Some(text),
            Self::Nil | Self::Bool(_) | Self::Number(_) | Self::List(_) | Self::Map(_) => None,
        }
    }

    /// The values of a list, or `None` for any other value.
    #[must_use]
    pub const fn list(self) -> Option<Values<'data>> {
        match self {
            Self::List(values) => Some(values),
            Self::Nil | Self::Bool(_) | Self::Number(_) | Self::Text(_) | Self::Map(_) => None,
        }
    }

    /// The entries of a map, or `None` for any other value.
    #[must_use]
    pub const fn map(self) -> Option<Entries<'data>> {
        match self {
            Self::Map(entries) => Some(entries),
            Self::Nil | Self::Bool(_) | Self::Number(_) | Self::Text(_) | Self::List(_) => None,
        }
    }
}

/// The values of a list, in order.
#[derive(Clone, Copy, Debug)]
#[must_use]
pub struct Values<'data> {
    nodes: &'data [Node],
}

impl<'data> Iterator for Values<'data> {
    type Item = Datum<'data>;

    fn next(&mut self) -> Option<Self::Item> {
        let (first, rest) = self.nodes.split_first()?;
        let (inside, after) = match first {
            Node::List(own) | Node::Map(own) => rest.split_at_checked(*own)?,
            Node::Nil | Node::Bool(_) | Node::Number(_) | Node::Text(_) => (&[][..], rest),
        };
        self.nodes = after;
        Some(match first {
            Node::Nil => Datum::Nil,
            Node::Bool(value) => Datum::Bool(*value),
            Node::Number(number) => Datum::Number(number.get()),
            Node::Text(text) => Datum::Text(text),
            Node::List(_) => Datum::List(Values { nodes: inside }),
            Node::Map(_) => Datum::Map(Entries {
                values: Values { nodes: inside },
            }),
        })
    }
}

/// The entries of a map, each a key and its value, in order.
#[derive(Clone, Copy, Debug)]
#[must_use]
pub struct Entries<'data> {
    values: Values<'data>,
}

impl<'data> Entries<'data> {
    /// The value of the key `key`, or `None` when the map names no such key.
    #[must_use]
    pub fn get(&self, key: &[u8]) -> Option<Datum<'data>> {
        let mut entries = *self;
        entries.find_map(|(named, value)| (named == key).then_some(value))
    }
}

impl<'data> Iterator for Entries<'data> {
    type Item = (&'data [u8], Datum<'data>);

    fn next(&mut self) -> Option<Self::Item> {
        let key = self.values.next()?.text()?;
        Some((key, self.values.next()?))
    }
}

/// Why a map takes no key.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum KeyFault {
    /// The map names the key already.
    Twice,
    /// The key is a whole number that stands after a larger one or after a name.
    OutOfOrder,
}

/// A map that is being built: where its node is, and what keys it can still take.
#[derive(Debug)]
struct Keys {
    named: BTreeSet<Box<[u8]>>,
    last_whole: Option<u32>,
    past_whole: bool,
}

/// A value being built, from its first node to its last.
///
/// Whoever builds one opens a list or a map, gives what it holds and closes it, and before each value of a map gives its key.
#[derive(Debug, Default)]
pub(crate) struct Builder {
    nodes: Vec<Node>,
    open: Vec<(usize, Option<Keys>)>,
}

impl Builder {
    /// Adds nil.
    pub(crate) fn nil(&mut self) {
        self.nodes.push(Node::Nil);
    }

    /// Adds true or false.
    pub(crate) fn bool(&mut self, value: bool) {
        self.nodes.push(Node::Bool(value));
    }

    /// Adds a number.
    pub(crate) fn number(&mut self, number: f64) {
        self.nodes.push(Node::Number(Real::new(number)));
    }

    /// Adds a text.
    pub(crate) fn text(&mut self, text: &[u8]) {
        self.nodes.push(Node::Text(text.into()));
    }

    /// Opens a list.
    pub(crate) fn open_list(&mut self) {
        self.open.push((self.nodes.len(), None));
        self.nodes.push(Node::List(0));
    }

    /// Opens a map.
    pub(crate) fn open_map(&mut self) {
        let keys = Keys {
            named: BTreeSet::new(),
            last_whole: None,
            past_whole: false,
        };
        self.open.push((self.nodes.len(), Some(keys)));
        self.nodes.push(Node::Map(0));
    }

    /// Gives the key of the open map's next value.
    pub(crate) fn key(&mut self, key: &[u8]) -> Result<(), KeyFault> {
        if let Some((_, Some(keys))) = self.open.last_mut() {
            let whole = whole_number(key);
            if !keys.named.insert(key.into()) {
                return Err(KeyFault::Twice);
            }
            if whole.is_some() && (keys.past_whole || whole < keys.last_whole) {
                return Err(KeyFault::OutOfOrder);
            }
            keys.past_whole |= whole.is_none();
            keys.last_whole = whole.or(keys.last_whole);
        }
        self.text(key);
        Ok(())
    }

    /// Closes the innermost open list or map.
    pub(crate) fn close(&mut self) {
        let end = self.nodes.len();
        if let Some((at, _)) = self.open.pop()
            && let Some(Node::List(own) | Node::Map(own)) = self.nodes.get_mut(at)
        {
            *own = end.saturating_sub(at).saturating_sub(1);
        }
    }

    /// The whole value, once every list and map of it is closed.
    pub(crate) fn finish(self) -> Data {
        Data {
            nodes: self.nodes.into(),
        }
    }
}

/// The whole number that a key is, where an object keeps the key among its whole-number ones.
fn whole_number(key: &[u8]) -> Option<u32> {
    let canonical = key == b"0" || matches!(key.first(), Some(b'1'..=b'9'));
    if !canonical || !key.iter().all(u8::is_ascii_digit) {
        return None;
    }
    let number: u32 = core::str::from_utf8(key).ok()?.parse().ok()?;
    (number < WHOLE_KEYS).then_some(number)
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::{Builder, Data, Datum, KeyFault};

    fn keys(keys: &[&[u8]]) -> Result<(), KeyFault> {
        let mut builder = Builder::default();
        builder.open_map();
        for key in keys {
            builder.key(key)?;
            builder.nil();
        }
        Ok(())
    }

    fn nested(depth: usize) -> Data {
        let mut builder = Builder::default();
        for _ in 0..depth {
            builder.open_list();
        }
        for _ in 0..depth {
            builder.close();
        }
        builder.finish()
    }

    #[test]
    fn a_map_gives_its_entries_in_order_and_each_by_its_key() {
        let mut builder = Builder::default();
        builder.open_map();
        builder.key(b"sizes").unwrap();
        builder.open_list();
        builder.number(1.5);
        builder.open_map();
        builder.close();
        builder.bool(true);
        builder.close();
        builder.key(b"name").unwrap();
        builder.text(b"raffles");
        builder.close();
        let data = builder.finish();

        let Datum::Map(entries) = data.get() else {
            panic!("a map")
        };
        assert_eq!(
            entries.map(|(key, _)| key).collect::<Vec<_>>(),
            [&b"sizes"[..], b"name"]
        );
        assert!(matches!(
            entries.get(b"name"),
            Some(Datum::Text(b"raffles"))
        ));
        assert!(entries.get(b"raffles").is_none());
        let Some(Datum::List(mut sizes)) = entries.get(b"sizes") else {
            panic!("a list")
        };
        assert!(matches!(sizes.next(), Some(Datum::Number(1.5))));
        assert!(matches!(sizes.next(), Some(Datum::Map(map)) if map.count() == 0));
        assert!(matches!(sizes.next(), Some(Datum::Bool(true))));
        assert!(sizes.next().is_none());
    }

    #[test]
    fn a_map_s_whole_number_keys_come_first_and_ascend_and_no_key_comes_twice() {
        assert_eq!(
            keys(&[b"0", b"7", b"10", b"b", b"a", b"07", b"4294967295", b"-1"]),
            Ok(())
        );
        assert_eq!(keys(&[b"10", b"7"]), Err(KeyFault::OutOfOrder));
        assert_eq!(keys(&[b"a", b"7"]), Err(KeyFault::OutOfOrder));
        assert_eq!(keys(&[b"a", b"b", b"a"]), Err(KeyFault::Twice));
        assert_eq!(keys(&[b"7", b"7"]), Err(KeyFault::Twice));
    }

    #[test]
    fn a_value_nested_a_million_deep_is_compared_copied_and_dropped() {
        let deep = nested(1_000_000);

        assert_eq!(deep, deep.clone());
        assert_ne!(deep, nested(999_999));
    }
}
