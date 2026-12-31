//! The operators: arithmetic, comparison, concatenation, length and logic, as Luau defines them.
//!
//! [`Story::operate`] takes an operator's operands off the stack and pushes what it gives. Two numbers are computed where they stand on the stack, with nothing allocated. Any other operands are taken as Luau takes them: a string that reads as a number is one to arithmetic, a metamethod answers for a table or a userdata that has it, and what no rule covers raises the error Luau raises, in Luau's words.
//!
//! Story text is an operand of three of them, as `docs/engine/vm-surface.md` gives it: `..` joins it with story text, strings and numbers into story text, `==` and `~=` hold two story texts equal when they show the same, and `#` counts the bytes of the text it shows.
//!
//! `MIN`, `MAX`, `FLOOR`, `CEILING`, `INT` and `FLOAT` are operators that only a story has. They answer as the TypeScript VM's do.

use alloc::vec::Vec;

use spark_program::IntrinsicOp;

use super::Story;
use super::meta::Event;
use super::step::is_true;
use crate::error::{Fault, Raised};
use crate::heap::{Buffer, NoMemory, TextId};
use crate::host::Host;
use crate::num::number_text;
use crate::story_part::{StoryPart, append_part, append_value, shown_parts, shown_text};
use crate::value::Value;

impl Story {
    /// `Intrinsic`: pops the operands of `operator` and pushes what it gives.
    pub(super) fn operate(
        &mut self,
        host: &mut dyn Host,
        operator: IntrinsicOp,
    ) -> Result<(), Fault> {
        match operator {
            IntrinsicOp::Add => self.arithmetic(host, Event::Add),
            IntrinsicOp::Subtract => self.arithmetic(host, Event::Subtract),
            IntrinsicOp::Multiply => self.arithmetic(host, Event::Multiply),
            IntrinsicOp::Divide => self.arithmetic(host, Event::Divide),
            IntrinsicOp::FloorDivide => self.arithmetic(host, Event::FloorDivide),
            IntrinsicOp::Modulo => self.arithmetic(host, Event::Modulo),
            IntrinsicOp::Power => self.arithmetic(host, Event::Power),
            IntrinsicOp::Negate => self.negate(host),
            IntrinsicOp::Equal => self.equality(host, Asked::Equal),
            IntrinsicOp::NotEqual => self.equality(host, Asked::Unequal),
            IntrinsicOp::Less => self.order(host, Order::Before, Operands::AsWritten),
            IntrinsicOp::LessOrEqual => self.order(host, Order::NotAfter, Operands::AsWritten),
            IntrinsicOp::Greater => self.order(host, Order::Before, Operands::Swapped),
            IntrinsicOp::GreaterOrEqual => self.order(host, Order::NotAfter, Operands::Swapped),
            IntrinsicOp::Concat => self.concatenate(host),
            IntrinsicOp::Length => self.length(host),
            IntrinsicOp::Not => self.logic(|value| Value::Bool(!is_true(value))),
            IntrinsicOp::Truthy => self.logic(|value| Value::Bool(is_true(value))),
            IntrinsicOp::And => self.choose(|left, right| if is_true(left) { right } else { left }),
            IntrinsicOp::Or => self.choose(|left, right| if is_true(left) { left } else { right }),
            IntrinsicOp::Min => self.story_pair("MIN", minimum),
            IntrinsicOp::Max => self.story_pair("MAX", maximum),
            IntrinsicOp::Floor => self.story_number("FLOOR", libm::floor),
            IntrinsicOp::Ceiling => self.story_number("CEILING", libm::ceil),
            IntrinsicOp::Int => self.story_number("INT", libm::floor),
            IntrinsicOp::Float => self.story_number("FLOAT", |number| number),
        }
    }

    /// The two operands of a binary operator, each as one value, taken off the stack.
    fn pop_pair(&mut self) -> Result<(Value, Value), Fault> {
        self.floor(2)?;
        let right = self.pop_one()?;
        let left = self.pop_one()?;
        Ok((self.heap.single(left), self.heap.single(right)))
    }

    /// An arithmetic operator of two operands: computed in place for two numbers, and otherwise by the numbers the operands read as, by the metamethod of either, or not at all.
    fn arithmetic(&mut self, host: &mut dyn Host, event: Event) -> Result<(), Fault> {
        if let [.., left, right] = self.own_mut()
            && let (Value::Number(a), Value::Number(b)) = (*left, *right)
        {
            *left = Value::Number(compute(event, a, b));
            self.stack.pop();
            return Ok(());
        }
        let (left, right) = self.pop_pair()?;
        if let (Some(a), Some(b)) = (self.number_of(left), self.number_of(right)) {
            self.stack.push(Value::Number(compute(event, a, b)));
            return Ok(());
        }
        let handler = self.asked_metamethod(left, event);
        let handler = handler.or_else(|| self.asked_metamethod(right, event));
        let Some(handler) = handler else {
            return Err(Raised::Arithmetic {
                operator: event.name(),
                left: self.type_name(left),
                right: self.type_name(right),
            }
            .into());
        };
        self.stack.extend([handler, left, right]);
        let value = self.call_for_value(host, 2)?;
        self.stack.push(value);
        Ok(())
    }

