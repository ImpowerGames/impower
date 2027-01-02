#pragma once
#include "unit-exports.h"
#include "Luau/Module.h"
#include "Luau/Scope.h"
#include "Luau/Type.h"
#include "Luau/TypeArena.h"
#include <deque>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <utility>
#include <vector>

namespace SparkdownAnalysis {

struct DefinitionLevel {
    std::string type;
    std::vector<std::string> path;
    std::vector<std::string> added;
    std::vector<std::string> kinds;
    bool holdsDefinitions = false;
};

struct UndeclaredProperty {
    Luau::Location location;
    Luau::Location expression;
    DefinitionLevel level;
    std::string key;
    bool written;
};

struct FieldOwner {
    std::string name;
    std::vector<std::string> path;
};

struct MissedField {
    std::string key;
    std::vector<FieldOwner> owners;
};

struct ShapeLevel {
    std::string type;
    std::string maker;
    std::map<std::string, std::string> leaves;
    std::map<std::string, ShapeLevel> inner;
    std::map<std::string, ShapeLevel> entries;
    std::unique_ptr<ShapeLevel> items;
    std::unique_ptr<ShapeLevel> made;
    bool keyed = false;
    bool open = false;
    bool store = false;
    std::string openType;
    std::set<std::string> written;
    std::set<std::string> absent;
    std::set<std::string> declared;
    std::set<std::string> fromFile;
    std::vector<std::pair<std::string, std::string>> held;
    std::vector<std::pair<std::string, std::string>> lists;
    std::vector<std::pair<std::string, std::string>> tables;
};

using HeldDefinition = std::pair<std::string, std::string>;
using HeldDefinitions = std::vector<HeldDefinition>;

using AnnotationTypes = std::map<std::string, std::shared_ptr<const UnitExports>>;
using AnnotationInputs = std::vector<std::shared_ptr<const UnitExports>>;

struct KindVersion {
    std::size_t shape = 0;
    AnnotationInputs annotations;

    bool operator==(const KindVersion& other) const { return shape == other.shape && annotations == other.annotations; }
};

struct HeldKinds;

struct DefinitionTables {
    Luau::TypeArena arena;
    std::size_t serial = 0;
    std::deque<DefinitionLevel> levels;
    std::set<Luau::TypeId> functions;
    std::vector<Luau::TypeId> wholes;
    std::map<Luau::TypeId, Luau::TypeId> blocks;
    Luau::TypeId notNil = nullptr;
    AnnotationInputs annotations;
    std::map<std::string, KindVersion> named;
    std::shared_ptr<const HeldKinds> held;
    Luau::TypeId table = nullptr;
    std::optional<Luau::TypeId> made;
    std::optional<Luau::TypeId> madeToRead;
    bool typed = false;
};

struct HeldKinds : DefinitionTables {
    std::map<HeldDefinitions, Luau::TypeId> tables;
    std::map<HeldDefinitions, std::set<HeldDefinitions>> reads;
};

struct DefinitionScope {
    Luau::ScopePtr scope;
    std::vector<std::shared_ptr<const void>> tables;
    std::set<std::string> kinds;
    std::set<std::string> named;
};

class DefinitionTypes {
public:
    bool setShape(const std::string& type, const std::string& shape);
    std::set<std::string> kindsAnnotatedIn(const std::set<std::string>& documents) const;
    AnnotationInputs inputsOf(const std::set<std::string>& mentions, const AnnotationTypes& written) const;
    void keepTablesOf(const std::vector<AnnotationTypes>& passes);
    void forgetTypes();

    std::optional<DefinitionScope> scopeFor(const AnnotationTypes& written, bool typed, const std::set<std::string>& mentions, const Luau::ScopePtr& visible, const Luau::ScopePtr& program,
        Luau::AstNameTable& names, const Luau::BuiltinTypes& builtins, Luau::TypeId storyText);
    std::vector<UndeclaredProperty> undeclaredIn(const Luau::Module& module, const Luau::SourceModule& source) const;
    void dropPropertyErrors(Luau::Module& module, const Luau::SourceModule& source) const;
    std::map<const Luau::TypeError*, MissedField> missedFields(const Luau::Module& module, const Luau::SourceModule& source, const UnitExports* environment) const;
    void nameBlocks(Luau::Module& module) const;
    static void leaveOutGivenItems(Luau::Module& module);
    static void dropRepeated(Luau::Module& module, const std::vector<UndeclaredProperty>& undeclared, const std::set<std::string>& kinds);
    const DefinitionLevel* levelOf(Luau::TypeId type, bool typed = false) const;

private:
    Luau::TypeId kindLacking(Luau::TypeId type, const std::string& key) const;
    struct Kind {
        std::string text;
        ShapeLevel shape;
        std::set<std::string> documents;
        std::size_t version = 0;
        mutable std::shared_ptr<const ShapeLevel> anyOfKind;
        std::map<AnnotationInputs, std::shared_ptr<DefinitionTables>> untyped;
        std::map<AnnotationInputs, std::shared_ptr<DefinitionTables>> typed;

        AnnotationInputs inputs(const AnnotationTypes& written) const;
    };
    std::map<std::string, Kind> kinds;
    std::shared_ptr<HeldKinds> heldKinds;
    std::size_t nextVersion = 0;
    std::size_t nextSerial = 0;
    std::map<std::size_t, std::weak_ptr<const DefinitionTables>> made;

    bool isDefinitionFunction(Luau::TypeId type) const;
    std::pair<std::shared_ptr<const DefinitionTables>, std::size_t> holderOf(Luau::TypeId type) const;
    std::optional<Luau::TypeId> madeToRead(Luau::TypeId type) const;
    KindVersion versionOf(const std::string& name, const AnnotationTypes& written) const;
    const ShapeLevel* shapeOf(const HeldDefinition& held) const;
    std::shared_ptr<DefinitionTables> tablesOf(const std::string& name, Kind& kind, const AnnotationTypes& written, bool typed, const Luau::BuiltinTypes& builtins, Luau::TypeId storyText);
};

}
