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
    AstExpr* keyed = nullptr;

    explicit NodeAt(Position at)
        : at(at) {}

    bool visit(AstNode* entered) override {
        if (!entered->location.contains(at)) return false;
        node = entered;
        return true;
    }
    bool visit(AstType* type) override { return visit(static_cast<AstNode*>(type)); }
    bool visit(AstTypePack*) override { return true; }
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
};

struct DeclaredAt : AstVisitor {
    using AstVisitor::visit;
    const Position at;
    AstLocal* local = nullptr;

    explicit DeclaredAt(Position at)
        : at(at) {}

    bool visit(AstStatLocal* stat) override { return find(stat->vars); }
    bool visit(AstStatForIn* stat) override { return find(stat->vars); }
    bool visit(AstStatFor* stat) override { return find({&stat->var, 1}); }
    bool visit(AstExprFunction* function) override { return find(function->args); }
    bool visit(AstStatLocalFunction* stat) override { return find({&stat->name, 1}); }

private:
    bool find(const AstArray<AstLocal*>& locals) {
        for (AstLocal* declared : locals)
            if (!local && declared->location.contains(at)) local = declared;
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

AstNode* readAt(const Unit& unit, Position position) {
    for (const StoryBlock& story : unit.reading.storyBlocks)
        if (AstStat* stat = statementAt(story, position, false)) return stat;
    return unit.source->root;
}

bool isDeclared(const Module& module, const AstTypeReference& reference) {
    const Name name = reference.name.value;
    return std::any_of(module.scopes.begin(), module.scopes.end(), [&](const auto& placed) {
        const Scope& scope = *placed.second;
        return (reference.prefix ? scope.lookupImportedType(reference.prefix->value, name) : scope.lookupType(name)).has_value();
    });
}

std::optional<TypeId> writtenType(const Module& module, const Scope* kinds, TypeArena& arena, AstType* type) {
    auto reference = type->as<AstTypeReference>();
    auto resolved = reference ? module.astResolvedTypes.find(type) : nullptr;
    if (!resolved || !isDeclared(module, *reference)) return std::nullopt;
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

const NewValue* newValueNamedAt(const Unit& unit, Position position) {
    for (const NewValue& value : unit.reading.newValues)
        if (value.definition->location.contains(position)) return &value;
    return nullptr;
}

std::optional<TypeAt> found(std::optional<TypeId> type, bool written = false) {
    return type ? std::optional<TypeAt>({*type, written}) : std::nullopt;
}

std::optional<TypeAt> typeIn(AstNode* root, const Module& module, const Scope* kinds, TypeArena& arena, Position position) {
    DeclaredAt declared(position);
    root->visit(&declared);
    if (declared.local) return found(bindingType(module, declared.local));
    NodeAt at(position);
    root->visit(&at);
    if (at.keyed) return found(expressionType(module, at.keyed));
    if (!at.node) return std::nullopt;
    if (auto type = at.node->asType()) return found(writtenType(module, kinds, arena, type), true);
    AstExpr* expression = at.node->asExpr();
    if (!expression || expression->is<AstExprFunction>() || expression->is<AstExprTable>()) return std::nullopt;
    return found(expressionType(module, expression));
}

}

std::optional<TypeAt> typeAt(const Unit& unit, TypeArena& arena, Position position) {
    if (auto value = newValueNamedAt(unit, position)) return found(expressionType(*unit.module, value->typed));
    return typeIn(readAt(unit, position), *unit.module, unit.kinds.get(), arena, position);
}

std::optional<TypeAt> typeAt(const Module& module, const SourceModule& source, TypeArena& arena, Position position) {
    return typeIn(source.root, module, nullptr, arena, position);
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
