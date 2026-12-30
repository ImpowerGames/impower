#include "unit-exports.h"
#include "Luau/AstJsonEncoder.h"
#include "Luau/AstQuery.h"
#include "Luau/Clone.h"
#include "Luau/TypePack.h"
#include "Luau/VisitType.h"
#include <algorithm>
#include <limits>
#include <stdexcept>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace SparkdownAnalysis {

using namespace Luau;

namespace {

constexpr std::size_t kAnyArguments = std::numeric_limits<std::size_t>::max();

const AstStatTypeFunction* typeFunctionOf(const TypeFun& alias) {
    auto instance = get<TypeFunctionInstanceType>(follow(alias.type));
    return instance ? instance->userFuncData.definition : nullptr;
}

std::optional<Binding> callableOf(const Module& owner, const AstStatTypeFunction* function) {
    auto scope = owner.astScopes.find(function->body);
    if (!scope || !*scope || !(*scope)->parent) return std::nullopt;
    return (*scope)->parent->linearSearchForBinding(function->name.value, false);
}

std::optional<TypeId> stuckInstance(TypeId type) {
    type = follow(type);
    if (auto error = get<ErrorType>(type); error && error->synthetic) type = follow(*error->synthetic);
    auto instance = get<TypeFunctionInstanceType>(type);
    return instance && instance->state == TypeFunctionInstanceState::Stuck ? std::optional<TypeId>(type) : std::nullopt;
}

struct StuckInstances : TypeOnceVisitor {
    bool found = false;
    std::vector<std::pair<TypeId, TypeId>> hidden;
    StuckInstances()
        : TypeOnceVisitor("StuckInstances", true) {}
    bool visit(TypeId type, const TypeFunctionInstanceType&) override {
        found = found || stuckInstance(type);
        return true;
    }
    bool visit(TypeId type, const ErrorType&) override {
        if (auto instance = stuckInstance(type)) {
            found = true;
            hidden.emplace_back(type, *instance);
        }
        return true;
    }
};

std::size_t argumentsThatRepeat(const TypeFun& alias, bool holdsStuckInstance) {
    if (stuckInstance(alias.type)) return kAnyArguments;
    if (alias.typeParams.empty() && alias.typePackParams.empty()) return holdsStuckInstance ? kAnyArguments : 0;
    for (std::size_t i = 0; i < alias.typeParams.size(); ++i) {
        const auto& parameter = alias.typeParams[i];
        if (follow(parameter.ty) == follow(alias.type)) return parameter.defaultValue && stuckInstance(*parameter.defaultValue) ? i + 1 : 0;
    }
    return 0;
}

struct AliasReferences : AstVisitor {
    const Module& module;
    const AliasInstances& aliases;
    std::vector<std::pair<Location, bool>> found;
    AliasReferences(const Module& module, const AliasInstances& aliases)
        : module(module), aliases(aliases) {}
    const std::pair<Location, bool>* at(const Location& location) const {
        auto entry = std::find_if(found.begin(), found.end(), [&](const auto& reference) { return reference.first == location; });
        return entry == found.end() ? nullptr : &*entry;
    }
    bool visit(AstType*) override { return true; }
    bool visit(AstTypePack*) override { return true; }
    bool visit(AstTypeReference* node) override {
        if (node->prefix) return true;
        auto alias = aliases.find(node->name.value);
        if (alias == aliases.end()) return true;
        ScopePtr scope = findScopeAtPosition(module, node->location.begin);
        auto resolved = scope ? scope->lookupType(node->name.value) : std::nullopt;
        if (resolved && resolved->type == alias->second.type) found.emplace_back(node->location, node->parameters.size < alias->second.repeatsBelow);
        return true;
    }
};

struct TopLevelTables : AstVisitor {
    std::vector<AstExprTable*> found;
    bool visit(AstExprFunction*) override { return false; }
    bool visit(AstExprTable* node) override {
        found.push_back(node);
        return true;
    }
};

std::unordered_set<TypeId> literalTables(const Module& module, const SourceModule& source) {
    TopLevelTables tables;
    source.root->visit(&tables);
    std::unordered_set<TypeId> literals;
    for (AstExprTable* node : tables.found)
        if (const TypeId* type = module.astTypes.find(node))
            if (auto table = get<TableType>(follow(*type)); table && table->definitionLocation == node->location) literals.insert(follow(*type));
    return literals;
}

struct HoldsLiteral : TypeOnceVisitor {
    const std::unordered_set<TypeId>& literals;
    bool found = false;
    explicit HoldsLiteral(const std::unordered_set<TypeId>& literals)
        : TypeOnceVisitor("HoldsLiteral", true), literals(literals) {}
    bool visit(TypeId type, const TableType&) override {
        found = found || literals.count(follow(type)) != 0;
        return !found;
    }
};

struct HoldsDefinition : TypeOnceVisitor {
    const std::function<bool(TypeId)>& isDefinition;
    bool found = false;
    explicit HoldsDefinition(const std::function<bool(TypeId)>& isDefinition)
        : TypeOnceVisitor("HoldsDefinition", true), isDefinition(isDefinition) {}
    bool visit(TypeId) override { return !found; }
    bool visit(TypePackId) override { return !found; }
    bool visit(TypeId type, const TableType&) override {
        found = found || isDefinition(type);
        return !found;
    }
};

struct WrittenResults : AstVisitor {
    std::map<std::string, bool> found;
    bool visit(AstExpr*) override { return false; }
    bool visit(AstStatFunction* node) override {
        if (auto global = node->name->as<AstExprGlobal>()) found[global->name.value] = node->func->returnAnnotation != nullptr;
        return false;
    }
    bool visit(AstStatLocal* node) override {
        for (std::size_t i = 0; i < std::min(node->vars.size, node->values.size); ++i)
            if (auto function = node->values.data[i]->as<AstExprFunction>()) found[node->vars.data[i]->name.value] = function->returnAnnotation != nullptr;
        return false;
    }
};

std::map<std::string, const Binding*> visibleBindings(const Scope& scope) {
    std::map<std::string, std::pair<const AstLocal*, const Binding*>> last;
    for (const auto& [symbol, binding] : scope.bindings) {
        auto [entry, added] = last.try_emplace(symbol.c_str(), symbol.local, &binding);
        const AstLocal* prior = entry->second.first;
        if (!added && symbol.local && (!prior || prior->location.begin < symbol.local->location.begin)) entry->second = {symbol.local, &binding};
    }
    std::map<std::string, const Binding*> visible;
    for (const auto& [name, found] : last) visible.emplace(name, found.second);
    return visible;
}

class ExportCopies {
public:
    ExportCopies(UnitExports& exports, NotNull<BuiltinTypes> builtins)
        : exports(exports), clones{builtins} {}

