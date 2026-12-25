#include "definition-types.h"
#include "unit-ast.h"
#include "Luau/Ast.h"
#include "Luau/Error.h"
#include "Luau/TypePack.h"
#include <iterator>
#include <sstream>
#include <stdexcept>
#include <tuple>

namespace SparkdownAnalysis {

using namespace Luau;

namespace {

constexpr const char* kItem = "0";
constexpr const char* kDefaults = "$default";

struct ShapeReader {
    std::istringstream lines;
    TypeArena& arena;
    const BuiltinTypes& builtins;
    std::map<TypeId, DefinitionLevel>& levels;
    DefinitionLevel at;

    TypeId inner(const std::string& segment) {
        at.path.push_back(segment);
        TypeId type = level();
        at.path.pop_back();
        return type;
    }

    TypeId level() {
        TypeId any = builtins.anyType;
        TableType table;
        table.state = TableState::Sealed;
        std::optional<TypeId> item, made;
        bool keyed = false, open = false, ended = false;
        for (std::string line; !ended && std::getline(lines, line);) {
            if (line.empty()) throw std::runtime_error("Empty definition shape line");
            std::string key = line.substr(1);
            switch (line[0]) {
            case 'P': table.props[key] = Property::rw(any, any); break;
            case 'N': table.props[key] = Property::rw(inner(key), any); break;
            case 'K': keyed = true; [[fallthrough]];
            case 'I': item = inner(kItem); break;
            case 'D': made = inner(kDefaults); break;
            case 'O': open = true; break;
            case 'E': ended = true; break;
            default: throw std::runtime_error("Unknown definition shape line");
            }
        }
        if (!ended) throw std::runtime_error("Unfinished definition shape");
        if (item && open) table.indexer = TableIndexer{any, any};
        else if (item) table.indexer = TableIndexer{keyed ? any : builtins.numberType, *item};
        else if (open) table.indexer = TableIndexer{builtins.stringType, any};
        TypeId type = arena.addType(std::move(table));
        if (at.path.size() == 1) made = type;
        if (made) {
            TypeId make = arena.addType(FunctionType{builtins.anyTypePack, arena.addTypePack({*made})});
            getMutable<TableType>(type)->props[kMakeName] = Property::readonly(make);
        }
        persist(type);
        if (!at.path.empty()) levels.emplace(type, at);
        return type;
    }
};

struct IndexedKeys : AstVisitor {
    using Place = std::tuple<unsigned, unsigned, unsigned, unsigned>;
    struct Site {
        Location key;
        bool written = false;
    };
    std::map<Place, Site> sites;

    static Place placeOf(const Location& at) { return {at.begin.line, at.begin.column, at.end.line, at.end.column}; }
    void write(AstExpr* target) {
        if (target->is<AstExprIndexName>() || target->is<AstExprIndexExpr>()) sites[placeOf(target->location)].written = true;
    }
    bool visit(AstExprIndexName* node) override {
        if (node->index == kMakeName) return true;
        sites[placeOf(node->location)].key = node->indexLocation;
        return true;
    }
    bool visit(AstExprIndexExpr* node) override {
        sites[placeOf(node->location)].key = node->index->location;
        return true;
    }
    bool visit(AstStatAssign* node) override {
        for (AstExpr* target : node->vars) write(target);
        return true;
    }
    bool visit(AstStatCompoundAssign* node) override {
        write(node->var);
        return true;
    }
    bool visit(AstStatFunction* node) override {
        write(node->name);
        return true;
    }
};

struct MissedKey {
    TypeId table;
    std::string key;
};

std::optional<MissedKey> missedKey(const TypeError& error) {
    if (auto unknown = get<UnknownProperty>(error)) return MissedKey{unknown->table, unknown->key};
    if (auto unknown = get<UnknownPropButFoundLikeProp>(error)) return MissedKey{unknown->table, unknown->key};
    if (auto unknown = get<CannotExtendTable>(error); unknown && unknown->context == CannotExtendTable::Property)
        return MissedKey{unknown->tableType, unknown->prop};
    return std::nullopt;
}

}

bool DefinitionTypes::setShape(const std::string& type, const std::string& shape) {
    auto found = kinds.find(type);
    if (found == kinds.end() ? shape.empty() : found->second.shape == shape) return false;
    if (found != kinds.end()) forgetTable(found->second);
    if (shape.empty()) kinds.erase(found);
    else kinds[type].shape = shape;
    return true;
}

void DefinitionTypes::forgetTable(Kind& kind) {
    if (!kind.arena) return;
    for (auto level = levels.begin(); level != levels.end();)
        level = level->first->owningArena == kind.arena.get() ? levels.erase(level) : std::next(level);
    kind.table = nullptr;
    kind.arena = nullptr;
}

void DefinitionTypes::forgetTypes() {
    levels.clear();
    for (auto& [type, kind] : kinds) {
        kind.table = nullptr;
        kind.arena = nullptr;
    }
}

ScopePtr DefinitionTypes::scopeFor(const std::set<std::string>& mentions, const ScopePtr& visible, const ScopePtr& program, AstNameTable& names, const BuiltinTypes& builtins) {
    ScopePtr scope;
    for (const std::string& name : mentions) {
        auto found = kinds.find(name);
        if (found == kinds.end()) continue;
        Symbol symbol(names.getOrAdd(name.c_str()));
        if (!program->bindings.count(symbol) || (visible != program && visible->bindings.count(symbol))) continue;
        Kind& kind = found->second;
        if (!kind.arena) {
            kind.arena = std::make_unique<TypeArena>();
            ShapeReader reader{std::istringstream(kind.shape), *kind.arena, builtins, levels, {name, {}}};
            kind.table = reader.level();
        }
        if (!scope) {
            scope = std::make_shared<Scope>(visible);
            scope->builtinTypeNames = visible->builtinTypeNames;
        }
        scope->bindings[symbol] = Binding{kind.table, Location()};
    }
    return scope;
}

const DefinitionLevel* DefinitionTypes::levelOf(TypeId type) const {
    type = follow(type);
    if (auto parts = get<IntersectionType>(type)) {
        for (TypeId part : parts->parts)
            if (auto level = levelOf(part)) return level;
        return nullptr;
    }
    auto found = levels.find(type);
    return found == levels.end() ? nullptr : &found->second;
}

std::vector<UndeclaredProperty> DefinitionTypes::undeclaredIn(const Module& module, const SourceModule& source) const {
    std::map<IndexedKeys::Place, UndeclaredProperty> found;
    std::optional<IndexedKeys> indexed;
    for (const TypeError& error : module.errors) {
        auto missed = missedKey(error);
        const DefinitionLevel* level = missed ? levelOf(missed->table) : nullptr;
        if (!level) continue;
        if (!indexed) source.root->visit(&indexed.emplace());
        auto site = indexed->sites.find(IndexedKeys::placeOf(error.location));
        if (site == indexed->sites.end()) continue;
        const Location& at = site->second.key;
        found.emplace(IndexedKeys::placeOf(at), UndeclaredProperty{at, *level, missed->key, site->second.written});
    }
    std::vector<UndeclaredProperty> undeclared;
    for (auto& [place, property] : found) undeclared.push_back(std::move(property));
    return undeclared;
}

}
