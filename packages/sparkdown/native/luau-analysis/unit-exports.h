#pragma once
#include "Luau/Frontend.h"
#include "Luau/Module.h"
#include "Luau/Scope.h"
#include <map>
#include <memory>
#include <set>
#include <string>

namespace SparkdownAnalysis {

struct UnitExports {
    Luau::ModulePtr owner;
    Luau::TypeArena arena;
    std::map<std::string, Luau::Binding> values;
    std::map<std::string, Luau::TypeFun> types;
    Luau::ScopePtr typeFunctionScope;
    std::size_t serial = 0;

    const Luau::ScopePtr& valuesIn(const Luau::ScopePtr& program);
    void installTypes(const Luau::ScopePtr& scope) const;

private:
    Luau::ScopePtr valueScope;
};

struct ExportChanges {
    std::set<std::string> names;
    bool typeFunctions = false;
};

std::shared_ptr<UnitExports> captureExports(Luau::Frontend& frontend, const Luau::ModulePtr& module);
ExportChanges changedExports(const UnitExports& before, const UnitExports& after);

}
