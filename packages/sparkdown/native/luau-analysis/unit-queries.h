#pragma once
#include "units.h"
#include "Luau/TypeArena.h"
#include <optional>
#include <vector>

namespace SparkdownAnalysis {

struct StoryAncestry {
    std::vector<Luau::AstNode*> nodes;
    Luau::Scope* scope = nullptr;
};

struct TypeAt {
    Luau::TypeId type;
    bool written = false;
};

std::optional<TypeAt> typeAt(const Unit& unit, Luau::TypeArena& arena, Luau::Position position);
std::optional<TypeAt> typeAt(const Luau::Module& module, const Luau::SourceModule& source, Luau::TypeArena& arena, Luau::Position position);
std::optional<StoryAncestry> storyAncestryAt(const Unit& unit, Luau::Position position);

}
