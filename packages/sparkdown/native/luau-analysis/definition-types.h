#pragma once
#include "Luau/Type.h"
#include "Luau/Module.h"
#include "Luau/Scope.h"
#include "Luau/TypeArena.h"
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <vector>

namespace SparkdownAnalysis {

struct DefinitionLevel {
    std::string type;
    std::vector<std::string> path;
};

struct UndeclaredProperty {
    Luau::Location location;
    DefinitionLevel level;
    std::string key;
    bool written;
};

class DefinitionTypes {
public:
    bool setShape(const std::string& type, const std::string& shape);
    void forgetTypes();

    Luau::ScopePtr scopeFor(const std::set<std::string>& mentions, const Luau::ScopePtr& visible, const Luau::ScopePtr& program, Luau::AstNameTable& names, const Luau::BuiltinTypes& builtins);
    std::vector<UndeclaredProperty> undeclaredIn(const Luau::Module& module, const Luau::SourceModule& source) const;

private:
    struct Kind {
        std::string shape;
        std::unique_ptr<Luau::TypeArena> arena;
        Luau::TypeId table = nullptr;
    };
    std::map<std::string, Kind> kinds;
    std::map<Luau::TypeId, DefinitionLevel> levels;

    void forgetTable(Kind& kind);
    const DefinitionLevel* levelOf(Luau::TypeId type) const;
};

}