    Binding binding(const Binding& binding) {
        Binding copy = clone(binding, exports.arena, clones);
        copy.location = Location();
        persist(copy.typeId);
        return copy;
    }
    void addAlias(const std::string& name, const TypeFun& alias) {
        StuckInstances instances;
        instances.traverse(alias.type);
        bool holdsStuckInstance = instances.found;
        for (const auto& parameter : alias.typeParams)
            if (parameter.defaultValue) instances.traverse(*parameter.defaultValue);
        for (const auto& parameter : alias.typePackParams)
            if (parameter.defaultValue) instances.traverse(*parameter.defaultValue);
        for (const auto& [error, instance] : instances.hidden) clones.seenTypes.emplace(error, clone(instance, exports.arena, clones));
        if (std::size_t below = argumentsThatRepeat(alias, holdsStuckInstance)) exports.repeatsBelow.emplace(name, below);
        TypeFun copy = clone(alias, exports.arena, clones);
        persist(copy.type);
        for (const GenericTypeDefinition& parameter : copy.typeParams) {
            persist(parameter.ty);
            if (parameter.defaultValue) persist(*parameter.defaultValue);
        }
        for (const GenericTypePackDefinition& parameter : copy.typePackParams) {
            persist(parameter.tp);
            if (parameter.defaultValue) persist(*parameter.defaultValue);
        }
        exports.types.emplace(name, std::move(copy));
    }

private:
    UnitExports& exports;
    CloneState clones;
};

template<class Id> class Correspondence {
public:
    enum Result { Known, Conflict, Added };
    Result add(Id left, Id right) {
        if (auto prior = forward.find(left); prior != forward.end()) return prior->second == right ? Known : Conflict;
        if (reverse.count(right)) return Conflict;
        forward.emplace(left, right);
        reverse.emplace(right, left);
        added.emplace_back(left, right);
        return Added;
    }
    void keep() { added.clear(); }
    void undo() {
        for (const auto& [left, right] : added) {
            forward.erase(left);
            reverse.erase(right);
        }
        added.clear();
    }

private:
    std::unordered_map<Id, Id> forward, reverse;
    std::vector<std::pair<Id, Id>> added;
};

class Comparison {
public:
    bool binding(const Binding& left, const Binding& right) {
        return settle(left.deprecated == right.deprecated && left.deprecatedSuggestion == right.deprecatedSuggestion
            && left.documentationSymbol == right.documentationSymbol && queue(left.typeId, right.typeId) && drain());
    }
    bool alias(const TypeFun& left, const TypeFun& right) { return settle(queue(left, right) && drain()); }

private:
    Correspondence<TypeId> types;
    Correspondence<TypePackId> packs;
    std::unordered_map<const AstStatTypeFunction*, std::string> sources;
    std::vector<std::pair<TypeId, TypeId>> pendingTypes;
    std::vector<std::pair<TypePackId, TypePackId>> pendingPacks;

