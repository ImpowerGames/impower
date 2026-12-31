//! The operators an instruction can name.
//!
//! A program names an operator as it names a library function, by a string. [`IntrinsicOp`] is that name read once, when the program is loaded, so whatever runs the program looks no operator up.

/// An operator, or a function that a story calls as one.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum IntrinsicOp {
    /// `a + b`.
    Add,
    /// `a - b`.
    Subtract,
    /// `a * b`.
    Multiply,
    /// `a / b`.
    Divide,
    /// `a // b`.
    FloorDivide,
    /// `a % b`.
    Modulo,
    /// `a ^ b`.
    Power,
    /// `-a`.
    Negate,
    /// `a == b`.
    Equal,
    /// `a ~= b`.
    NotEqual,
    /// `a < b`.
    Less,
    /// `a <= b`.
    LessOrEqual,
    /// `a > b`.
    Greater,
    /// `a >= b`.
    GreaterOrEqual,
    /// `a .. b`.
    Concat,
    /// `#a`.
    Length,
    /// `not a`.
    Not,
    /// `a and b`, with both computed.
    And,
    /// `a or b`, with both computed.
    Or,
    /// Whether Luau counts a value as true.
    Truthy,
    /// The smaller of two numbers.
    Min,
    /// The larger of two numbers.
    Max,
    /// The largest whole number at or below a number.
    Floor,
    /// The smallest whole number at or above a number.
    Ceiling,
    /// A number as a whole one.
    Int,
    /// A number as one that may have a fraction.
    Float,
}

impl IntrinsicOp {
    /// Whether it does what a function of the library does, as the least of two numbers is one, and so counts as a call where calls are counted. An operator that a script writes as a sign or a word is none.
    #[must_use]
    pub const fn is_function(self) -> bool {
        matches!(
            self,
            Self::Min | Self::Max | Self::Floor | Self::Ceiling | Self::Int | Self::Float
        )
    }

    /// The operator that a program names `name`, or `None` where that names no operator.
    pub(crate) const fn named(name: &[u8]) -> Option<Self> {
        Some(match name {
            b"+" => Self::Add,
            b"-" => Self::Subtract,
            b"*" => Self::Multiply,
            b"/" => Self::Divide,
            b"//" => Self::FloorDivide,
            b"%" => Self::Modulo,
            b"POW" => Self::Power,
            b"_" => Self::Negate,
            b"==" => Self::Equal,
            b"!=" => Self::NotEqual,
            b"<" => Self::Less,
            b"<=" => Self::LessOrEqual,
            b">" => Self::Greater,
            b">=" => Self::GreaterOrEqual,
            b".." => Self::Concat,
            b"LEN" => Self::Length,
            b"not" => Self::Not,
            b"and" => Self::And,
            b"or" => Self::Or,
            b"TRUTHY" => Self::Truthy,
            b"MIN" => Self::Min,
            b"MAX" => Self::Max,
            b"FLOOR" => Self::Floor,
            b"CEILING" => Self::Ceiling,
            b"INT" => Self::Int,
            b"FLOAT" => Self::Float,
            _ => return None,
        })
    }

    /// How many values the operator takes.
    #[must_use]
    pub const fn operands(self) -> u16 {
        match self {
            Self::Negate
            | Self::Length
            | Self::Not
            | Self::Truthy
            | Self::Floor
            | Self::Ceiling
            | Self::Int
            | Self::Float => 1,
            Self::Add
            | Self::Subtract
            | Self::Multiply
            | Self::Divide
            | Self::FloorDivide
            | Self::Modulo
            | Self::Power
            | Self::Equal
            | Self::NotEqual
            | Self::Less
            | Self::LessOrEqual
            | Self::Greater
            | Self::GreaterOrEqual
            | Self::Concat
            | Self::And
            | Self::Or
            | Self::Min
            | Self::Max => 2,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::IntrinsicOp;

    #[test]
    fn a_program_s_name_for_an_operator_is_the_operator() {
        assert_eq!(IntrinsicOp::named(b"POW"), Some(IntrinsicOp::Power));
        assert_eq!(IntrinsicOp::named(b"_"), Some(IntrinsicOp::Negate));
        assert_eq!(IntrinsicOp::named(b"!="), Some(IntrinsicOp::NotEqual));
        assert_eq!(IntrinsicOp::named(b"LEN"), Some(IntrinsicOp::Length));
        assert_eq!(IntrinsicOp::named(b"math.floor"), None);
        assert_eq!(IntrinsicOp::named(b""), None);
    }

    #[test]
    fn an_operator_takes_one_value_or_two() {
        assert_eq!(IntrinsicOp::Negate.operands(), 1);
        assert_eq!(IntrinsicOp::Concat.operands(), 2);
    }
}