    /// Unary `-`: computed in place for a number, and otherwise by the number the operand reads as or by its metamethod, which is given the operand twice, as Luau gives it.
    fn negate(&mut self, host: &mut dyn Host) -> Result<(), Fault> {
        if let Some(top) = self.own_mut().last_mut()
            && let Value::Number(number) = *top
        {
            *top = Value::Number(-number);
            return Ok(());
        }
        let operand = self.pop_one()?;
        let operand = self.heap.single(operand);
        if let Some(number) = self.number_of(operand) {
            self.stack.push(Value::Number(-number));
            return Ok(());
        }
        let Some(handler) = self.asked_metamethod(operand, Event::Negate) else {
            let of = self.type_name(operand);
            return Err(Raised::Arithmetic {
                operator: Event::Negate.name(),
                left: of,
                right: of,
            }
            .into());
        };
        self.stack.extend([handler, operand, operand]);
        let value = self.call_for_value(host, 2)?;
        self.stack.push(value);
        Ok(())
    }

    /// `==` and `~=`: whether two values are equal, which for two tables or two userdata is what the `__eq` they share says, of one and itself as of two.
    fn equality(&mut self, host: &mut dyn Host, asked: Asked) -> Result<(), Fault> {
        if let [.., left, right] = self.own_mut()
            && let (Value::Number(a), Value::Number(b)) = (*left, *right)
        {
            *left = Value::Bool(asked.answer(a == b));
            self.stack.pop();
            return Ok(());
        }
        let (left, right) = self.pop_pair()?;
        let equal = self.equals(host, left, right)?;
        self.stack.push(Value::Bool(asked.answer(equal)));
        Ok(())
    }

    /// Whether `left` and `right` are equal as `==` holds them.
    pub(crate) fn equals(
        &mut self,
        host: &mut dyn Host,
        left: Value,
        right: Value,
    ) -> Result<bool, Fault> {
        let handler = match (left, right) {
            (Value::Table(_), Value::Table(_)) | (Value::Userdata(_), Value::Userdata(_)) => {
                self.shared_metamethod(left, right, Event::Equal)
            }
            (Value::Text(a), Value::Text(b)) => {
                let shown = |text: TextId| self.heap.text(text).map(shown_parts).transpose();
                return Ok(shown(a)? == shown(b)?);
            }
            _ => return Ok(left == right),
        };
        let Some(handler) = handler else {
            return Ok(left == right);
        };
        self.stack.extend([handler, left, right]);
        Ok(is_true(self.call_for_value(host, 2)?))
    }

    /// The metamethod for `event` that `left` and `right` share: the one of `left` where both have the same metatable or the same metamethod, and `None` otherwise.
    fn shared_metamethod(&mut self, left: Value, right: Value, event: Event) -> Option<Value> {
        let handler = self.asked_metamethod(left, event);
        let other = self.asked_metamethod(right, event);
        let handler = handler?;
        if self.metatable(left) == self.metatable(right) {
            return Some(handler);
        }
        (other == Some(handler)).then_some(handler)
    }

    /// `<`, `<=`, `>` and `>=`: two numbers by their values, two strings by their bytes, and two other values of one type by the metamethod they share. `>` and `>=` are `<` and `<=` with the operands swapped.
    fn order(
        &mut self,
        host: &mut dyn Host,
        order: Order,
        operands: Operands,
    ) -> Result<(), Fault> {
        if let [.., left, right] = self.own_mut()
            && let (Value::Number(a), Value::Number(b)) = (*left, *right)
        {
            let (a, b) = match operands {
                Operands::AsWritten => (a, b),
                Operands::Swapped => (b, a),
            };
            *left = Value::Bool(order.holds(a.partial_cmp(&b)));
            self.stack.pop();
            return Ok(());
        }
        let (left, right) = self.pop_pair()?;
        let (left, right) = match operands {
            Operands::AsWritten => (left, right),
            Operands::Swapped => (right, left),
        };
        let holds = self.ordered(host, left, right, order)?;
        self.stack.push(Value::Bool(holds));
        Ok(())
    }

    /// Whether `left` is before `right` as `<` orders them.
    pub(crate) fn less(
        &mut self,
        host: &mut dyn Host,
        left: Value,
        right: Value,
    ) -> Result<bool, Fault> {
        self.ordered(host, left, right, Order::Before)
    }

    /// Whether `left` and `right` stand in `order`.
    pub(super) fn ordered(
        &mut self,
        host: &mut dyn Host,
        left: Value,
        right: Value,
        order: Order,
    ) -> Result<bool, Fault> {
        let refused = |story: &Self| Raised::Compare {
            left: story.type_name(left),
            operator: order.sign(),
            right: story.type_name(right),
        };
        if self.type_name(left) != self.type_name(right) {
            return Err(refused(self).into());
        }
        if let (Value::Number(a), Value::Number(b)) = (left, right) {
            return Ok(order.holds(a.partial_cmp(&b)));
        }
        if let (Value::String(a), Value::String(b)) = (left, right) {
            let (a, b) = (self.heap.string(a), self.heap.string(b));
            return Ok(order.holds(a.partial_cmp(&b)));
        }
        if let Some(handler) = self.order_metamethod(left, right, order.event()) {
            self.stack.extend([handler, left, right]);
            return Ok(is_true(self.call_for_value(host, 2)?));
        }
        if order == Order::NotAfter
            && let Some(handler) = self.order_metamethod(right, left, Event::Less)
        {
            self.stack.extend([handler, right, left]);
            return Ok(!is_true(self.call_for_value(host, 2)?));
        }
        Err(refused(self).into())
    }

