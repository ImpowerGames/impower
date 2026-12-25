#include "completions.h"
#include "AutocompleteCore.h"
#include "Luau/AstQuery.h"
#include "Luau/Scope.h"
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

class HiddenNames {
public:
    HiddenNames(const Unit& unit, const Scope* globals) {
        const ScopePtr own = unit.module->getModuleScope();
        for (program = own; program->parent && program->parent.get() != globals;) program = program->parent;
        std::swap(program->bindings, values);
        std::swap(program->privateTypeBindings, types);
        if (auto storyText = types.find("StoryText"); storyText != types.end()) program->privateTypeBindings.insert(*storyText);
        if (auto flow = flowOf(*unit.source)) {
            hide(own.get(), flow->name);
            if (auto body = unit.module->astScopes.find(flow->func->body)) hide(*body, flow->name);
        }
    }
    ~HiddenNames() {
        std::swap(program->bindings, values);
        std::swap(program->privateTypeBindings, types);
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
    std::unordered_map<Symbol, Binding> values;
    std::unordered_map<Name, TypeFun> types;
    std::vector<Hidden> flow;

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

ScopePtr scopeAt(const Module& module, const std::vector<AstNode*>& ancestry, const Cursor& cursor) {
    AstNode* block = nullptr;
    AstNode* parent = nullptr;
    for (size_t at = ancestry.size(); at-- > 0 && !block;) {
        parent = at ? ancestry[at - 1] : nullptr;
        if (ancestry[at]->is<AstStatBlock>() && !isClosedDo(ancestry[at], parent)) block = ancestry[at];
    }
    if (!cursor.tokenAfter && block && block->location.end <= cursor.position)
        if (auto open = module.astScopes.find(parent && parent->is<AstStatRepeat>() ? parent : block))
            for (const auto& [location, scope] : module.scopes)
                if (scope.get() == *open) return scope;
    return findScopeAtPosition(module, cursor.position);
}

class BlocksOpenTo {
public:
    BlocksOpenTo(const std::vector<AstNode*>& ancestry, const Cursor& cursor) {
        if (cursor.tokenAfter) return;
        const Position past{cursor.position.line, cursor.position.column + 1};
        for (AstNode* node : ancestry)
            if (node->is<AstStatBlock>() && node->location.end < past) {
                shorter.emplace_back(node, node->location.end);
                node->location.end = past;
            }
    }
    ~BlocksOpenTo() {
        for (const auto& [node, end] : shorter) node->location.end = end;
    }
    BlocksOpenTo(const BlocksOpenTo&) = delete;
    BlocksOpenTo& operator=(const BlocksOpenTo&) = delete;

private:
    std::vector<std::pair<AstNode*, Position>> shorter;
};

bool isReadingName(const std::string& name) {
    return std::any_of(name.begin(), name.end(), [](char c) { return static_cast<unsigned char>(c) < ' '; });
}

void dropReadingNames(AutocompleteEntryMap& entries) {
    for (auto entry = entries.begin(); entry != entries.end();)
        entry = entry->second.kind == AutocompleteEntryKind::Binding && isReadingName(entry->first) ? entries.erase(entry) : std::next(entry);
}

}

AutocompleteResult completionsAt(const Unit& unit, Frontend& frontend, TypeArena& arena, const Cursor& cursor) {
    Scope* globals = frontend.globals.globalScope.get();
    HiddenNames hidden(unit, globals);
    auto ancestry = ancestryAt(*unit.source, cursor);
    auto scope = scopeAt(*unit.module, ancestry, cursor);
    BlocksOpenTo open(ancestry, cursor);
    auto result = autocomplete_(unit.module, frontend.builtinTypes, &arena, ancestry, globals, scope, cursor.position, nullptr, noStrings);
    dropReadingNames(result.entryMap);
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
