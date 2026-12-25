#include "definition-types.h"
#include "unit-ast.h"
#include "Luau/Ast.h"
#include "Luau/Error.h"
#include "Luau/TypePack.h"
#include <algorithm>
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
        if (made) getMutable<TableType>(type)->props[kMakeName] = Property::readonly(*made);
        persist(type);
        if (!at.path.empty()) levels.emplace(type, at);
        return type;
    }
};

struct IndexedKeys : AstVisitor {
    using Place = std::tuple<unsigned, unsigned, unsigned, unsigned>;
    struct Site {
        Location key;
        AstExpr* holder = nullptr;
        bool written = false;
    };
    std::map<Place, Site> sites;

    static Place placeOf(const Location& at) { return {at.begin.line, at.begin.column, at.end.line, at.end.column}; }
    void read(AstExpr* node, const Location& key, AstExpr* holder) {
        Site& site = sites[placeOf(node->location)];
        site.key = key;
        site.holder = holder;
    }
    void write(AstExpr* target) {
        if (target->is<AstExprIndexName>() || target->is<AstExprIndexExpr>()) sites[placeOf(target->location)].written = true;
    }
    bool visit(AstExprIndexName* node) override {
        if (node->index == kMakeName) return true;
        read(node, node->indexLocation, node->expr);
        return true;
    }
    bool visit(AstExprIndexExpr* node) override {
        read(node, node->index->location, node->expr);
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

std::vector<TypeId> optionsOf(TypeId type) {
    type = follow(type);
    auto options = get<UnionType>(type);
    return options ? std::vector<TypeId>(begin(options), end(options)) : std::vector<TypeId>{type};
}

bool declaresKey(TypeId type, const std::string& key) {
    auto table = get<TableType>(type);
    return table && table->props.count(key);
}

bool mayHaveKey(TypeId type, const std::string& key) {
    if (get<PrimitiveType>(type)) return false;
    auto table = get<TableType>(type);
    return !table || table->indexer || table->props.count(key);
}

struct Returned : AstVisitor {
    std::vector<AstArray<AstExpr*>> lists;

    bool visit(AstExprFunction*) override { return false; }
    bool visit(AstStatReturn* node) override {
        lists.push_back(node->list);
        return true;
    }
};

struct OtherValues : AstVisitor {
    const DefinitionTypes& definitions;
    const Module& module;
    const AstArray<AstStat*> statements;
    struct Given {
        TypeId value;
        const AstStat* function;
    };
    std::multimap<const DefinitionLevel*, Given> found;
    std::multimap<const DefinitionLevel*, TypeId> returned;
    std::map<AstLocal*, std::vector<AstExpr*>> stored;

    OtherValues(const DefinitionTypes& definitions, const Module& module, const SourceModule& source)
        : definitions(definitions), module(module), statements(source.root->body) {
        for (const TypeError& error : module.errors) {
            if (auto mismatch = get<TypeMismatch>(error)) add(mismatch->wantedType, mismatch->givenType, error.location);
            else if (auto packs = get<TypePackMismatch>(error)) {
                auto given = begin(packs->givenTp);
                for (auto wanted = begin(packs->wantedTp); wanted != end(packs->wantedTp) && given != end(packs->givenTp); ++wanted, ++given) add(*wanted, *given, error.location);
            }
        }
    }
    static bool isFunction(AstStat* statement) { return statement->is<AstStatFunction>() || statement->is<AstStatLocalFunction>(); }
    const AstStat* functionAt(const Location& where) const {
        for (AstStat* statement : statements)
            if (isFunction(statement) && statement->location.contains(where.begin)) return statement;
        AstStat* last = statements.size ? statements.data[statements.size - 1] : nullptr;
        return last && isFunction(last) && last->location.end <= where.begin ? last : nullptr;
    }
    void add(TypeId wanted, TypeId given, const Location& where) {
        for (TypeId holder : optionsOf(wanted))
            if (const DefinitionLevel* level = definitions.levelOf(holder))
                for (TypeId value : optionsOf(given)) found.emplace(level, Given{value, functionAt(where)});
    }
    bool visit(AstExprFunction* node) override {
        Returned returns;
        node->body->visit(&returns);
        std::vector<std::set<TypeId>> kinds;
        for (const AstArray<AstExpr*>& list : returns.lists)
            for (std::size_t i = 0; i < list.size; ++i) {
                if (kinds.size() <= i) kinds.emplace_back();
                if (const TypeId* type = module.astTypes.find(list.data[i]))
                    for (TypeId option : optionsOf(*type)) kinds[i].insert(option);
            }
        for (const std::set<TypeId>& together : kinds)
            for (TypeId holder : together)
                if (const DefinitionLevel* level = definitions.levelOf(holder))
                    for (TypeId other : together) returned.emplace(level, other);
        return true;
    }
    bool visit(AstStatAssign* node) override {
        for (std::size_t i = 0; i < node->vars.size; ++i) {
            if (auto target = node->vars.data[i]->as<AstExprLocal>()) store(target->local, node->values, i);
            if (i >= node->values.size) continue;
            const TypeId* wanted = module.astTypes.find(node->vars.data[i]);
            const TypeId* given = module.astTypes.find(node->values.data[i]);
            if (wanted && given) add(*wanted, *given, node->location);
        }
        return true;
    }
    bool visit(AstStatLocal* node) override {
        for (std::size_t i = 0; i < node->vars.size; ++i) store(node->vars.data[i], node->values, i);
        return true;
    }
    void store(AstLocal* local, const AstArray<AstExpr*>& values, std::size_t at) {
        std::vector<AstExpr*>& held = stored[local];
        if (at < values.size) held.push_back(values.data[at]);
        else if (values.size > 0) held.push_back(values.data[values.size - 1]);
    }
    bool isDefinition(AstExpr* expr) const {
        const TypeId* type = module.astTypes.find(expr);
        const DefinitionLevel* level = type ? definitions.levelOf(*type) : nullptr;
        return level && level->path.size() == 1;
    }
    bool isKnown(AstExpr* expr, std::set<AstLocal*>& seen) const {
        if (auto group = expr->as<AstExprGroup>()) return isKnown(group->expr, seen);
        if (expr->is<AstExprGlobal>()) return true;
        if (auto either = expr->as<AstExprIfElse>()) return isKnown(either->trueExpr, seen) && isKnown(either->falseExpr, seen);
        if (auto both = expr->as<AstExprBinary>()) {
            if (both->op == AstExprBinary::And) return isKnown(both->right, seen);
            return both->op == AstExprBinary::Or && isKnown(both->left, seen) && isKnown(both->right, seen);
        }
        if (auto index = expr->as<AstExprIndexName>()) {
            if (auto arguments = index->expr->as<AstExprTable>(); arguments && index->index == kMakeName)
                return isKnown(arguments->items.data[arguments->items.size - 1].value, seen);
            return (index->index == kMakeName || isDefinition(index)) && isKnown(index->expr, seen);
        }
        auto name = expr->as<AstExprLocal>();
        auto held = name ? stored.find(name->local) : stored.end();
        if (held == stored.end()) return false;
        if (!seen.insert(name->local).second) return true;
        return std::all_of(held->second.begin(), held->second.end(), [&](AstExpr* value) { return isKnown(value, seen); });
    }
    bool mayBeIn(AstExpr* holder) const {
        std::set<AstLocal*> seen;
        return !isKnown(holder, seen);
    }
    bool haveKey(const DefinitionLevel* level, const std::string& key, const Location& where) const {
        auto [value, last] = found.equal_range(level);
        const AstStat* function = functionAt(where);
        if (std::any_of(value, last, [&](const auto& entry) { return entry.second.function == function && mayHaveKey(entry.second.value, key); })) return true;
        auto [result, end] = returned.equal_range(level);
        return std::any_of(result, end, [&](const auto& entry) { return declaresKey(entry.second, key); });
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
    std::optional<OtherValues> others;
    for (const TypeError& error : module.errors) {
        auto missed = missedKey(error);
        const DefinitionLevel* level = missed ? levelOf(missed->table) : nullptr;
        if (!level) continue;
        if (!indexed) {
            source.root->visit(&indexed.emplace());
            source.root->visit(&others.emplace(*this, module, source));
        }
        auto site = indexed->sites.find(IndexedKeys::placeOf(error.location));
        if (site == indexed->sites.end()) continue;
        if (others->haveKey(level, missed->key, error.location) && others->mayBeIn(site->second.holder)) continue;
        const Location& at = site->second.key;
        found.emplace(IndexedKeys::placeOf(at), UndeclaredProperty{at, *level, missed->key, site->second.written});
    }
    std::vector<UndeclaredProperty> undeclared;
    for (auto& [place, property] : found) undeclared.push_back(std::move(property));
    return undeclared;
}

}