    /// The metamethod for `event` that orders `left` and `right`: the one of `left`, where `right` has the same one.
    fn order_metamethod(&mut self, left: Value, right: Value, event: Event) -> Option<Value> {
        let handler = self.asked_metamethod(left, event);
        let other = self.asked_metamethod(right, event);
        handler.filter(|_| handler == other)
    }

    /// The story text that `..` makes of two operands, one of them story text and the other story text, a string or a number: the parts of both, in which a string or a number is one part that shows it as written. `None` for any other pair of operands.
    ///
    /// # Errors
    ///
    /// [`NoMemory`] where there is none for the story text.
    fn joined_text(&mut self, left: Value, right: Value) -> Result<Option<TextId>, NoMemory> {
        if !matches!(left, Value::Text(_)) && !matches!(right, Value::Text(_)) {
            return Ok(None);
        }
        let mut parts: Vec<StoryPart> = Vec::new();
        for operand in [left, right] {
            match operand {
                Value::Text(text) => {
                    for part in self.heap.text(text).unwrap_or_default() {
                        append_part(&mut parts, part)?;
                    }
                }
                Value::String(string) => {
                    append_value(&mut parts, self.heap.string(string).unwrap_or_default())?;
                }
                Value::Number(number) => {
                    append_value(&mut parts, number_text(number).as_bytes())?;
                }
                Value::Nil
                | Value::Void
                | Value::Bool(_)
                | Value::Table(_)
                | Value::Closure(_)
                | Value::Tuple(_)
                | Value::Symbol(_)
                | Value::Builtin(_)
                | Value::Iterator(_)
                | Value::Tag(_)
                | Value::Userdata(_)
                | Value::VarPtr(_) => return Ok(None),
            }
        }
        self.heap.try_new_text(parts).map(Some)
    }

    /// `..`: joins two strings or numbers into a string, joins story text with story text, a string or a number into story text, or asks the metamethod of either operand.
    fn concatenate(&mut self, host: &mut dyn Host) -> Result<(), Fault> {
        let (left, right) = self.pop_pair()?;
        if let Some(joined) = self.joined_text(left, right)? {
            self.stack.push(Value::Text(joined));
            return Ok(());
        }
        let mut joined = Buffer::default();
        if self.write_text(left, &mut joined)? && self.write_text(right, &mut joined)? {
            let joined = self.heap.try_intern(joined.bytes())?;
            self.stack.push(Value::String(joined));
            return Ok(());
        }
        let handler = self.asked_metamethod(left, Event::Concat);
        let handler = handler.or_else(|| self.asked_metamethod(right, Event::Concat));
        let Some(handler) = handler else {
            return Err(Raised::Concatenate {
                left: self.type_name(left),
                right: self.type_name(right),
            }
            .into());
        };
        self.stack.extend([handler, left, right]);
        let value = self.call_for_value(host, 2)?;
        self.stack.push(value);
        Ok(())
    }

    /// Adds the bytes of `value` to `text` where it is a string, and its number text where it is a number. `false` for any other value, which `..` does not join.
    ///
    /// # Errors
    ///
    /// [`NoMemory`] where there is none for the longer text.
    fn write_text(&self, value: Value, text: &mut Buffer) -> Result<bool, NoMemory> {
        if let Value::String(string) = value {
            text.add(self.heap.string(string).unwrap_or_default())?;
        } else if let Value::Number(number) = value {
            text.add(number_text(number).as_bytes())?;
        } else {
            return Ok(false);
        }
        Ok(true)
    }

    /// `#`: the bytes of a string, the bytes of the text that story text shows, the border of a table, or what the `__len` of a table or a userdata returns.
    fn length(&mut self, host: &mut dyn Host) -> Result<(), Fault> {
        let operand = self.pop_one()?;
        let operand = self.heap.single(operand);
        let handler = self.asked_metamethod(operand, Event::Length);
        let length = match (operand, handler) {
            (Value::String(string), _) => self.heap.string(string).map(<[u8]>::len),
            (Value::Text(text), _) => {
                let shown = self.heap.text(text).map(shown_text).transpose()?;
                shown.map(|shown| shown.len())
            }
            (Value::Table(table), None) => {
                self.note_fields(table);
                Some(self.length_of(table))
            }
            _ => None,
        };
        if let Some(length) = length {
            self.stack.push(Value::Number(length as f64));
            return Ok(());
        }
        let Some(handler) = handler else {
            return Err(Raised::Length {
                of: self.type_name(operand),
            }
            .into());
        };
        self.stack.extend([handler, operand, Value::Nil]);
        let value = self.call_for_value(host, 2)?;
        if !matches!(value, Value::Number(_)) {
            return Err(Raised::LengthResult.into());
        }
        self.stack.push(value);
        Ok(())
    }

    /// An operator of one operand that asks no metamethod and cannot fail.
    fn logic(&mut self, operator: fn(Value) -> Value) -> Result<(), Fault> {
        let base = self.floor(1)?;
        let top = self.stack.get(base).copied().unwrap_or(Value::Nil);
        let given = operator(self.heap.single(top));
        if let Some(top) = self.stack.get_mut(base) {
            *top = given;
        }
        Ok(())
    }

