//! The checks a decoded program passes before anything runs it.
//!
//! A chunk is decoded on its own, so what its instructions name outside it is checked here, against the whole program. After [`operands`] every string an instruction names is in the string table, and whatever runs the program finds each one.

use crate::chunk::Chunk;
use crate::error::ProgramError;
use crate::table::StringTable;

/// Checks that every instruction of `chunks` names only strings that `strings` holds.
///
/// # Errors
///
/// [`ProgramError::Operand`] for the first instruction that names a string the table does not hold.
pub(crate) fn operands<'program>(
    chunks: impl Iterator<Item = &'program Chunk>,
    strings: &StringTable,
) -> Result<(), ProgramError> {
    for chunk in chunks {
        for (index, instruction) in (0..).zip(chunk.code()) {
            if instruction
                .strings()
                .any(|string| strings.get(string).is_none())
            {
                return Err(ProgramError::Operand {
                    chunk: chunk.id(),
                    offset: chunk.address(index).offset(),
                });
            }
        }
    }
    Ok(())
}
