#include "global-reads.h"
#include "Luau/Clone.h"
#include "Luau/DataFlowGraph.h"
#include "Luau/VisitType.h"
#include <algorithm>
#include <set>
#include <utility>

namespace SparkdownAnalysis {

using namespace Luau;

namespace {

struct ReadsOf : AstVisitor {
    AstName name;
    std::vector<AstExprGlobal*>& found;
    ReadsOf(AstName name, std::vector<AstExprGlobal*>& found)
        : name(name), found(found) {}
    bool visit(AstExprFunction*) override { return false; }
    bool visit(AstExprGlobal* node) override {
        if (node->name == name) found.push_back(node);
        return false;
    }
};

struct ReadOrder : AstVisitor {
    std::map<AstName, bool> assigned;
    std::set<AstName> stored;
    std::vector<std::pair<AstExprGlobal*, bool>> reads;
    std::vector<AstExprGlobal*> own;
    bool visit(AstType*) override { return true; }
    bool visit(AstTypePack*) override { return true; }
    bool visit(AstExprGlobal* node) override {
        auto entry = assigned.find(node->name);
        reads.emplace_back(node, entry == assigned.end() || !entry->second);
        return false;
    }
    bool visit(AstStatFunction* node) override {
        if (auto global = node->name->as<AstExprGlobal>()) assigned.try_emplace(global->name, true);
        else node->name->visit(this);
        node->func->visit(this);
        return false;
    }
    bool visit(AstStatAssign* node) override {
        std::vector<AstName> opened;
        for (AstExpr* target : node->vars) {
            auto global = target->as<AstExprGlobal>();
            if (global) stored.insert(global->name);
            if (!global || !assigned.try_emplace(global->name, false).second) continue;
            opened.push_back(global->name);
            ReadsOf reads(global->name, own);
            for (AstExpr* value : node->values) value->visit(&reads);
        }
        for (AstExpr* target : node->vars)
            if (!target->is<AstExprGlobal>()) target->visit(this);
        for (AstExpr* value : node->values) value->visit(this);
        for (AstName name : opened) assigned[name] = true;
        return false;
    }
};

struct Unsettled : TypeOnceVisitor {
    bool found = false;
    Unsettled()
        : TypeOnceVisitor("Unsettled", true) {}
    bool stop() {
        found = true;
        return false;
    }
    bool visit(TypeId) override { return !found; }
    bool visit(TypePackId) override { return !found; }
    bool visit(TypeId, const FreeType&) override { return stop(); }
    bool visit(TypeId, const ErrorType&) override { return stop(); }
    bool visit(TypeId, const BlockedType&) override { return stop(); }
    bool visit(TypeId, const PendingExpansionType&) override { return stop(); }
    bool visit(TypeId, const TypeFunctionInstanceType&) override { return stop(); }
    bool visit(TypePackId, const FreeTypePack&) override { return stop(); }
    bool visit(TypePackId, const ErrorTypePack&) override { return stop(); }
    bool visit(TypePackId, const BlockedTypePack&) override { return stop(); }
    bool visit(TypePackId, const TypeFunctionInstanceTypePack&) override { return stop(); }
};

constexpr char kSeparateMark = '\x01';

GlobalRead separateRead(const SourceModule& source, AstExprGlobal* node) {
    std::string separate = std::string(node->name.value) + kSeparateMark;
    return {node, node->name, source.names->getOrAdd(separate.c_str())};
}

}

std::string withoutSeparateNames(std::string text) {
    text.erase(std::remove(text.begin(), text.end(), kSeparateMark), text.end());
    return text;
}

GlobalReads findGlobalReads(const SourceModule& source, NotNull<InternalErrorReporter> reporter) {
    ReadOrder order;
    source.root->visit(&order);
    std::set<const AstExprGlobal*> own;
    if (!order.own.empty()) {
        DefArena definitions;
        RefinementKeyArena keys;
        DataFlowGraph graph = DataFlowGraphBuilder::build(source.root, NotNull{&definitions}, NotNull{&keys}, reporter);
        std::set<const Def*> values;
        for (AstExprGlobal* node : order.own)
            if (auto definition = graph.getDefOptional(node)) values.insert(definition->get());
        for (const auto& [node, early] : order.reads)
            if (auto definition = graph.getDefOptional(node); definition && values.count(definition->get())) own.insert(node);
    }
    GlobalReads reads;
    for (const auto& [node, early] : order.reads) {
        if (!order.assigned.count(node->name) || (!early && !own.count(node))) continue;
        GlobalRead read = separateRead(source, node);
        reads.beforeAssignment.push_back(read);
        if (own.count(node)) reads.inOwnAssignment.push_back(read);
    }
    return reads;
}

std::vector<GlobalRead> findStoredReads(const SourceModule& source) {
    ReadOrder order;
    source.root->visit(&order);
    std::vector<GlobalRead> reads;
    for (const auto& [node, early] : order.reads)
        if (order.stored.count(node->name)) reads.push_back(separateRead(source, node));
    return reads;
}

bool holdsUnreducedOperator(const Module& module, const std::vector<GlobalRead>& reads) {
    ScopePtr scope = module.getModuleScope();
    return std::any_of(reads.begin(), reads.end(), [&](const GlobalRead& read) {
        auto binding = scope->bindings.find(Symbol(read.name));
        return binding != scope->bindings.end() && get<TypeFunctionInstanceType>(follow(binding->second.typeId));
    });
}

SettledTypes settledTypes(const Module& module, const std::vector<GlobalRead>& reads, NotNull<BuiltinTypes> builtins) {
    SettledTypes settled{std::make_shared<TypeArena>(), {}};
    ScopePtr scope = module.getModuleScope();
    CloneState clones{builtins};
    for (const GlobalRead& read : reads) {
        Symbol symbol(read.name);
        if (settled.types.count(read.name.value) || (scope->parent && scope->parent->lookup(symbol))) continue;
        auto binding = scope->bindings.find(symbol);
        if (binding == scope->bindings.end()) continue;
        Unsettled unsettled;
        unsettled.traverse(binding->second.typeId);
        if (unsettled.found) continue;
        TypeId type = clone(binding->second.typeId, *settled.arena, clones);
        persist(type);
        settled.types.emplace(read.name.value, type);
    }
    return settled;
}

ModulePtr keepAlive(ModulePtr module, std::shared_ptr<TypeArena> arena) {
    auto both = std::make_shared<std::pair<std::shared_ptr<TypeArena>, ModulePtr>>(std::move(arena), std::move(module));
    return ModulePtr(both, both->second.get());
}

SeparateReads::SeparateReads(const std::vector<GlobalRead>& reads)
    : reads(reads) {
    for (const GlobalRead& read : reads) read.node->name = read.separate;
}

SeparateReads::~SeparateReads() {
    for (const GlobalRead& read : reads) read.node->name = read.name;
}

void SeparateReads::bind(Scope& scope, const BuiltinTypes& builtins, const SettledTypes& settled) const {
    for (const GlobalRead& read : reads) {
        if (scope.bindings.count(Symbol(read.separate))) continue;
        auto before = scope.lookup(Symbol(read.name));
        auto after = settled.types.find(read.name.value);
        if (!before) scope.globalsToWarn.insert(read.separate.value);
        scope.bindings[Symbol(read.separate)] = Binding{before ? *before : after != settled.types.end() ? after->second : builtins.errorType, Location()};
    }
}

void SeparateReads::unbind(Module& module) const {
    if (reads.empty()) return;
    for (const GlobalRead& read : reads) module.getModuleScope()->bindings.erase(Symbol(read.separate));
    std::set<std::string> separated, warned;
    for (TypeError& error : module.errors)
        if (auto unknown = get_if<UnknownSymbol>(&error.data); unknown && unknown->name.find(kSeparateMark) != std::string::npos)
            separated.insert(withoutSeparateNames(unknown->name));
    module.errors.erase(std::remove_if(module.errors.begin(), module.errors.end(), [&](TypeError& error) {
        auto unknown = get_if<UnknownSymbol>(&error.data);
        if (!unknown || unknown->context != UnknownSymbol::Binding) return false;
        unknown->name = withoutSeparateNames(std::move(unknown->name));
        return separated.count(unknown->name) != 0 && !warned.insert(unknown->name).second;
    }), module.errors.end());
}

}
