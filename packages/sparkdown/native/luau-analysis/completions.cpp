#include "completions.h"
#include "AutocompleteCore.h"
#include "unit-ast.h"
#include "unit-queries.h"
#include "Luau/AstQuery.h"
#include "Luau/Scope.h"
#include "Luau/StringUtils.h"
#include <algorithm>
#include <iterator>
#include <utility>

namespace SparkdownAnalysis {

using namespace Luau;

namespace {

std::optional<AutocompleteEntryMap> noStrings(std::string, std::optional<const ExternType*>, std::optional<std::string>) {
    return std::nullopt;
}

const AstStatLocalFunction* flowOf(const SourceModule& source) {
    for (AstStat* statement : source.root->body)
        if (auto function = statement->as<AstStatLocalFunction>(); function && function->name->location.begin == function->name->location.end) return function;
    return nullptr;
}

class CurrentScopes {
public:
    CurrentScopes(const Unit& unit, const CurrentNames& names) {
        if (!names.exports || !names.program || !unit.environment || names.exports == unit.environment) return;
        own = unit.module->getModuleScope();
        nearest = unit.kinds ? unit.kinds : own;
        values = names.exports->valuesIn(names.program);
        types = own->privateTypeBindings;
        for (const auto& [name, alias] : unit.environment->types)
            if (!isDeclared(name)) types.erase(name);
        for (const auto& [name, alias] : names.exports->types)
            if (!isDeclared(name)) types.insert_or_assign(name, alias);
        swap();
    }
    ~CurrentScopes() {
        if (own) swap();
    }
    CurrentScopes(const CurrentScopes&) = delete;
    CurrentScopes& operator=(const CurrentScopes&) = delete;

private:
    ScopePtr own;
    ScopePtr nearest;
    ScopePtr values;
    std::unordered_map<Name, TypeFun> types;

    bool isDeclared(const Name& name) const { return own->typeAliasLocations.count(name) != 0; }
    void swap() {
        std::swap(nearest->parent, values);
        std::swap(own->privateTypeBindings, types);
    }
};

class HiddenNames {
public:
    HiddenNames(const Unit& unit, const Scope* globals)
        : kinds(unit.kinds) {
        const ScopePtr own = unit.module->getModuleScope();
        for (program = own; program->parent && program->parent.get() != globals;) program = program->parent;
        std::swap(program->bindings, values);
        std::swap(program->privateTypeBindings, types);
        swapKinds();
        if (auto storyText = types.find("StoryText"); storyText != types.end()) program->privateTypeBindings.insert(*storyText);
        if (auto flow = flowOf(*unit.source)) {
            hide(own.get(), flow->name);
            if (auto body = unit.module->astScopes.find(flow->func->body)) hide(*body, flow->name);
        }
    }
    ~HiddenNames() {
        std::swap(program->bindings, values);
        std::swap(program->privateTypeBindings, types);
        swapKinds();
        for (const auto& [scope, local, binding] : flow) scope->bindings.emplace(local, binding);
    }
    HiddenNames(const HiddenNames&) = delete;
    HiddenNames& operator=(const HiddenNames&) = delete;

private:
    struct Hidden {
        Scope* scope;
        AstLocal* local;
        Binding binding;
    };
    ScopePtr program;
    ScopePtr kinds;
    std::unordered_map<Symbol, Binding> values;
    std::unordered_map<Name, TypeFun> types;
    std::unordered_map<Symbol, Binding> kindValues;
    std::unordered_map<Name, TypeFun> kindTypes;
    std::vector<Hidden> flow;

