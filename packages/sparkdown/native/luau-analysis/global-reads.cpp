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

struct OrderedRead {
    AstExprGlobal* node;
    bool early;
    bool insideFunction;
    std::vector<AstName> readers;
    std::optional<Location> call;
};

struct ReadOrder : AstVisitor {
    std::map<AstName, bool> assigned;
    std::set<AstName> stored, declared;
    std::map<AstName, std::size_t> functions;
    std::vector<OrderedRead> reads;
    std::vector<AstExprGlobal*> own;
    std::vector<AstName> readers;
    AstExprFunction* entered = nullptr;
    std::size_t depth = 0;
    bool visit(AstType*) override { return true; }
    bool visit(AstTypePack*) override { return true; }
    bool visit(AstExprGlobal* node) override {
        auto entry = assigned.find(node->name);
        reads.push_back({node, entry == assigned.end() || !entry->second, depth != 0, readers, std::nullopt});
        return false;
    }
    bool visit(AstExprCall* node) override {
        const std::size_t first = reads.size();
        node->func->visit(this);
        if (node->func->is<AstExprGlobal>()) reads[first].call = node->location;
        for (AstExpr* argument : node->args) argument->visit(this);
        return false;
    }
    bool visit(AstExprFunction* node) override {
        if (entered == node) return true;
        entered = node;
        ++depth;
        node->visit(this);
        --depth;
        return false;
    }
    bool visit(AstStatFunction* node) override {
        AstExpr* root = node->name;
        while (auto index = root->as<AstExprIndexName>()) root = index->expr;
        const std::size_t outer = readers.size();
        if (auto global = root->as<AstExprGlobal>()) readers.push_back(global->name);
        if (auto global = node->name->as<AstExprGlobal>()) {
            assigned.try_emplace(global->name, true);
            functions[global->name] += depth == 0 ? 1 : 0;
        } else node->name->visit(this);
        node->func->visit(this);
        readers.resize(outer);
        return false;
    }
    bool visit(AstStatAssign* node) override {
        std::vector<AstName> opened;
        const std::size_t outer = readers.size();
        for (AstExpr* target : node->vars) {
            auto global = target->as<AstExprGlobal>();
            if (global) {
                stored.insert(global->name);
                if (depth == 0) declared.insert(global->name);
                readers.push_back(global->name);
            }
            if (!global || !assigned.try_emplace(global->name, false).second) continue;
            opened.push_back(global->name);
            ReadsOf reads(global->name, own);
            for (AstExpr* value : node->values) value->visit(&reads);
        }
        for (AstExpr* target : node->vars)
            if (!target->is<AstExprGlobal>()) target->visit(this);
        for (AstExpr* value : node->values) value->visit(this);
        for (AstName name : opened) assigned[name] = true;
        readers.resize(outer);
        return false;
    }
};

class ReadNames {
public:
    explicit ReadNames(const std::vector<OrderedRead>& reads) {
        for (const OrderedRead& read : reads)
            for (AstName reader : read.readers) readBy[reader].insert(read.node->name);
    }
    bool leadsBack(AstName start, const std::vector<AstName>& readers) {
        const std::set<AstName>& names = reachedFrom(start);
        return std::any_of(readers.begin(), readers.end(), [&](AstName reader) { return names.count(reader) != 0; });
    }

private:
    std::map<AstName, std::set<AstName>> readBy, reached;

