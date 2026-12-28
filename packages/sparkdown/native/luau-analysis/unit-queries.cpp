#include "unit-queries.h"
#include "Luau/AstQuery.h"
#include "Luau/Scope.h"
#include "Luau/TypePack.h"
#include <algorithm>

namespace SparkdownAnalysis {

using namespace Luau;

namespace {

struct NodeAt : AstVisitor {
    using AstVisitor::visit;
    const Position at;
    AstNode* node = nullptr;
    AstExpr* named = nullptr;

    explicit NodeAt(Position at)
        : at(at) {}

    bool visit(AstNode* entered) override {
        if (entered->location.contains(at) && (!node || node->location.encloses(entered->location))) node = entered;
        return true;
    }
    bool visit(AstType* type) override { return visit(static_cast<AstNode*>(type)); }
    bool visit(AstTypePack*) override { return true; }
    bool visit(AstStatFunction* stat) override {
        auto path = stat->name->as<AstExprIndexName>();
        if ((path ? path->indexLocation : stat->name->location).contains(at)) named = stat->func;
        return visit(static_cast<AstNode*>(stat));
    }
    bool visit(AstExprTable* table) override {
        for (const auto& item : table->items)
            if (item.kind == AstExprTable::Item::Kind::Record && item.key->location.contains(at)) named = item.value;
        return visit(static_cast<AstNode*>(table));
    }
};

struct DeclaredAt : AstVisitor {
    using AstVisitor::visit;
    const Position at;
    AstLocal* local = nullptr;
    AstLocal* annotated = nullptr;

    explicit DeclaredAt(Position at)
        : at(at) {}