    /// An operator of two operands that gives one of them.
    fn choose(&mut self, operator: fn(Value, Value) -> Value) -> Result<(), Fault> {
        let (left, right) = self.pop_pair()?;
        self.stack.push(operator(left, right));
        Ok(())
    }

    /// A story's operator of two numbers, named `name` in a program.
    fn story_pair(
        &mut self,
        name: &'static str,
        operator: fn(f64, f64) -> f64,
    ) -> Result<(), Fault> {
        let (left, right) = self.pop_pair()?;
        let (a, b) = (
            self.story_operand(name, left)?,
            self.story_operand(name, right)?,
        );
        self.stack.push(Value::Number(operator(a, b)));
        Ok(())
    }

    /// A story's operator of one number, named `name` in a program.
    fn story_number(&mut self, name: &'static str, operator: fn(f64) -> f64) -> Result<(), Fault> {
        let operand = self.pop_one()?;
        let number = self.story_operand(name, self.heap.single(operand))?;
        self.stack.push(Value::Number(operator(number)));
        Ok(())
    }

    /// The number a story's operator named `name` takes `value` as: a number as itself, and a boolean as 1 or 0.
    fn story_operand(&self, name: &'static str, value: Value) -> Result<f64, Fault> {
        let kind = match value {
            Value::Number(number) => return Ok(number),
            Value::Bool(holds) => return Ok(f64::from(u8::from(holds))),
            Value::Nil | Value::Void => return Err(Raised::StoryOperator { name }.into()),
            Value::String(_) => "String",
            Value::Symbol(_) => "DivertTarget",
            Value::VarPtr(_) => "VariablePointer",
            Value::Text(_)
            | Value::Table(_)
            | Value::Closure(_)
            | Value::Tuple(_)
            | Value::Builtin(_)
            | Value::Iterator(_)
            | Value::Tag(_)
            | Value::Userdata(_) => "Object",
        };
        Err(Raised::StoryOperand { name, kind }.into())
    }
}

/// What `==` or `~=` asks of two values.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Asked {
    /// Whether they are equal, as `==` asks.
    Equal,
    /// Whether they are not, as `~=` asks.
    Unequal,
}

impl Asked {
    /// The operator's answer for two values that are equal, or are not.
    const fn answer(self, equal: bool) -> bool {
        match self {
            Self::Equal => equal,
            Self::Unequal => !equal,
        }
    }
}

/// The order `<` or `<=` asks two values to stand in.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Order {
    /// The first before the second, as `<` asks.
    Before,
    /// The first before the second or beside it, as `<=` asks.
    NotAfter,
}

impl Order {
    /// Whether two values that compare as `compared` stand in the order. Two that do not compare, as a number and NaN, stand in neither.
    fn holds(self, compared: Option<core::cmp::Ordering>) -> bool {
        match self {
            Self::Before => compared.is_some_and(core::cmp::Ordering::is_lt),
            Self::NotAfter => compared.is_some_and(core::cmp::Ordering::is_le),
        }
    }

    /// The operator as an error writes it.
    const fn sign(self) -> &'static str {
        match self {
            Self::Before => "<",
            Self::NotAfter => "<=",
        }
    }

    /// The metamethod that answers for the order.
    const fn event(self) -> Event {
        match self {
            Self::Before => Event::Less,
            Self::NotAfter => Event::LessOrEqual,
        }
    }
}

/// Whether a comparison takes its operands as the script wrote them or the other way round.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Operands {
    /// As written.
    AsWritten,
    /// The right one first, as `>` and `>=` take them.
    Swapped,
}

/// What an arithmetic operator gives for two numbers, as Luau computes it.
fn compute(event: Event, a: f64, b: f64) -> f64 {
    match event {
        Event::Add => a + b,
        Event::Subtract => a - b,
        Event::Multiply => a * b,
        Event::Divide => a / b,
        Event::FloorDivide => libm::floor(a / b),
        Event::Modulo => modulo(a, b),
        Event::Power => power(a, b),
        Event::Index
        | Event::NewIndex
        | Event::Call
        | Event::NameCall
        | Event::Negate
        | Event::Concat
        | Event::Length
        | Event::Equal
        | Event::Less
        | Event::LessOrEqual
        | Event::ToString => f64::NAN,
    }
}

/// `a % b` as Luau computes it: what is left of `a` once the whole multiples of `b` below it are taken away, which has the sign of `b`, and is no number where `b` is zero or infinite.
fn modulo(a: f64, b: f64) -> f64 {
    a - libm::floor(a / b) * b
}

/// `a ^ b`, where a square, a cube and a square root are computed exactly, as Luau computes them for an exponent a script writes out.
fn power(a: f64, b: f64) -> f64 {
    if b == 2.0 {
        a * a
    } else if b == 0.5 {
        libm::sqrt(a)
    } else if b == 3.0 {
        a * a * a
    } else {
        libm::pow(a, b)
    }
}

/// The smaller of two numbers as JavaScript's `Math.min` gives it: NaN where either is, and negative zero below zero.
fn minimum(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a < b || (a == b && a.is_sign_negative()) {
        a
    } else {
        b
    }
}

/// The larger of two numbers as JavaScript's `Math.max` gives it: NaN where either is, and zero above negative zero.
fn maximum(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a > b || (a == b && a.is_sign_positive()) {
        a
    } else {
        b
    }
}

