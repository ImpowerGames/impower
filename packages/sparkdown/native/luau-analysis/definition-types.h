#pragma once
#include "unit-exports.h"
#include "Luau/Module.h"
#include "Luau/Scope.h"
#include "Luau/Type.h"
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

struct ShapeLevel {
    std::string type;
    std::map<std::string, std::string> leaves;
    std::map<std::string, ShapeLevel> inner;
    std::unique_ptr<ShapeLevel> items;
    std::unique_ptr<ShapeLevel> made;
    bool keyed = false;
    bool open = false;
    std::string openType;
};

struct DefinitionTables {
    Luau::TypeArena arena;
    std::map<Luau::TypeId, DefinitionLevel> levels;
    std::vector<std::shared_ptr<const UnitExports>> annotations;
    Luau::TypeId table = nullptr;
    std::optional<Luau::TypeId> made;
    bool typed = false;
};

struct DefinitionScope {
    Luau::ScopePtr scope;
    std::vector<std::shared_ptr<const void>> tables;
    std::set<std::string> kinds;
};

enum class PropertyTypes { Any, Unannotated, Written };

class DefinitionTypes {
public:
    bool setShape(const std::string& type, const std::string& shape);
    std::set<std::string> setAnnotations(const std::string& document, std::shared_ptr<const UnitExports> types);
    bool holdAnnotations(const std::set<std::string>& mentions) const;
    void forgetTypes();

    std::optional<DefinitionScope> scopeFor(PropertyTypes properties, const std::set<std::string>& mentions, const Luau::ScopePtr& visible, const Luau::ScopePtr& program,
        Luau::AstNameTable& names, const Luau::BuiltinTypes& builtins, Luau::TypeId storyText);
    std::vector<UndeclaredProperty> undeclaredIn(const Luau::Module& module, const Luau::SourceModule& source) const;
    void dropPropertyErrors(Luau::Module& module) const;
    const DefinitionLevel* levelOf(Luau::TypeId type, bool typed = false) const;

private:
    struct Kind {
        std::string text;
        ShapeLevel shape;
        std::set<std::string> documents;
        std::map<PropertyTypes, std::shared_ptr<DefinitionTables>> tables;
    };
    std::map<std::string, Kind> kinds;
    std::map<std::string, std::shared_ptr<const UnitExports>> annotations;
    std::map<const Luau::TypeArena*, std::weak_ptr<const DefinitionTables>> arenas;

    std::shared_ptr<DefinitionTables> tablesOf(const std::string& name, Kind& kind, PropertyTypes properties, const Luau::BuiltinTypes& builtins, Luau::TypeId storyText);
};

}