    bool visit(AstStatLocal* stat) override { return find(stat->vars); }
    bool visit(AstStatForIn* stat) override { return find(stat->vars); }
    bool visit(AstStatFor* stat) override { return find({&stat->var, 1}); }
    bool visit(AstExprFunction* function) override { return find(function->args); }
    bool visit(AstStatLocalFunction* stat) override { return find({&stat->name, 1}); }
    bool visit(AstType*) override { return true; }
    bool visit(AstTypePack*) override { return true; }

private:
    bool find(const AstArray<AstLocal*>& locals) {
        for (AstLocal* declared : locals) {
            if (declared->location.contains(at)) local = declared;
            else if (declared->annotation && declared->annotation->location.contains(at)) annotated = declared;
        }
        return !local;
    }
};

const UnfinishedMember* unfinishedAt(const StoryBlock& story, Position position) {
    for (const UnfinishedMember& unfinished : story.unfinished)
        if (unfinished.member->expr->location.end < position && unfinished.member->location.containsClosed(position)) return &unfinished;
    return nullptr;
}

AstStat* statementAt(const StoryBlock& story, Position position, bool takesEnd) {
    for (AstStat* stat : story.withReads)
        if (std::find(story.own.begin(), story.own.end(), stat) == story.own.end() && (takesEnd ? stat->location.containsClosed(position) : stat->location.contains(position))) return stat;
    return nullptr;
}

struct ReadPart {
    AstNode* root;
    const Scope* scope;
};

ReadPart readAt(const Unit& unit, Position position) {
    for (const StoryBlock& story : unit.reading.storyBlocks)
        if (AstStat* stat = statementAt(story, position, false)) {
            auto scope = unit.module->astScopes.find(story.block);
            return {stat, scope ? *scope : unit.module->getModuleScope().get()};
        }
    return {unit.source->root, unit.module->getModuleScope().get()};
}

const Scope* bindingScope(const Module& module, const Symbol& name) {
    for (const auto& [range, scope] : module.scopes)
        if (scope->bindings.count(name)) return scope.get();
    return nullptr;
}

const Scope* scopeAround(const Module& module, Position position, const Scope* outer, const Location* within = nullptr) {
    const Location* smallest = nullptr;
    const Scope* found = outer;
    for (const auto& [range, scope] : module.scopes)
        if (scope != module.getModuleScope() && range.contains(position) && (!within || within->encloses(range)) && (!smallest || smallest->encloses(range))) {
            smallest = &range;
            found = scope.get();
        }
    return found;
}

bool isDeclared(const Scope& scope, const AstTypeReference& reference) {
    const Name name = reference.name.value;
    return (reference.prefix ? scope.lookupImportedType(reference.prefix->value, name) : scope.lookupType(name)).has_value();
}

std::optional<TypeId> writtenType(const Module& module, const Scope& scope, const Scope* kinds, TypeArena& arena, AstType* type) {
    auto reference = type->as<AstTypeReference>();
    auto resolved = reference ? module.astResolvedTypes.find(type) : nullptr;
    if (!resolved || !isDeclared(scope, *reference)) return std::nullopt;
    auto table = get<TableType>(follow(*resolved));
    auto kind = kinds ? kinds->lookupType(reference->name.value) : std::nullopt;
    if (!table || (kind && follow(kind->type) == follow(*resolved))) return *resolved;
    TableType shown = *table;
    shown.name.reset();
    shown.syntheticName.reset();
    return arena.addType(std::move(shown));
}

std::optional<TypeId> bindingType(const Module& module, const Symbol& name) {
    if (const Scope* scope = bindingScope(module, name)) return scope->bindings.at(name).typeId;
    if (auto binding = module.getModuleScope()->lookup(name)) return *binding;
    return std::nullopt;
}

std::optional<TypeId> expressionType(const Module& module, const AstExpr* expression) {
    if (auto type = module.astTypes.find(expression)) return *type;
    if (auto pack = module.astTypePacks.find(expression))
        if (auto type = first(*pack)) return type;
    if (auto global = expression->as<AstExprGlobal>()) return bindingType(module, global->name);
    if (auto local = expression->as<AstExprLocal>()) return bindingType(module, local->local);
    return std::nullopt;
}

const NewValue* newValueNamedAt(const Unit& unit, Position position) {
    for (const NewValue& value : unit.reading.newValues)
        if (value.definition->location.contains(position)) return &value;
    return nullptr;
}

std::optional<TypeId> madeType(const Unit& unit, const NewValue& value, Position position) {
    auto path = value.definition->as<AstExprIndexName>();
    if (path && path->expr->location.contains(position) && value.kind && unit.kinds)
        if (auto kind = unit.kinds->lookupType(value.kind)) return kind->type;
    return expressionType(*unit.module, value.typed);
}

std::optional<TypeAt> found(std::optional<TypeId> type, bool written = false) {
    return type ? std::optional<TypeAt>({*type, written}) : std::nullopt;
}

std::optional<TypeAt> typeIn(const ReadPart& part, const Module& module, const Scope* kinds, TypeArena& arena, Position position) {
    DeclaredAt declared(position);
    part.root->visit(&declared);
    if (declared.local) return found(bindingType(module, declared.local));
    NodeAt at(position);
    const Scope* binding = declared.annotated ? bindingScope(module, declared.annotated) : nullptr;
    const Scope* scope = binding ? scopeAround(module, position, binding, &declared.annotated->annotation->location) : scopeAround(module, position, part.scope);
    if (declared.annotated) declared.annotated->annotation->visit(&at);
    else part.root->visit(&at);
    if (at.named) return found(expressionType(module, at.named));
    if (!at.node) return std::nullopt;
    if (auto type = at.node->asType()) return found(writtenType(module, *scope, kinds, arena, type), true);
    AstExpr* expression = at.node->asExpr();
    if (!expression || expression->is<AstExprFunction>() || expression->is<AstExprTable>()) return std::nullopt;
    return found(expressionType(module, expression));
}

}

std::optional<TypeAt> typeAt(const Unit& unit, TypeArena& arena, Position position) {
    if (auto value = newValueNamedAt(unit, position)) return found(madeType(unit, *value, position));
    return typeIn(readAt(unit, position), *unit.module, unit.kinds.get(), arena, position);
}

std::optional<TypeAt> typeAt(const Module& module, const SourceModule& source, TypeArena& arena, Position position) {
    return typeIn({source.root, module.getModuleScope().get()}, module, nullptr, arena, position);
}

std::optional<StoryAncestry> storyAncestryAt(const Unit& unit, Position position) {
    for (const StoryBlock& story : unit.reading.storyBlocks) {
        auto scope = unit.module->astScopes.find(story.block);
        StoryAncestry ancestry{{unit.source->root, story.block}, scope ? *scope : nullptr};
        auto unfinished = unfinishedAt(story, position);
        const Position read = unfinished ? unfinished->hole->location.begin : position;
        AstStat* stat = statementAt(story, read, true);
        if (!stat) continue;
        AstStatBlock alone(stat->location, {&stat, 1});
        auto inside = findAncestryAtPositionForAutocomplete(&alone, read);
        auto end = unfinished ? std::find(inside.begin(), inside.end(), unfinished->hole) : inside.end();
        ancestry.nodes.insert(ancestry.nodes.end(), inside.begin() + std::min<size_t>(2, inside.size()), end);
        if (unfinished) ancestry.nodes.push_back(unfinished->member);
        return ancestry;
    }
    return std::nullopt;
}

}
