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
    AstLocal* local = nullptr;
    AstExpr* keyed = nullptr;

    explicit NodeAt(Position at)
        : at(at) {}

    bool visit(AstNode* entered) override {
        if (!entered->location.contains(at)) return false;
        node = entered;
        local = nullptr;
        return true;
    }
    bool visit(AstType* type) override { return visit(static_cast<AstNode*>(type)); }
    bool visit(AstTypePack*) override { return true; }
    bool visit(AstStatLocal* stat) override { return visitDeclaring(stat, stat->vars); }
    bool visit(AstStatForIn* stat) override { return visitDeclaring(stat, stat->vars); }
    bool visit(AstStatFor* stat) override { return visitDeclaring(stat, {&stat->var, 1}); }
    bool visit(AstExprFunction* function) override {
        const bool entered = visitDeclaring(function, function->args);
        if (function->self) declare(function->self);
        return entered;
    }
    bool visit(AstStatLocalFunction* stat) override {
        return visitDeclaring(stat, {&stat->name, 1}) && !local;
    }
    bool visit(AstStatFunction* stat) override {
        if (!visit(static_cast<AstNode*>(stat))) return false;
        if (stat->name->location.contains(at)) stat->name->visit(this);
        else stat->func->visit(this);
        return false;
    }
    bool visit(AstExprTable* table) override {
        if (!visit(static_cast<AstNode*>(table))) return false;
        for (const auto& item : table->items)
            if (item.kind == AstExprTable::Item::Kind::Record && item.key->location.contains(at)) {
                keyed = item.value;
                return false;
            }
        return true;
    }

private:
    void declare(AstLocal* declared) {
        if (declared->location.contains(at)) local = declared;
    }
    bool visitDeclaring(AstNode* entered, const AstArray<AstLocal*>& locals) {
        if (!visit(entered)) return false;
        for (AstLocal* declared : locals) declare(declared);
        return true;
    }
};

const AstExprIndexName* unfinishedAt(const StoryBlock& story, Position position) {
    for (const AstExprIndexName* member : story.unfinished)
        if (member->expr->location.end < position && member->location.containsClosed(position)) return member;
    return nullptr;
}

AstStat* statementAt(const StoryBlock& story, Position position, bool takesEnd) {
    for (AstStat* stat : story.withReads)
        if (std::find(story.own.begin(), story.own.end(), stat) == story.own.end() && (takesEnd ? stat->location.containsClosed(position) : stat->location.contains(position))) return stat;
    return nullptr;
}

void findNode(const Unit& unit, NodeAt& found) {
    for (const StoryBlock& story : unit.reading.storyBlocks)
        if (AstStat* stat = statementAt(story, found.at, false)) {
            stat->visit(&found);
            return;
        }
    unit.source->root->visit(&found);
}

std::optional<TypeId> writtenType(const Module& module, const Scope* kinds, TypeArena& arena, AstType* type) {
    auto reference = type->as<AstTypeReference>();
    auto resolved = reference ? module.astResolvedTypes.find(type) : nullptr;
    if (!resolved) return std::nullopt;
    auto table = get<TableType>(follow(*resolved));
    if (!table || (kinds && kinds->privateTypeBindings.count(reference->name.value))) return *resolved;
    TableType shown = *table;
    shown.name.reset();
    shown.syntheticName.reset();
    return arena.addType(std::move(shown));
}

std::optional<TypeId> bindingType(const Module& module, const Symbol& name) {
    for (const auto& [range, scope] : module.scopes)
        if (auto binding = scope->bindings.find(name); binding != scope->bindings.end()) return binding->second.typeId;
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

std::optional<TypeId> typeOf(const NodeAt& found, const Module& module, const Scope* kinds, TypeArena& arena) {
    if (found.keyed) return expressionType(module, found.keyed);
    if (found.local) return bindingType(module, found.local);
    if (!found.node) return std::nullopt;
    if (auto type = found.node->asType()) return writtenType(module, kinds, arena, type);
    AstExpr* expression = found.node->asExpr();
    if (!expression || expression->is<AstExprFunction>() || expression->is<AstExprTable>()) return std::nullopt;
    return expressionType(module, expression);
}

}

std::optional<TypeId> typeAt(const Unit& unit, TypeArena& arena, Position position) {
    NodeAt found(position);
    findNode(unit, found);
    return typeOf(found, *unit.module, unit.kinds.get(), arena);
}

std::optional<TypeId> typeAt(const Module& module, const SourceModule& source, TypeArena& arena, Position position) {
    NodeAt found(position);
    source.root->visit(&found);
    return typeOf(found, module, nullptr, arena);
}

std::optional<StoryAncestry> storyAncestryAt(const Unit& unit, Position position) {
    for (const StoryBlock& story : unit.reading.storyBlocks) {
        auto scope = unit.module->astScopes.find(story.block);
        StoryAncestry ancestry{{unit.source->root, story.block}, scope ? *scope : nullptr};
        if (auto member = unfinishedAt(story, position)) {
            ancestry.nodes.push_back(const_cast<AstExprIndexName*>(member));
            return ancestry;
        }
        if (AstStat* stat = statementAt(story, position, true)) {
            AstStatBlock alone(stat->location, {&stat, 1});
            auto inside = findAncestryAtPositionForAutocomplete(&alone, position);
            ancestry.nodes.insert(ancestry.nodes.end(), inside.begin() + std::min<size_t>(2, inside.size()), inside.end());
            return ancestry;
        }
    }
    return std::nullopt;
}

}