    bool settle(bool equal) {
        if (equal) {
            types.keep();
            packs.keep();
        } else {
            types.undo();
            packs.undo();
        }
        pendingTypes.clear();
        pendingPacks.clear();
        return equal;
    }

    bool drain() {
        while (!pendingTypes.empty() || !pendingPacks.empty()) {
            if (!pendingTypes.empty()) {
                auto [left, right] = pendingTypes.back();
                pendingTypes.pop_back();
                if (left != right && !sameType(left, right)) return false;
            } else {
                auto [left, right] = pendingPacks.back();
                pendingPacks.pop_back();
                if (left != right && !samePack(left, right)) return false;
            }
        }
        return true;
    }

    bool queue(TypeId left, TypeId right) {
        left = follow(left);
        right = follow(right);
        auto result = types.add(left, right);
        if (result == Correspondence<TypeId>::Added) pendingTypes.emplace_back(left, right);
        return result != Correspondence<TypeId>::Conflict;
    }
    bool queue(TypePackId left, TypePackId right) {
        left = follow(left);
        right = follow(right);
        auto result = packs.add(left, right);
        if (result == Correspondence<TypePackId>::Added) pendingPacks.emplace_back(left, right);
        return result != Correspondence<TypePackId>::Conflict;
    }
    template<class Id> bool queue(const std::optional<Id>& left, const std::optional<Id>& right) {
        return bool(left) == bool(right) && (!left || queue(*left, *right));
    }
    template<class Id> bool queue(const std::vector<Id>& left, const std::vector<Id>& right) {
        if (left.size() != right.size()) return false;
        for (size_t i = 0; i < left.size(); ++i)
            if (!queue(left[i], right[i])) return false;
        return true;
    }
    bool queue(const std::optional<TableIndexer>& left, const std::optional<TableIndexer>& right) {
        if (bool(left) != bool(right)) return false;
        return !left || (left->isReadOnly == right->isReadOnly && queue(left->indexType, right->indexType)
            && queue(left->indexResultType, right->indexResultType));
    }
    bool queue(const TypeFun& left, const TypeFun& right) {
        if (left.typeParams.size() != right.typeParams.size() || left.typePackParams.size() != right.typePackParams.size()) return false;
        for (size_t i = 0; i < left.typeParams.size(); ++i)
            if (!queue(left.typeParams[i].ty, right.typeParams[i].ty) || !queue(left.typeParams[i].defaultValue, right.typeParams[i].defaultValue))
                return false;
        for (size_t i = 0; i < left.typePackParams.size(); ++i)
            if (!queue(left.typePackParams[i].tp, right.typePackParams[i].tp)
                || !queue(left.typePackParams[i].defaultValue, right.typePackParams[i].defaultValue))
                return false;
        return queue(left.type, right.type);
    }

