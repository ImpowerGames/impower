#pragma once
#include "Luau/Frontend.h"
#include "Luau/Module.h"
#include "Luau/Scope.h"
#include <functional>
#include <map>
#include <memory>
#include <set>
#include <string>
#include <vector>

namespace SparkdownAnalysis {

struct AliasInstance {
    Luau::TypeId type;
    std::size_t repeatsBelow;
};

using AliasInstances = std::map<std::string, AliasInstance>;

struct UnitExports {
    Luau::ModulePtr owner;
    Luau::TypeArena arena;
    std::map<std::string, Luau::Binding> values;
    Luau::TypeArena openArena;
    std::map<std::string, Luau::Binding> open;
    std::map<std::string, Luau::TypeFun> types;
    std::map<std::string, std::size_t> repeatsBelow;
    Luau::ScopePtr typeFunctionScope;
    std::size_t serial = 0;
    std::vector<std::shared_ptr<const void>> held;
    std::shared_ptr<UnitExports> followed;
    std::set<std::string> kinds;

    bool isNamedIn(const std::set<std::string>& names) const;
    const Luau::ScopePtr& valuesIn(const Luau::ScopePtr& program);
    Luau::ScopePtr valuesWithout(const std::set<Luau::AstName>& stored, const Luau::ScopePtr& parent) const;
    AliasInstances installTypes(const Luau::ScopePtr& scope) const;
    std::vector<Luau::TypeId> bindOpenTables(Luau::Scope& scope, const std::set<std::string>& mentions, Luau::NotNull<Luau::BuiltinTypes> builtins) const;

private:
    Luau::ScopePtr valueScope;
};

struct ExportChanges {
    std::set<std::string> names;
    bool typeFunctions = false;
};

std::shared_ptr<UnitExports> captureExports(Luau::Frontend& frontend, const Luau::ModulePtr& module, const Luau::SourceModule& source);
std::shared_ptr<UnitExports> captureFollowed(Luau::Frontend& frontend, const Luau::ModulePtr& module, const Luau::SourceModule& source, const std::set<Luau::AstName>& stored, const std::function<bool(Luau::TypeId)>& isDefinition);
ExportChanges changedExports(const UnitExports& before, const UnitExports& after);
void dropAliasErrors(Luau::Module& module, const Luau::SourceModule& source, const AliasInstances& aliases);

}