    const std::set<AstName>& reachedFrom(AstName start) {
        auto [entry, added] = reached.try_emplace(start);
        std::vector<AstName> pending;
        if (added) pending.push_back(start);
        while (!pending.empty()) {
            auto names = readBy.find(pending.back());
            pending.pop_back();
            if (names == readBy.end()) continue;
            for (AstName next : names->second)
                if (entry->second.insert(next).second) pending.push_back(next);
        }
        return entry->second;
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

std::string withoutSeparateNames(std::string text) {
    text.erase(std::remove(text.begin(), text.end(), kSeparateMark), text.end());
    return text;
}

GlobalRead separateRead(const SourceModule& source, AstExprGlobal* node) {
    std::string separate = std::string(node->name.value) + kSeparateMark;
    return {node, node->name, source.names->getOrAdd(separate.c_str())};
}

}

std::string messageOf(const TypeError& error) {
    std::string text = toString(error);
    if (auto missing = get<MissingProperties>(error); missing && missing->properties.size() == 2) {
        const std::string last = ", and '" + missing->properties.back() + "'";
        text.erase(text.size() - last.size(), 1);
    }
    return withoutSeparateNames(std::move(text));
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
        for (const OrderedRead& read : order.reads)
            if (auto definition = graph.getDefOptional(read.node); definition && values.count(definition->get())) own.insert(read.node);
    }
    GlobalReads reads;
    ReadNames names(order.reads);
    for (const auto& [node, early, insideFunction, readers, call] : order.reads) {
        auto function = order.functions.find(node->name);
        const bool ofFunction = function != order.functions.end();
        const bool ofRepeated = ofFunction && function->second > 1 && insideFunction;
        if (!order.assigned.count(node->name) || (!early && !ofRepeated && !own.count(node))) continue;
        GlobalRead read = separateRead(source, node);
        read.ofFunction = ofFunction;
        read.call = call;
        reads.beforeAssignment.push_back(read);
        const bool settles = ofRepeated || (early && ofFunction && (!insideFunction || order.stored.count(node->name) || names.leadsBack(node->name, readers)));
        if (settles) reads.functionsToSettle.push_back(read);
        if (settles || own.count(node)) reads.apart.push_back(read);
        if (settles || own.count(node) || ofFunction) reads.withEarlyFunctions.push_back(read);
    }
    reads.functions = std::move(order.functions);
    reads.stored = std::move(order.stored);
    reads.declared = std::move(order.declared);
    return reads;
}

std::vector<GlobalRead> findStoredReads(const SourceModule& source) {
    ReadOrder order;
    source.root->visit(&order);
    std::vector<GlobalRead> reads;
    for (const OrderedRead& read : order.reads)
        if (order.stored.count(read.node->name)) reads.push_back(separateRead(source, read.node));
    return reads;
}

bool holdsMismatchedCall(const Module& module, const std::vector<GlobalRead>& reads) {
    return std::any_of(module.errors.begin(), module.errors.end(), [&](const TypeError& error) {
        return get<TypeMismatch>(error) && std::any_of(reads.begin(), reads.end(), [&](const GlobalRead& read) {
            return read.ofFunction && read.call && read.call->encloses(error.location);
        });
    });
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

HiddenValues::HiddenValues(ScopePtr scope, const std::map<AstName, std::size_t>& names)
    : scope(std::move(scope)) {
    for (const auto& [name, count] : names)
        if (auto binding = this->scope->bindings.find(Symbol(name)); binding != this->scope->bindings.end()) {
            hidden.emplace_back(*binding);
            this->scope->bindings.erase(binding);
        }
}

HiddenValues::~HiddenValues() {
    for (auto& [name, binding] : hidden) scope->bindings[name] = std::move(binding);
}

void HiddenValues::dropUnknown(Module& module) const {
    module.errors.erase(std::remove_if(module.errors.begin(), module.errors.end(), [&](const TypeError& error) {
        auto unknown = get<UnknownSymbol>(error);
        return unknown && unknown->context == UnknownSymbol::Binding && std::any_of(hidden.begin(), hidden.end(), [&](const auto& value) {
            return unknown->name == value.first.c_str();
        });
    }), module.errors.end());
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
        if (!before && !read.ofFunction) scope.globalsToWarn.insert(read.separate.value);
        TypeId unsettled = read.ofFunction ? builtins.anyType : builtins.errorType;
        scope.bindings[Symbol(read.separate)] = Binding{before ? *before : after != settled.types.end() ? after->second : unsettled, Location()};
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