    const std::string& sourceOf(AstStatTypeFunction* function) {
        auto [entry, added] = sources.try_emplace(function);
        if (added) entry->second = toJson(function);
        return entry->second;
    }
    bool sameFunction(AstStatTypeFunction* left, AstStatTypeFunction* right) {
        if (!left || !right) return left == right;
        return left->hasErrors == right->hasErrors && sourceOf(left) == sourceOf(right);
    }
    bool sameUserFunction(const UserDefinedFunctionData& left, const UserDefinedFunctionData& right) {
        if (!sameFunction(left.definition, right.definition) || left.environmentFunction.size() != right.environmentFunction.size()
            || left.environmentAlias.size() != right.environmentAlias.size())
            return false;
        for (const auto& [name, function] : left.environmentFunction) {
            auto other = right.environmentFunction.find(name);
            if (!other || other->second != function.second || !sameFunction(function.first, other->first)) return false;
        }
        for (const auto& [name, alias] : left.environmentAlias) {
            auto other = right.environmentAlias.find(name);
            if (!other || other->second != alias.second || !queue(*alias.first, *other->first)) return false;
        }
        return true;
    }

    static bool sameLevel(const TypeLevel& left, const TypeLevel& right) { return left.level == right.level && left.subLevel == right.subLevel; }
    template<class Generic> static bool sameGeneric(const Generic& left, const Generic& right) {
        return left.name == right.name && left.explicitName == right.explicitName && left.polarity == right.polarity && sameLevel(left.level, right.level);
    }
    static bool sameDeprecation(const std::shared_ptr<AstAttr::DeprecatedInfo>& left, const std::shared_ptr<AstAttr::DeprecatedInfo>& right) {
        if (!left || !right) return left == right;
        return left->deprecated == right->deprecated && left->use == right->use && left->reason == right->reason;
    }

    bool sameProperty(const Property& left, const Property& right) {
        return left.deprecated == right.deprecated && left.deprecatedSuggestion == right.deprecatedSuggestion && left.tags == right.tags
            && left.documentationSymbol == right.documentationSymbol && queue(left.readTy, right.readTy) && queue(left.writeTy, right.writeTy);
    }
    bool sameTable(const TableType& left, const TableType& right) {
        if (left.state != right.state || !sameLevel(left.level, right.level) || left.name != right.name || left.syntheticName != right.syntheticName
            || left.definitionModuleName != right.definitionModuleName || left.tags != right.tags || left.remainingProps != right.remainingProps
            || left.props.size() != right.props.size())
            return false;
        auto other = right.props.begin();
        for (const auto& [name, property] : left.props) {
            if (name != other->first || !sameProperty(property, other->second)) return false;
            ++other;
        }
        return queue(left.indexer, right.indexer) && queue(left.boundTo, right.boundTo)
            && queue(left.instantiatedTypeParams, right.instantiatedTypeParams) && queue(left.instantiatedTypePackParams, right.instantiatedTypePackParams);
    }
    bool sameFunctionType(const FunctionType& left, const FunctionType& right) {
        if (!sameLevel(left.level, right.level) || left.tags != right.tags || left.magic != right.magic || left.hasSelf != right.hasSelf
            || left.hasNoFreeOrGenericTypes != right.hasNoFreeOrGenericTypes || left.isCheckedFunction != right.isCheckedFunction
            || left.isDeprecatedFunction != right.isDeprecatedFunction || !sameDeprecation(left.deprecatedInfo, right.deprecatedInfo)
            || bool(left.definition) != bool(right.definition) || left.argNames.size() != right.argNames.size())
            return false;
        if (left.definition && left.definition->definitionModuleName != right.definition->definitionModuleName) return false;
        for (size_t i = 0; i < left.argNames.size(); ++i) {
            const auto& name = left.argNames[i];
            const auto& other = right.argNames[i];
            if (bool(name) != bool(other) || (name && name->name != other->name)) return false;
        }
        return queue(left.generics, right.generics) && queue(left.genericPacks, right.genericPacks) && queue(left.argTypes, right.argTypes)
            && queue(left.retTypes, right.retTypes);
    }