#[cfg(test)]
mod tests {
    use alloc::string::String;
    use alloc::vec::Vec;

    use spark_corpus::{Code, Statement};
    use spark_program::IntrinsicOp;

    use super::{maximum, minimum, modulo, power};
    use crate::fixture::{
        evaluate, evaluate_statements, local_function, number, table_with_metatable, text,
    };
    use crate::value::SurfaceValue;

    type Returned = Result<Vec<SurfaceValue>, String>;

    fn binary(left: Code, operator: IntrinsicOp, right: Code) -> Returned {
        evaluate(&[left, right, Code::Intrinsic(operator), Code::Return])
    }

    fn unary(operator: IntrinsicOp, operand: Code) -> Returned {
        evaluate(&[operand, Code::Intrinsic(operator), Code::Return])
    }

    fn raises(message: &str) -> Returned {
        Err(message.into())
    }

    fn gives(value: SurfaceValue) -> Returned {
        Ok(Vec::from([value]))
    }

    /// What `main` returns after the local `t` is a table whose metatable holds `handlers`, when its last statement is `code`.
    fn with_metatable(handlers: &[(&str, &[&str], &[Code])], code: &[Code]) -> Returned {
        let mut statements = table_with_metatable(handlers);
        statements.push(Statement::new(code));
        evaluate_statements(&statements)
    }

    #[test]
    fn two_numbers_are_computed_as_luau_computes_them() {
        let (add, floor_divide) = (IntrinsicOp::Add, IntrinsicOp::FloorDivide);
        assert_eq!(binary(Code::Int(1), add, Code::Int(2)), gives(number(3.0)));
        assert_eq!(
            binary(Code::Int(7), floor_divide, Code::Int(2)),
            gives(number(3.0))
        );
        assert_eq!(
            binary(Code::Int(-7), IntrinsicOp::Modulo, Code::Int(3)),
            gives(number(2.0))
        );
        assert_eq!(
            binary(Code::Int(2), IntrinsicOp::Power, Code::Int(10)),
            gives(number(1024.0))
        );
        assert_eq!(
            binary(Code::Int(1), IntrinsicOp::Divide, Code::Int(0)),
            gives(number(f64::INFINITY))
        );
        assert_eq!(
            unary(IntrinsicOp::Negate, Code::Num(0.5)),
            gives(number(-0.5))
        );
    }

    #[test]
    fn a_string_that_reads_as_a_number_is_one_to_arithmetic() {
        assert_eq!(
            binary(Code::str("10"), IntrinsicOp::Add, Code::Int(1)),
            gives(number(11.0))
        );
        assert_eq!(
            binary(Code::Int(2), IntrinsicOp::Multiply, Code::str(" 0x10 ")),
            gives(number(32.0))
        );
        assert_eq!(
            unary(IntrinsicOp::Negate, Code::str("2")),
            gives(number(-2.0))
        );
        assert_eq!(
            binary(Code::str("abc"), IntrinsicOp::Add, Code::Int(1)),
            raises("attempt to perform arithmetic (add) on string and number")
        );
    }

    #[test]
    fn arithmetic_on_a_value_that_is_no_number_raises_luau_s_error() {
        assert_eq!(
            binary(Code::Nil, IntrinsicOp::Subtract, Code::Int(1)),
            raises("attempt to perform arithmetic (sub) on nil and number")
        );
        assert_eq!(
            binary(Code::True, IntrinsicOp::Add, Code::True),
            raises("attempt to perform arithmetic (add) on boolean")
        );
        assert_eq!(
            unary(IntrinsicOp::Negate, Code::MakeTable { pairs: 0 }),
            raises("attempt to perform arithmetic (unm) on table")
        );
    }

    #[test]
    fn two_numbers_and_two_strings_are_ordered_and_no_other_pair_is() {
        let holds = |holds: bool| gives(SurfaceValue::Bool(holds));
        let table = || Code::MakeTable { pairs: 0 };
        assert_eq!(
            binary(Code::Int(1), IntrinsicOp::Less, Code::Int(2)),
            holds(true)
        );
        assert_eq!(
            binary(Code::Int(2), IntrinsicOp::GreaterOrEqual, Code::Int(2)),
            holds(true)
        );
        assert_eq!(
            binary(Code::str("a"), IntrinsicOp::Less, Code::str("b")),
            holds(true)
        );
        assert_eq!(
            binary(Code::str("a"), IntrinsicOp::Greater, Code::str("B")),
            holds(true)
        );
        assert_eq!(
            binary(Code::Int(1), IntrinsicOp::Less, Code::str("2")),
            raises("attempt to compare number < string")
        );
        assert_eq!(
            binary(Code::Int(1), IntrinsicOp::GreaterOrEqual, Code::str("2")),
            raises("attempt to compare string <= number")
        );
        assert_eq!(
            binary(table(), IntrinsicOp::Less, table()),
            raises("attempt to compare table < table")
        );
    }