    void swapKinds() {
        if (!kinds) return;
        std::swap(kinds->bindings, kindValues);
        std::swap(kinds->privateTypeBindings, kindTypes);
    }
    void hide(Scope* scope, AstLocal* local) {
        auto binding = scope->bindings.find(local);
        if (binding == scope->bindings.end()) return;
        flow.push_back({scope, local, binding->second});
        scope->bindings.erase(binding);
    }
};

bool isMissing(const AstExpr* expression) {
    auto error = expression->as<AstExprError>();
    return error && error->expressions.size == 0;
}

struct MissingBetween : AstVisitor {
    const Location gap;
    std::optional<Position> found;
    explicit MissingBetween(Location gap)
        : gap(gap) {}
    bool note(bool missing, Position begin) {
        if (missing && !found && gap.containsClosed(begin)) found = begin;
        return true;
    }
    bool visit(AstType*) override { return true; }
    bool visit(AstTypePack*) override { return true; }
    bool visit(AstTypeError* node) override {
        return note(node->isMissing, node->location.begin);
    }
    bool visit(AstExprError* node) override {
        return note(isMissing(node), node->location.begin);
    }
    bool visit(AstExprIndexName* node) override {
        return note(node->index == kParseNameError, node->indexLocation.begin);
    }
    bool visit(AstStatRepeat* node) override {
        if (!node->body->hasEnd) node->body->visit(this);
        return node->body->hasEnd;
    }
};

bool isClosedDo(AstNode* node, AstNode* parent) {
    auto block = node->as<AstStatBlock>();
    return block && block->hasEnd && parent && parent->is<AstStatBlock>();
}

struct OpenBlocks : AstVisitor {
    const Position end;
    std::vector<AstNode*> path;
    size_t open = 0;
    explicit OpenBlocks(Position end)
        : end(end) {}
    bool visit(AstNode* node) override {
        if (!path.empty() && (node->location.end < end || isClosedDo(node, path.back()))) return false;
        path.push_back(node);
        if (node->is<AstStatBlock>()) open = path.size();
        return true;
    }
};

std::vector<AstNode*> ancestryAt(const SourceModule& source, const Cursor& cursor) {
    Position position = cursor.position;
    if (position > cursor.tokenBefore) {
        MissingBetween missing({cursor.tokenBefore, position});
        source.root->visit(&missing);
        if (missing.found) position = *missing.found;
        else if (!cursor.tokenAfter) {
            OpenBlocks blocks(cursor.tokenBefore);
            source.root->visit(&blocks);
            blocks.path.resize(blocks.open);
            if (blocks.path.back()->location.end <= position) return blocks.path;
        }
    }
    auto ancestry = findAncestryAtPositionForAutocomplete(source, position);
    if (auto call = ancestry.back()->as<AstExprCall>())
        for (size_t i = 1; i < call->args.size; ++i) {
            AstExpr* argument = call->args.data[i];
            const Position begin = argument->location.begin;
            if (isMissing(argument) && begin >= cursor.tokenBefore && (!cursor.tokenAfter || begin <= *cursor.tokenAfter)) {
                ancestry.push_back(argument);
                break;
            }
        }
    return ancestry;
}

ScopePtr sharedScope(const Module& module, const Scope* wanted) {
    for (const auto& [location, scope] : module.scopes)
        if (scope.get() == wanted) return scope;
    return nullptr;
}

ScopePtr scopeAt(const Module& module, const std::vector<AstNode*>& ancestry, const Cursor& cursor) {
    AstNode* block = nullptr;
    AstNode* parent = nullptr;
    for (size_t at = ancestry.size(); at-- > 0 && !block;) {
        parent = at ? ancestry[at - 1] : nullptr;
        if (ancestry[at]->is<AstStatBlock>() && !isClosedDo(ancestry[at], parent)) block = ancestry[at];
    }
    if (!cursor.tokenAfter && block && block->location.end <= cursor.position)
        if (auto open = module.astScopes.find(parent && parent->is<AstStatRepeat>() ? parent : block))
            if (auto scope = sharedScope(module, *open)) return scope;
    return findScopeAtPosition(module, cursor.position);
}

bool isReadingName(const std::string& name) {
    return std::any_of(name.begin(), name.end(), [](char c) { return static_cast<unsigned char>(c) < ' '; });
}

bool isMadeKey(const std::string& written) {
    for (const char* made : {kMakeName, kValueName, kNewName}) {
        const std::string name = escape(made);
        if (written == name || written == '"' + name + '"') return true;
    }
    return false;
}

TypeId withoutMadeKeys(TypeId type, TypeArena& arena) {
    auto keys = get<UnionType>(follow(type));
    if (!keys) return type;
    std::vector<TypeId> kept;
    bool holdsMade = false;
    for (TypeId key : keys) {
        auto text = get<StringSingleton>(get<SingletonType>(key));
        if (text && isMadeName(text->value)) holdsMade = true;
        else kept.push_back(key);
    }
    if (!holdsMade || kept.empty()) return type;
    return kept.size() == 1 ? kept.front() : arena.addType(UnionType{std::move(kept)});
}

bool isHidden(const std::string& name, AutocompleteEntryKind kind) {
    if (kind == AutocompleteEntryKind::Property) return isMadeName(name);
    if (kind == AutocompleteEntryKind::String) return isMadeKey(name);
    return kind == AutocompleteEntryKind::Binding && isReadingName(name);
}

void dropReadingNames(AutocompleteEntryMap& entries, TypeArena& arena) {
    for (auto entry = entries.begin(); entry != entries.end();)
        entry = isHidden(entry->first, entry->second.kind) ? entries.erase(entry) : std::next(entry);
    for (auto& [name, entry] : entries)
        if (entry.kind == AutocompleteEntryKind::String && entry.type) entry.type = withoutMadeKeys(*entry.type, arena);
}

}

AutocompleteResult completionsAt(const Unit& unit, const CurrentNames& names, Frontend& frontend, TypeArena& arena, const Cursor& cursor) {
    Scope* globals = frontend.globals.globalScope.get();
    CurrentScopes current(unit, names);
    HiddenNames hidden(unit, globals);
    auto story = storyAncestryAt(unit, cursor.position);
    auto ancestry = story ? std::move(story->nodes) : ancestryAt(*unit.source, cursor);
    auto scope = story ? sharedScope(*unit.module, story->scope) : scopeAt(*unit.module, ancestry, cursor);
    auto result = autocomplete_(unit.module, frontend.builtinTypes, &arena, ancestry, globals, scope, cursor.position, nullptr, noStrings);
    dropReadingNames(result.entryMap, arena);
    return result;
}

AutocompleteResult completionsAt(const ModulePtr& module, const SourceModule& source, Frontend& frontend, TypeArena& arena, Position position) {
    bool directive = isWithinHotComment(source, position);
    if (isWithinComment(source, position) && !directive) return {};
    auto ancestry = findAncestryAtPositionForAutocomplete(source, position);
    return autocomplete_(module, frontend.builtinTypes, &arena, ancestry, frontend.globals.globalScope.get(), findScopeAtPosition(*module, position), position,
        frontend.fileResolver, noStrings, directive);
}

}