    bool sameType(TypeId left, TypeId right) {
        if (left->persistent != right->persistent || left->documentationSymbol != right->documentationSymbol) return false;
        if (auto a = get<PrimitiveType>(left)) {
            auto b = get<PrimitiveType>(right);
            return b && a->type == b->type && queue(a->metatable, b->metatable);
        }
        if (auto a = get<SingletonType>(left)) {
            auto b = get<SingletonType>(right);
            return b && *a == *b;
        }
        if (auto a = get<GenericType>(left)) {
            auto b = get<GenericType>(right);
            return b && sameGeneric(*a, *b);
        }
        if (auto a = get<FunctionType>(left)) {
            auto b = get<FunctionType>(right);
            return b && sameFunctionType(*a, *b);
        }
        if (auto a = get<TableType>(left)) {
            auto b = get<TableType>(right);
            return b && sameTable(*a, *b);
        }
        if (auto a = get<MetatableType>(left)) {
            auto b = get<MetatableType>(right);
            return b && a->syntheticName == b->syntheticName && queue(a->table, b->table) && queue(a->metatable, b->metatable);
        }
        if (auto a = get<UnionType>(left)) {
            auto b = get<UnionType>(right);
            return b && queue(a->options, b->options);
        }
        if (auto a = get<IntersectionType>(left)) {
            auto b = get<IntersectionType>(right);
            return b && queue(a->parts, b->parts);
        }
        if (auto a = get<NegationType>(left)) {
            auto b = get<NegationType>(right);
            return b && queue(a->ty, b->ty);
        }
        if (auto a = get<ErrorType>(left)) {
            auto b = get<ErrorType>(right);
            return b && queue(a->synthetic, b->synthetic);
        }
        if (auto a = get<TypeFunctionInstanceType>(left)) {
            auto b = get<TypeFunctionInstanceType>(right);
            return b && a->function == b->function && a->state == b->state && bool(a->userFuncName) == bool(b->userFuncName)
                && sameUserFunction(a->userFuncData, b->userFuncData) && queue(a->typeArguments, b->typeArguments)
                && queue(a->packArguments, b->packArguments);
        }
        return (get<AnyType>(left) && get<AnyType>(right)) || (get<UnknownType>(left) && get<UnknownType>(right))
            || (get<NeverType>(left) && get<NeverType>(right)) || (get<NoRefineType>(left) && get<NoRefineType>(right));
    }

    bool samePack(TypePackId left, TypePackId right) {
        if (left->persistent != right->persistent) return false;
        if (auto a = get<TypePack>(left)) {
            auto b = get<TypePack>(right);
            return b && queue(a->head, b->head) && queue(a->tail, b->tail);
        }
        if (auto a = get<VariadicTypePack>(left)) {
            auto b = get<VariadicTypePack>(right);
            return b && a->hidden == b->hidden && queue(a->ty, b->ty);
        }
        if (auto a = get<GenericTypePack>(left)) {
            auto b = get<GenericTypePack>(right);
            return b && sameGeneric(*a, *b);
        }
        if (auto a = get<ErrorTypePack>(left)) {
            auto b = get<ErrorTypePack>(right);
            return b && queue(a->synthetic, b->synthetic);
        }
        if (auto a = get<TypeFunctionInstanceTypePack>(left)) {
            auto b = get<TypeFunctionInstanceTypePack>(right);
            return b && a->function == b->function && queue(a->typeArguments, b->typeArguments) && queue(a->packArguments, b->packArguments);
        }
        return false;
    }
};

template<class Value, class Same, class Changed>
void compareEntries(const std::map<std::string, Value>& before, const std::map<std::string, Value>& after, Same same, Changed changed) {
    for (const auto& [name, value] : before) {
        auto next = after.find(name);
        if (next == after.end()) changed(name, &value, static_cast<const Value*>(nullptr));
        else if (!same(value, next->second)) changed(name, &value, &next->second);
    }
    for (const auto& [name, value] : after)
        if (!before.count(name)) changed(name, static_cast<const Value*>(nullptr), &value);
}

}