    #[test]
    fn values_of_two_types_are_never_equal() {
        let holds = |holds: bool| gives(SurfaceValue::Bool(holds));
        let table = || Code::MakeTable { pairs: 0 };
        let nan = || Code::Num(f64::NAN);
        assert_eq!(
            binary(Code::Int(1), IntrinsicOp::Equal, Code::Int(1)),
            holds(true)
        );
        assert_eq!(
            binary(Code::Int(1), IntrinsicOp::Equal, Code::str("1")),
            holds(false)
        );
        assert_eq!(
            binary(Code::str("a"), IntrinsicOp::Equal, Code::str("a")),
            holds(true)
        );
        assert_eq!(
            binary(Code::Nil, IntrinsicOp::NotEqual, Code::False),
            holds(true)
        );
        assert_eq!(binary(nan(), IntrinsicOp::Equal, nan()), holds(false));
        assert_eq!(binary(table(), IntrinsicOp::Equal, table()), holds(false));
        let same = [
            table(),
            Code::Dup,
            Code::Intrinsic(IntrinsicOp::Equal),
            Code::Return,
        ];
        assert_eq!(evaluate(&same), holds(true));
    }

    #[test]
    fn strings_and_numbers_are_joined_and_nothing_else_is() {
        assert_eq!(
            binary(Code::Int(1), IntrinsicOp::Concat, Code::Int(2)),
            gives(text("12"))
        );
        assert_eq!(
            binary(Code::str("a"), IntrinsicOp::Concat, Code::Num(0.5)),
            gives(text("a0.5"))
        );
        assert_eq!(
            binary(Code::Int(1), IntrinsicOp::Concat, Code::Nil),
            raises("attempt to concatenate number with nil")
        );
    }

    #[test]
    fn a_string_has_the_length_of_its_bytes_and_a_table_its_border() {
        assert_eq!(
            unary(IntrinsicOp::Length, Code::str("h\u{e9}llo")),
            gives(number(6.0))
        );
        let list = [
            Code::Int(1),
            Code::True,
            Code::Int(2),
            Code::True,
            Code::MakeTable { pairs: 2 },
            Code::Intrinsic(IntrinsicOp::Length),
            Code::Return,
        ];
        assert_eq!(evaluate(&list), gives(number(2.0)));
        assert_eq!(
            unary(IntrinsicOp::Length, Code::Int(5)),
            raises("attempt to get length of a number value")
        );
    }

    #[test]
    fn logic_takes_nil_and_false_as_false_and_gives_an_operand() {
        let holds = |holds: bool| gives(SurfaceValue::Bool(holds));
        assert_eq!(unary(IntrinsicOp::Not, Code::Int(0)), holds(false));
        assert_eq!(unary(IntrinsicOp::Truthy, Code::Nil), holds(false));
        assert_eq!(
            binary(Code::Nil, IntrinsicOp::Or, Code::Int(2)),
            gives(number(2.0))
        );
        assert_eq!(
            binary(Code::Int(1), IntrinsicOp::And, Code::Int(2)),
            gives(number(2.0))
        );
        assert_eq!(
            binary(Code::False, IntrinsicOp::And, Code::Int(2)),
            holds(false)
        );
    }

    #[test]
    fn a_story_s_operators_answer_as_the_typescript_vm_s_do() {
        assert_eq!(
            binary(Code::Int(1), IntrinsicOp::Min, Code::Int(2)),
            gives(number(1.0))
        );
        assert_eq!(
            binary(Code::Int(1), IntrinsicOp::Max, Code::True),
            gives(number(1.0))
        );
        assert_eq!(
            unary(IntrinsicOp::Floor, Code::Num(1.5)),
            gives(number(1.0))
        );
        assert_eq!(
            unary(IntrinsicOp::Ceiling, Code::Num(1.5)),
            gives(number(2.0))
        );
        assert_eq!(
            unary(IntrinsicOp::Int, Code::Num(-1.5)),
            gives(number(-2.0))
        );
        assert_eq!(unary(IntrinsicOp::Float, Code::Int(3)), gives(number(3.0)));
        assert_eq!(
            unary(IntrinsicOp::Floor, Code::Void),
            raises("Attempting to perform FLOOR on a nil value.")
        );
        assert_eq!(
            binary(Code::str("a"), IntrinsicOp::Min, Code::Int(1)),
            raises("Cannot perform operation MIN on String")
        );
    }

    #[test]
    fn an_operator_asks_the_metamethod_of_either_operand() {
        let adds: &[(&str, &[&str], &[Code])] =
            &[("__add", &["a", "b"], &[Code::Int(42), Code::Return])];
        let add = Code::Intrinsic(IntrinsicOp::Add);
        let left = [Code::get("t"), Code::Int(1), add.clone(), Code::Return];
        let right = [Code::Int(1), Code::get("t"), add, Code::Return];

        assert_eq!(with_metatable(adds, &left), gives(number(42.0)));
        assert_eq!(with_metatable(adds, &right), gives(number(42.0)));
    }

    #[test]
    fn unary_minus_gives_its_metamethod_the_operand_twice() {
        let same = [
            Code::get("a"),
            Code::get("b"),
            Code::Intrinsic(IntrinsicOp::Equal),
            Code::Return,
        ];
        let negates: &[(&str, &[&str], &[Code])] = &[("__unm", &["a", "b"], &same)];
        let code = [
            Code::get("t"),
            Code::Intrinsic(IntrinsicOp::Negate),
            Code::Return,
        ];

        assert_eq!(
            with_metatable(negates, &code),
            gives(SurfaceValue::Bool(true))
        );
    }

