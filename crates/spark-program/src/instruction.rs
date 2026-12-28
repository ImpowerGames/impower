//! The decoded instructions of a chunk and the operators they name.
//!
//! A chunk writes an instruction as two words. The first holds the opcode in its low byte, flags that belong to the opcode in the next byte, and a 16-bit operand, `aux`, in its high half; the second is a signed operand, `arg`. [`Instruction::decode`] reads a pair once, when the program is loaded, so whatever runs a program matches on an [`Instruction`] and never reads a word. A pair whose opcode this reader does not know, or whose flags it does not know for that opcode, is [`Undecoded::Unknown`]: no instruction is half read.

/// The index of an entry of a program's string table.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct StringIndex(u32);

impl StringIndex {
    /// The index as a position in the string table.
    #[must_use]
    pub const fn get(self) -> usize {
        self.0 as usize
    }
}

/// What a [`Instruction::Str`] pushes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StrForm {
    /// The string itself.
    String,
    /// Story text whose one text part is the string, or with no part when the string is empty.
    StoryText,
}

/// One instruction of a chunk's code.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Instruction {
    /// Marks where a beat starts. Running it does nothing.
    LineStart,
    /// Pushes a string of the string table.
    Str {
        /// The string.
        string: StringIndex,
        /// Whether the string is pushed as a string or as story text.
        form: StrForm,
    },
    /// Pops `pairs` keys with their values, and pushes a table that holds them.
    MakeTable {
        /// How many pairs of a key and a value the table is made of.
        pairs: u32,
    },
    /// Calls a library function with the values on top of the stack, and drops what it returns.
    CallStd {
        /// The string that names the function.
        name: StringIndex,
        /// How many values the call takes off the stack as its arguments.
        arity: u16,
    },
    /// Stops the flow.
    Done,
}

/// Why a pair of words is no [`Instruction`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Undecoded {
    /// The opcode, or these flags on it, is not one this reader knows.
    Unknown {
        /// The opcode.
        opcode: u8,
        /// The flags.
        flags: u8,
    },
    /// The operand is negative where it is an index or a count.
    Operand,
}

mod opcode {
    pub(super) const LINE_START: u8 = 1;
    pub(super) const STR: u8 = 6;
    pub(super) const MAKE_TABLE: u8 = 10;
    pub(super) const CALL_STD: u8 = 12;
    pub(super) const DONE: u8 = 13;
}

/// The flag of a `Str` that pushes story text.
const STR_RUNS: u8 = 1;

/// The flag of a `CallStd` that drops what the function returns.
const CALL_DISCARD: u8 = 1;

impl Instruction {
    /// Reads the instruction that the two words `word` and `arg` write.
    ///
    /// # Errors
    ///
    /// [`Undecoded::Unknown`] for an opcode or flags this reader does not know, and [`Undecoded::Operand`] for a negative index or count.
    pub(crate) fn decode(word: i32, arg: i32) -> Result<Self, Undecoded> {
        let [opcode, flags, aux_low, aux_high] = word.to_le_bytes();
        let unsigned = || u32::try_from(arg).map_err(|_| Undecoded::Operand);
        match (opcode, flags) {
            (opcode::LINE_START, 0) => Ok(Self::LineStart),
            (opcode::STR, 0) => Ok(Self::Str {
                string: StringIndex(unsigned()?),
                form: StrForm::String,
            }),
            (opcode::STR, STR_RUNS) => Ok(Self::Str {
                string: StringIndex(unsigned()?),
                form: StrForm::StoryText,
            }),
            (opcode::MAKE_TABLE, 0) => Ok(Self::MakeTable { pairs: unsigned()? }),
            (opcode::CALL_STD, CALL_DISCARD) => Ok(Self::CallStd {
                name: StringIndex(unsigned()?),
                arity: u16::from_le_bytes([aux_low, aux_high]),
            }),
            (opcode::DONE, 0) => Ok(Self::Done),
            _ => Err(Undecoded::Unknown { opcode, flags }),
        }
    }

    /// The strings of the string table that the instruction names.
    pub(crate) fn strings(self) -> impl Iterator<Item = StringIndex> {
        match self {
            Self::Str { string, .. } => Some(string),
            Self::CallStd { name, .. } => Some(name),
            Self::LineStart | Self::MakeTable { .. } | Self::Done => None,
        }
        .into_iter()
    }
}

#[cfg(test)]
mod tests {
    use super::{Instruction, StrForm, StringIndex, Undecoded};

    const fn word(opcode: u8, flags: u8, aux: u16) -> i32 {
        i32::from_le_bytes([opcode, flags, aux.to_le_bytes()[0], aux.to_le_bytes()[1]])
    }

    #[test]
    fn each_known_pair_decodes_to_its_instruction() {
        assert_eq!(
            Instruction::decode(word(1, 0, 0), 0),
            Ok(Instruction::LineStart)
        );
        assert_eq!(
            Instruction::decode(word(6, 0, 0), 3),
            Ok(Instruction::Str {
                string: StringIndex(3),
                form: StrForm::String
            })
        );
        assert_eq!(
            Instruction::decode(word(6, 1, 0), 3),
            Ok(Instruction::Str {
                string: StringIndex(3),
                form: StrForm::StoryText
            })
        );
        assert_eq!(
            Instruction::decode(word(10, 0, 0), 2),
            Ok(Instruction::MakeTable { pairs: 2 })
        );
        assert_eq!(
            Instruction::decode(word(12, 1, 0x0102), 4),
            Ok(Instruction::CallStd {
                name: StringIndex(4),
                arity: 0x0102
            })
        );
        assert_eq!(
            Instruction::decode(word(13, 0, 0), 0),
            Ok(Instruction::Done)
        );
    }

    #[test]
    fn an_opcode_the_reader_does_not_know_is_named() {
        assert_eq!(
            Instruction::decode(word(23, 3, 0), 6),
            Err(Undecoded::Unknown {
                opcode: 23,
                flags: 3
            })
        );
    }

    #[test]
    fn flags_the_reader_does_not_know_for_an_opcode_are_named_with_it() {
        assert_eq!(
            Instruction::decode(word(12, 0, 1), 4),
            Err(Undecoded::Unknown {
                opcode: 12,
                flags: 0
            })
        );
        assert_eq!(
            Instruction::decode(word(10, 1, 0), 2),
            Err(Undecoded::Unknown {
                opcode: 10,
                flags: 1
            })
        );
        assert_eq!(
            Instruction::decode(word(13, 1, 0), 0),
            Err(Undecoded::Unknown {
                opcode: 13,
                flags: 1
            })
        );
    }

    #[test]
    fn a_negative_index_or_count_is_no_operand() {
        assert_eq!(
            Instruction::decode(word(6, 0, 0), -1),
            Err(Undecoded::Operand)
        );
        assert_eq!(
            Instruction::decode(word(10, 0, 0), -2),
            Err(Undecoded::Operand)
        );
    }
}