bool UnitExports::isNamedIn(const std::set<std::string>& names) const {
    return std::any_of(names.begin(), names.end(), [&](const std::string& name) { return values.count(name) || types.count(name); });
}

const ScopePtr& UnitExports::valuesIn(const ScopePtr& program) {
    if (valueScope && valueScope->parent == program) return valueScope;
    valueScope = valuesWithout({}, program);
    return valueScope;
}

ScopePtr UnitExports::valuesWithout(const std::set<AstName>& stored, const ScopePtr& parent) const {
    auto scope = std::make_shared<Scope>(parent);
    scope->builtinTypeNames = parent->builtinTypeNames;
    for (const auto& [name, binding] : values)
        if (std::none_of(stored.begin(), stored.end(), [&, &name = name](AstName other) { return name == other.value; })) scope->bindings[Symbol(owner->names->getOrAdd(name.c_str()))] = binding;
    return scope;
}

AliasInstances UnitExports::installTypes(const ScopePtr& scope) const {
    AliasInstances aliases;
    TypeArena* arena = scope->returnType->owningArena;
    for (const auto& [name, alias] : types) {
        auto repeats = repeatsBelow.find(name);
        std::size_t below = repeats == repeatsBelow.end() ? 0 : repeats->second;
        TypeFun installed = alias;
        if (auto instance = get<TypeFunctionInstanceType>(follow(alias.type))) {
            installed.type = arena->addType(TypeFunctionInstanceType(*instance));
            const AstStatTypeFunction* function = instance->userFuncData.definition;
            if (!function || name != function->name.value) aliases.emplace(name, AliasInstance{installed.type, below});
        } else if (below) {
            aliases.emplace(name, AliasInstance{installed.type, below});
        }
        scope->privateTypeBindings[name] = std::move(installed);
    }
    return aliases;
}

void dropAliasErrors(Module& module, const SourceModule& source, const AliasInstances& aliases) {
    if (aliases.empty()) return;
    AliasReferences references(module, aliases);
    source.root->visit(&references);
    auto repeats = [&](const TypeError& error) {
        bool unapplied = get<UnappliedTypeFunction>(error) != nullptr;
        if (!unapplied && !get<UninhabitedTypeFunction>(error) && !get<UserDefinedTypeFunctionError>(error)) return false;
        auto reference = references.at(error.location);
        return reference && (unapplied || reference->second);
    };
    module.errors.erase(std::remove_if(module.errors.begin(), module.errors.end(), repeats), module.errors.end());
}

std::vector<TypeId> UnitExports::bindOpenTables(Scope& scope, const std::set<std::string>& mentions, NotNull<BuiltinTypes> builtins) const {
    std::vector<TypeId> opened;
    CloneState clones{builtins};
    TypeArena& arena = *scope.returnType->owningArena;
    for (const auto& [name, binding] : open)
        if (mentions.count(name)) scope.bindings[Symbol(owner->names->getOrAdd(name.c_str()))] = clone(binding, arena, clones);
    for (const auto& [from, copy] : clones.seenTypes)
        if (auto table = getMutable<TableType>(copy); table && table->state == TableState::Unsealed) {
            table->scope = &scope;
            asMutable(copy)->persistent = true;
            opened.push_back(copy);
        }
    return opened;
}