    #[test]
    fn two_tables_are_equal_by_the_eq_they_share() {
        let equal: &[(&str, &[&str], &[Code])] =
            &[("__eq", &["a", "b"], &[Code::True, Code::Return])];
        let other = [
            Code::MakeTable { pairs: 0 },
            Code::get("t"),
            Code::call_std("getmetatable", 1),
            Code::call_std("setmetatable", 2),
            Code::get("t"),
            Code::Intrinsic(IntrinsicOp::Equal),
            Code::Return,
        ];
        let plain = [
            Code::MakeTable { pairs: 0 },
            Code::get("t"),
            Code::Intrinsic(IntrinsicOp::Equal),
            Code::Return,
        ];

        assert_eq!(
            with_metatable(equal, &other),
            gives(SurfaceValue::Bool(true))
        );
        assert_eq!(
            with_metatable(equal, &plain),
            gives(SurfaceValue::Bool(false))
        );
    }

    #[test]
    fn an_ordering_asks_lt_and_le_asks_lt_the_other_way_round_where_there_is_no_le() {
        let less: &[(&str, &[&str], &[Code])] =
            &[("__lt", &["a", "b"], &[Code::False, Code::Return])];
        let compare = |operator| {
            [
                Code::get("t"),
                Code::get("t"),
                Code::Intrinsic(operator),
                Code::Return,
            ]
        };

        assert_eq!(
            with_metatable(less, &compare(IntrinsicOp::Less)),
            gives(SurfaceValue::Bool(false))
        );
        assert_eq!(
            with_metatable(less, &compare(IntrinsicOp::LessOrEqual)),
            gives(SurfaceValue::Bool(true))
        );
    }

    #[test]
    fn concatenation_and_length_ask_their_metamethods() {
        let joins: &[(&str, &[&str], &[Code])] = &[
            (
                "__concat",
                &["a", "b"],
                &[Code::str("joined"), Code::Return],
            ),
            ("__len", &["a"], &[Code::Int(7), Code::Return]),
        ];
        let join = [
            Code::str("x"),
            Code::get("t"),
            Code::Intrinsic(IntrinsicOp::Concat),
            Code::Return,
        ];
        let measure = [
            Code::get("t"),
            Code::Intrinsic(IntrinsicOp::Length),
            Code::Return,
        ];

        assert_eq!(with_metatable(joins, &join), gives(text("joined")));
        assert_eq!(with_metatable(joins, &measure), gives(number(7.0)));
    }

    #[test]
    fn a_len_metamethod_that_returns_no_number_raises_luau_s_error() {
        let measures: &[(&str, &[&str], &[Code])] =
            &[("__len", &["a"], &[Code::str("long"), Code::Return])];
        let measure = [
            Code::get("t"),
            Code::Intrinsic(IntrinsicOp::Length),
            Code::Return,
        ];

        assert_eq!(
            with_metatable(measures, &measure),
            raises("'__len' must return a number")
        );
    }

    #[test]
    fn a_table_and_a_userdata_ask_their_eq_whether_each_equals_itself() {
        let never = [Code::False, Code::Return];
        let handlers: &[(&str, &[&str], &[Code])] = &[("__eq", &["a", "b"], &never)];
        let compare = |operand: &str, operator| {
            [
                Code::get(operand),
                Code::get(operand),
                Code::Intrinsic(operator),
                Code::Return,
            ]
        };
        let proxy = |operator| {
            [
                Statement::new(&[Code::call_std("newproxy", 0), Code::local("proxy")]),
                local_function("never", "\0never", &["a", "b"], &[], &never),
                Statement::new(&[
                    Code::get("proxy"),
                    Code::call_std("getmetatable", 1),
                    Code::str("__eq"),
                    Code::get("never"),
                    Code::StoreIndex,
                ]),
                Statement::new(&compare("proxy", operator)),
            ]
        };

        assert_eq!(
            with_metatable(handlers, &compare("t", IntrinsicOp::Equal)),
            gives(SurfaceValue::Bool(false))
        );
        assert_eq!(
            with_metatable(handlers, &compare("t", IntrinsicOp::NotEqual)),
            gives(SurfaceValue::Bool(true))
        );
        assert_eq!(
            evaluate_statements(&proxy(IntrinsicOp::Equal)),
            gives(SurfaceValue::Bool(false))
        );
        assert_eq!(
            evaluate_statements(&proxy(IntrinsicOp::NotEqual)),
            gives(SurfaceValue::Bool(true))
        );
    }

    /// The code that pushes the story text a script writes as `written`.
    fn story_text(written: &str) -> Code {
        Code::StoryText(written.as_bytes().to_vec())
    }

    /// Story text of one part, as it copies out.
    fn shown_as(written: &str) -> SurfaceValue {
        let part = [
            (b"kind"[..].into(), text("text")),
            (b"text"[..].into(), text(written)),
        ];
        SurfaceValue::List(Vec::from([SurfaceValue::Map(Vec::from(part))]))
    }

    #[test]
    fn story_text_joins_story_text_strings_and_numbers_into_story_text() {
        let join = IntrinsicOp::Concat;
        let table = || Code::MakeTable { pairs: 0 };

        assert_eq!(
            binary(story_text("a"), join, story_text("b")),
            gives(shown_as("ab"))
        );
        assert_eq!(
            binary(story_text("a "), join, Code::str("and")),
            gives(shown_as("a and"))
        );
        assert_eq!(
            binary(Code::Num(1.5), join, story_text(" b")),
            gives(shown_as("1.5 b"))
        );
        assert_eq!(
            binary(story_text("a"), join, Code::str(r"\*")),
            gives(shown_as(r"a\\*"))
        );
        assert_eq!(
            binary(story_text(""), join, Code::str("")),
            gives(SurfaceValue::List(Vec::new()))
        );
        assert_eq!(
            binary(story_text("a"), join, Code::Nil),
            raises("attempt to concatenate table with nil")
        );
        assert_eq!(
            binary(table(), join, story_text("a")),
            raises("attempt to concatenate table with table")
        );
    }

