#pragma once
#include "units.h"
#include "Luau/AutocompleteTypes.h"
#include "Luau/TypeArena.h"

namespace SparkdownAnalysis {

struct Cursor {
    Luau::Position position;
    Luau::Position tokenBefore;
    std::optional<Luau::Position> tokenAfter;
};

Luau::AutocompleteResult completionsAt(const Unit& unit, const CurrentNames& names, Luau::Frontend& frontend, Luau::TypeArena& arena, const Cursor& cursor);
Luau::AutocompleteResult completionsAt(const Luau::ModulePtr& module, const Luau::SourceModule& source, Luau::Frontend& frontend, Luau::TypeArena& arena, Luau::Position position);

}