std::shared_ptr<UnitExports> captureExports(Frontend& frontend, const ModulePtr& module, const SourceModule& source) {
    auto exports = std::make_shared<UnitExports>();
    exports->owner = module;
    ScopePtr scope = module->getModuleScope();
    ExportCopies copies(*exports, frontend.builtinTypes);
    const std::map<std::string, const Binding*> visible = visibleBindings(*scope);
    for (const auto& [name, binding] : visible) exports->values.emplace(name, copies.binding(*binding));

    const std::unordered_set<TypeId> literals = literalTables(*module, source);
    CloneState openClones{frontend.builtinTypes};
    for (const auto& [name, binding] : visible) {
        HoldsLiteral holds(literals);
        holds.traverse(binding->typeId);
        if (!holds.found) continue;
        Binding copy = clone(*binding, exports->openArena, openClones);
        copy.location = Location();
        exports->open.emplace(name, std::move(copy));
    }
    for (TypeId literal : literals)
        if (auto copy = openClones.seenTypes.find(literal); copy != openClones.seenTypes.end())
            if (auto table = getMutable<TableType>(copy->second)) table->state = TableState::Unsealed;

    for (const auto* bindings : {&scope->exportedTypeBindings, &scope->privateTypeBindings})
        for (const auto& [name, alias] : *bindings)
            if (!exports->types.count(name)) copies.addAlias(name, alias);

    exports->typeFunctionScope = std::make_shared<Scope>(frontend.globals.globalTypeFunctionScope);
    for (const auto& [name, alias] : exports->types)
        if (auto function = typeFunctionOf(alias))
            if (auto callable = callableOf(*module, function))
                exports->typeFunctionScope->bindings[Symbol(function->name)] = copies.binding(*callable);
    return exports;
}

std::shared_ptr<UnitExports> captureFollowed(Frontend& frontend, const ModulePtr& module, const SourceModule& source, const std::set<AstName>& stored, const std::function<bool(TypeId)>& isDefinition) {
    auto exports = std::make_shared<UnitExports>();
    exports->owner = module;
    ScopePtr scope = module->getModuleScope();
    ExportCopies copies(*exports, frontend.builtinTypes);
    WrittenResults written;
    source.root->visit(&written);
    std::set<std::string> changing;
    for (AstName name : stored) changing.insert(name.value);
    auto holds = [&](const auto&... types) {
        HoldsDefinition definition(isDefinition);
        (definition.traverse(types), ...);
        return definition.found;
    };
    for (const auto& [name, binding] : visibleBindings(*scope)) {
        if (changing.count(name) || !holds(binding->typeId)) continue;
        auto function = get<FunctionType>(follow(binding->typeId));
        if (function && !written.found[name] && holds(function->retTypes)) continue;
        exports->values.emplace(name, copies.binding(*binding));
    }
    auto aliasHolds = [&](const TypeFun& alias) {
        return holds(alias.type) || std::any_of(alias.typeParams.begin(), alias.typeParams.end(), [&](const GenericTypeDefinition& parameter) { return parameter.defaultValue && holds(*parameter.defaultValue); }) ||
               std::any_of(alias.typePackParams.begin(), alias.typePackParams.end(), [&](const GenericTypePackDefinition& parameter) { return parameter.defaultValue && holds(*parameter.defaultValue); });
    };
    for (const auto* bindings : {&scope->exportedTypeBindings, &scope->privateTypeBindings})
        for (const auto& [name, alias] : *bindings)
            if (!exports->types.count(name) && aliasHolds(alias)) copies.addAlias(name, alias);
    return exports->values.empty() && exports->types.empty() ? nullptr : exports;
}
ExportChanges changedExports(const UnitExports& before, const UnitExports& after) {
    ExportChanges changes;
    Comparison comparison;
    compareEntries(before.types, after.types, [&](const TypeFun& left, const TypeFun& right) { return comparison.alias(left, right); },
        [&](const std::string& name, const TypeFun* left, const TypeFun* right) {
            changes.names.insert(name);
            if ((left && typeFunctionOf(*left)) || (right && typeFunctionOf(*right))) changes.typeFunctions = true;
        });
    compareEntries(before.values, after.values, [&](const Binding& left, const Binding& right) { return comparison.binding(left, right); },
        [&](const std::string& name, const Binding*, const Binding*) { changes.names.insert(name); });
    Comparison openTables;
    compareEntries(before.open, after.open, [&](const Binding& left, const Binding& right) { return openTables.binding(left, right); },
        [&](const std::string& name, const Binding*, const Binding*) { changes.names.insert(name); });
    if (before.followed || after.followed) {
        const UnitExports none;
        ExportChanges followed = changedExports(before.followed ? *before.followed : none, after.followed ? *after.followed : none);
        changes.names.merge(followed.names);
        changes.typeFunctions = changes.typeFunctions || followed.typeFunctions;
    }
    return changes;
}

}