    #[test]
    fn two_story_texts_are_equal_when_they_show_the_same_and_story_text_equals_nothing_else() {
        let holds = |holds: bool| gives(SurfaceValue::Bool(holds));
        let equal = IntrinsicOp::Equal;
        let joined = [
            story_text("a "),
            Code::str("*"),
            Code::Intrinsic(IntrinsicOp::Concat),
            story_text(r"a \*"),
            Code::Intrinsic(equal),
            Code::Return,
        ];

        assert_eq!(
            binary(story_text("ab"), equal, story_text("ab")),
            holds(true)
        );
        assert_eq!(
            binary(story_text(r"\a"), equal, story_text("a")),
            holds(true)
        );
        assert_eq!(
            binary(story_text("a"), equal, story_text("b")),
            holds(false)
        );
        assert_eq!(
            binary(story_text("a"), IntrinsicOp::NotEqual, story_text("b")),
            holds(true)
        );
        assert_eq!(evaluate(&joined), holds(true));
        assert_eq!(binary(story_text("a"), equal, Code::str("a")), holds(false));
        assert_eq!(
            binary(story_text("a"), equal, Code::MakeTable { pairs: 0 }),
            holds(false)
        );
    }

    #[test]
    fn the_length_of_story_text_is_the_bytes_of_the_text_it_shows() {
        let length = |written: &str| unary(IntrinsicOp::Length, story_text(written));

        assert_eq!(length("hello"), gives(number(5.0)));
        assert_eq!(length(r"\*a\*"), gives(number(3.0)));
        assert_eq!(length("h\u{e9}llo"), gives(number(6.0)));
        assert_eq!(length(r"a\"), gives(number(1.0)));
        assert_eq!(length(""), gives(number(0.0)));
    }

    #[test]
    fn story_text_is_a_table_with_no_entry_to_an_index_and_to_every_other_operator() {
        let text = || story_text("abc");
        let read = |key: Code| evaluate(&[text(), key, Code::Index, Code::Return]);
        let written = [
            text(),
            Code::str("x"),
            Code::Int(1),
            Code::StoreIndex,
            Code::Nil,
            Code::Return,
        ];

        assert_eq!(read(Code::str("x")), gives(SurfaceValue::Nil));
        assert_eq!(read(Code::str("$parts")), gives(SurfaceValue::Nil));
        assert_eq!(read(Code::Int(1)), gives(SurfaceValue::Nil));
        assert_eq!(
            evaluate(&written),
            raises("attempt to index table with 'x'")
        );
        assert_eq!(
            binary(text(), IntrinsicOp::Less, text()),
            raises("attempt to compare table < table")
        );
        assert_eq!(
            binary(text(), IntrinsicOp::Add, Code::Int(1)),
            raises("attempt to perform arithmetic (add) on table and number")
        );
        assert_eq!(
            unary(IntrinsicOp::Negate, text()),
            raises("attempt to perform arithmetic (unm) on table")
        );
        assert_eq!(
            binary(text(), IntrinsicOp::Concat, Code::True),
            raises("attempt to concatenate table with boolean")
        );
        assert_eq!(
            unary(IntrinsicOp::Truthy, text()),
            gives(SurfaceValue::Bool(true))
        );
    }

    #[test]
    fn a_remainder_has_the_sign_of_its_divisor_and_is_no_number_by_zero_or_infinity() {
        assert_eq!(modulo(7.0, 3.0), 1.0);
        assert_eq!(modulo(-7.0, 3.0), 2.0);
        assert_eq!(modulo(7.0, -3.0), -2.0);
        assert_eq!(modulo(-1.0, -7.0), -1.0);
        assert!(modulo(-0.0, 1.0).is_sign_positive());
        assert!(modulo(5.5, f64::INFINITY).is_nan());
        assert!(modulo(-5.5, f64::INFINITY).is_nan());
        assert!(modulo(5.0, 0.0).is_nan());
    }

    #[test]
    fn a_square_a_cube_and_a_square_root_are_exact() {
        assert_eq!(power(3.0, 2.0), 9.0);
        assert_eq!(power(3.0, 3.0), 27.0);
        assert_eq!(power(2.0, 0.5), core::f64::consts::SQRT_2);
        assert_eq!(power(2.0, 10.0), 1024.0);
    }

    #[test]
    fn the_smaller_and_the_larger_of_two_numbers_are_as_javascript_gives_them() {
        assert_eq!(minimum(1.0, 2.0), 1.0);
        assert_eq!(maximum(1.0, 2.0), 2.0);
        assert!(minimum(0.0, -0.0).is_sign_negative());
        assert!(maximum(-0.0, 0.0).is_sign_positive());
        assert!(minimum(f64::NAN, 1.0).is_nan());
        assert!(maximum(1.0, f64::NAN).is_nan());
    }
}
