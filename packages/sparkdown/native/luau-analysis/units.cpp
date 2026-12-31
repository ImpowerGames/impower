#include "units.h"
#include "Luau/Normalize.h"
#include "Luau/TimeTrace.h"
#include "Luau/TypeFunctionRuntime.h"
#include "Luau/UnifierSharedState.h"
#include <algorithm>
#include <cstring>
#include <iterator>
#include <map>
#include <stdexcept>

LUAU_FASTFLAG(DebugLuauAlwaysShowConstraintSolvingIncomplete)
LUAU_FASTINT(LuauNormalizerInitialFuel)

namespace SparkdownAnalysis {

using namespace Luau;

namespace {

constexpr std::size_t kRetainedExportVersions = 4;
constexpr std::size_t kAnnotationPasses = 4;
constexpr int kNormalizerFuelForDefinitions = 100000;

bool isAnnotation(const std::string& name) { return name.compare(0, std::strlen(kAnnotationMark), kAnnotationMark) == 0; }

bool declaresAnnotation(AstStat* statement) {
    auto local = statement->as<AstStatLocal>();
    return local && local->vars.size > 0 && isAnnotation(local->vars.data[0]->name.value);
}

bool sameAnnotations(const UnitExports& left, const UnitExports& right) {
    const auto changed = changedExports(left, right).names;
    return std::none_of(changed.begin(), changed.end(), isAnnotation);
}

struct Mentions : AstVisitor {
    Unit& unit;
    bool isInAnnotation = false;
    explicit Mentions(Unit& unit)
        : unit(unit) {}
    bool visit(AstExprGlobal* node) override {
        unit.mentions.insert(node->name.value);
        unit.read.insert(node->name.value);
        return true;
    }
    bool visit(AstStatLocal* node) override {
        isInAnnotation = declaresAnnotation(node);
        unit.holdsAnnotations = unit.holdsAnnotations || isInAnnotation;
        for (AstLocal* local : node->vars)
            if (local->annotation) local->annotation->visit(this);
        for (AstExpr* value : node->values) value->visit(this);
        isInAnnotation = false;
        return false;
    }
    bool visit(AstExprCall* node) override {
        for (const auto& argument : node->typeArguments) {
            if (argument.type) argument.type->visit(this);
            if (argument.typePack) argument.typePack->visit(this);
        }
        return true;
    }
    bool visit(AstStatTypeFunction*) override {
        unit.declaresTypeFunctions = true;
        return true;
    }
    bool visit(AstType*) override { return true; }
    bool visit(AstTypePack*) override { return true; }
    bool visit(AstTypeReference* node) override {
        unit.mentions.insert(node->name.value);
        if (!isInAnnotation) unit.read.insert(node->name.value);
        return true;
    }
};

struct ShowUnfinished {
    bool before = FFlag::DebugLuauAlwaysShowConstraintSolvingIncomplete;
    ShowUnfinished() { FFlag::DebugLuauAlwaysShowConstraintSolvingIncomplete.value = true; }
    ~ShowUnfinished() { FFlag::DebugLuauAlwaysShowConstraintSolvingIncomplete.value = before; }
};

struct NormalizerFuel {
    int before = FInt::LuauNormalizerInitialFuel;
    explicit NormalizerFuel(int fuel) { FInt::LuauNormalizerInitialFuel.value = fuel; }
    ~NormalizerFuel() { FInt::LuauNormalizerInitialFuel.value = before; }
};

bool isUnfinished(const Module& module) {
    return std::any_of(module.errors.begin(), module.errors.end(), [](const TypeError& error) { return get<ConstraintSolvingIncompleteError>(error) != nullptr; });
}

struct UnfinishedExpression : AstVisitor {
    const Module& module;
    std::optional<Location> found;
    explicit UnfinishedExpression(const Module& module)
        : module(module) {}
    static bool isUnfinishedType(TypeId type) { return get<BlockedType>(follow(type)) || get<PendingExpansionType>(follow(type)); }
    bool visit(AstExpr* node) override {
        if (found) return false;
        const TypeId* type = module.astTypes.find(node);
        if (type && isUnfinishedType(*type)) found = node->location;
        return !found;
    }
    bool visit(AstExprFunction*) override { return !found; }
    bool visit(AstStatForIn* node) override {
        auto scope = module.astScopes.find(node);
        for (AstLocal* variable : node->vars) {
            if (found || !scope) break;
            auto binding = (*scope)->bindings.find(Symbol(variable));
            if (binding != (*scope)->bindings.end() && isUnfinishedType(binding->second.typeId)) found = variable->location;
        }
        return !found;
    }
};

bool showsUnfinishedType(const TypeError& error) {
    auto internal = get<InternalError>(error);
    return (internal && internal->message.find("blocked type") != std::string::npos) || namesUnfinishedType(toString(error));
}

std::optional<Location> firstLocation(ErrorVec::const_iterator from, ErrorVec::const_iterator to) {
    std::optional<Location> first;
    for (; from != to; ++from)
        if (!get<InternalError>(*from) && from->location != Location() && (!first || from->location.begin < first->begin)) first = from->location;
    return first;
}

void replaceUnfinishedErrors(Module& module, const SourceModule& source) {
    ErrorVec& errors = module.errors;
    auto finished = std::stable_partition(errors.begin(), errors.end(), [](const TypeError& error) { return !get<ConstraintSolvingIncompleteError>(error); });
    if (finished == errors.begin()) {
        errors.clear();
        return;
    }
    auto shown = std::stable_partition(errors.begin(), finished, [](const TypeError& error) { return !showsUnfinishedType(error); });
    if (shown == errors.end()) return;
    std::optional<Location> where = firstLocation(shown, finished);
    if (!where) {
        UnfinishedExpression expression(module);
        source.root->visit(&expression);
        where = expression.found;
    }
    bool replaces = shown != finished;
    errors.erase(shown, errors.end());
    if (where || replaces) errors.push_back(TypeError{where.value_or(source.root->location), source.name, ConstraintSolvingIncompleteError{}});
}

void dropListItemErrors(Module& module) {
    std::vector<Location> lacking;
    for (const TypeError& error : module.errors)
        if (get<MissingProperties>(error)) lacking.push_back(error.location);
    auto isRepeated = [&](const TypeError& error) {
        return get<UnexpectedArrayLikeTableItem>(error) && std::any_of(lacking.begin(), lacking.end(), [&](const Location& table) { return table.encloses(error.location); });
    };
    module.errors.erase(std::remove_if(module.errors.begin(), module.errors.end(), isRepeated), module.errors.end());
}

struct AssignedLiterals : AstVisitor {
    const Module& module;
    std::vector<std::pair<Location, std::vector<TypeId>>> found;
    explicit AssignedLiterals(const Module& module)
        : module(module) {}
    std::optional<TypeId> typeOf(AstExpr* target) const {
        if (auto global = target->as<AstExprGlobal>()) return module.getModuleScope()->lookup(Symbol(global->name));
        auto local = target->as<AstExprLocal>();
        if (!local || !local->local->annotation) return std::nullopt;
        for (const auto& [range, scope] : module.scopes)
            if (auto binding = scope->bindings.find(Symbol(local->local)); binding != scope->bindings.end()) return binding->second.typeId;
        return std::nullopt;
    }
    static std::optional<PrimitiveType::Type> keyKind(const AstExprTable::Item& item) {
        if (!item.key || item.key->is<AstExprConstantNumber>()) return PrimitiveType::Number;
        if (item.key->is<AstExprConstantString>()) return PrimitiveType::String;
        return std::nullopt;
    }
    static bool takesKey(const TableIndexer& indexer, const AstExprTable::Item& item) {
        auto taken = get<PrimitiveType>(follow(indexer.indexType));
        auto kind = keyKind(item);
        return !taken || !kind || taken->type == *kind;
    }
    static void addItemTypes(TypeId type, const AstExprTable::Item& item, std::set<TypeId>& seen, std::vector<TypeId>& types) {
        type = follow(type);
        if (!seen.insert(type).second) return;
        auto addFrom = [&](const auto& parts) {
            for (TypeId part : parts) addItemTypes(part, item, seen, types);
        };
        if (auto either = get<UnionType>(type)) {
            addFrom(either->options);
        } else if (auto both = get<IntersectionType>(type)) {
            addFrom(both->parts);
        } else if (auto table = get<TableType>(type)) {
            auto key = item.key ? item.key->as<AstExprConstantString>() : nullptr;
            auto property = key ? table->props.find(std::string(key->value.data, key->value.size)) : table->props.end();
            if (property != table->props.end()) {
                if (property->second.readTy) types.push_back(*property->second.readTy);
            } else if (table->indexer && takesKey(*table->indexer, item)) {
                types.push_back(table->indexer->indexResultType);
            }
        }
    }
    void hold(AstExpr* value, const std::vector<TypeId>& types) {
        if (types.empty()) return;
        if (value->is<AstExprConstantString>() || value->is<AstExprConstantBool>()) {
            found.emplace_back(value->location, types);
        } else if (auto group = value->as<AstExprGroup>()) {
            hold(group->expr, types);
        } else if (auto choice = value->as<AstExprIfElse>()) {
            hold(choice->trueExpr, types);
            hold(choice->falseExpr, types);
        } else if (auto binary = value->as<AstExprBinary>()) {
            if (binary->op == AstExprBinary::Or) hold(binary->left, types);
            if (binary->op == AstExprBinary::Or || binary->op == AstExprBinary::And) hold(binary->right, types);
        } else if (auto literal = value->as<AstExprTable>()) {
            for (const AstExprTable::Item& item : literal->items) {
                std::set<TypeId> seen;
                std::vector<TypeId> fitting;
                for (TypeId type : types) addItemTypes(type, item, seen, fitting);
                hold(item.value, fitting);
            }
        }
    }
    bool visit(AstStatAssign* node) override {
        for (std::size_t i = 0; i < std::min(node->vars.size, node->values.size); ++i)
            if (auto type = typeOf(node->vars.data[i])) hold(node->values.data[i], {*type});
        return true;
    }
};

void nameAssignedTypes(Module& module, const SourceModule& source, NotNull<BuiltinTypes> builtins, NotNull<InternalErrorReporter> reporter, TypeCheckLimits& limits) {
    auto wantsNever = [](const TypeError& error) {
        auto mismatch = get<TypeMismatch>(error);
        return mismatch && get<NeverType>(follow(mismatch->wantedType));
    };
    if (std::none_of(module.errors.begin(), module.errors.end(), wantsNever)) return;
    AssignedLiterals literals(module);
    source.root->visit(&literals);
    TypeArena arena;
    UnifierSharedState shared{reporter};
    Normalizer normalizer{&arena, builtins, NotNull{&shared}, SolverMode::New};
    TypeFunctionRuntime runtime{reporter, NotNull{&limits}};
    NotNull<Scope> scope{module.getModuleScope().get()};
    auto fits = [&](TypeId value, TypeId type) {
        return isSubtype(value, type, NotNull{&arena}, builtins, scope, NotNull{&normalizer}, NotNull{&runtime}, reporter);
    };
    for (TypeError& error : module.errors) {
        if (!wantsNever(error)) continue;
        auto held = std::find_if(literals.found.begin(), literals.found.end(), [&](const auto& literal) { return literal.first == error.location; });
        if (held == literals.found.end()) continue;
        const std::vector<TypeId>& types = held->second;
        TypeId wanted = follow(types.front());
        if (get<NeverType>(wanted)) continue;
        TypeId value = follow(get<TypeMismatch>(error)->givenType);
        auto given = get<SingletonType>(value);
        if (!given || std::any_of(types.begin(), types.end(), [&](TypeId type) { return fits(value, type); })) continue;
        if (!std::all_of(types.begin() + 1, types.end(), [&](TypeId type) { return fits(type, wanted) && fits(wanted, type); })) continue;
        TypeError named{error.location, error.moduleName, TypeMismatch{wanted, get<StringSingleton>(given) ? builtins->stringType : builtins->booleanType}};
        if (!showsUnfinishedType(named)) error = std::move(named);
    }
}

class StoredGlobals {
public:
    StoredGlobals(const GlobalReads& reads, const UnitExports* environment, const Scope& program)
        : reads(reads), environment(environment), program(program) {}

    void bind(Scope& scope, const std::set<std::string>& mentions, NotNull<BuiltinTypes> builtins) {
        if (environment) opened = environment->bindOpenTables(scope, mentions, builtins);
        for (AstName name : reads.stored) {
            Symbol symbol(name);
            if (scope.bindings.count(symbol)) continue;
            if (environment) {
                if (auto value = environment->values.find(name.value); value != environment->values.end()) {
                    scope.bindings[symbol] = value->second;
                    continue;
                }
            } else if (reads.declared.count(name)) continue;
            if (auto known = program.bindings.find(symbol); known != program.bindings.end()) {
                scope.bindings[symbol] = known->second;
                elsewhere.push_back(symbol);
            }
        }
    }

    void unbind(Module& module) const {
        for (const Symbol& symbol : elsewhere) module.getModuleScope()->bindings.erase(symbol);
        for (TypeId type : opened)
            if (auto table = getMutable<TableType>(type)) table->state = TableState::Sealed;
    }

private:
    const GlobalReads& reads;
    const UnitExports* environment;
    const Scope& program;
    std::vector<TypeId> opened;
    std::vector<Symbol> elsewhere;
};

template<class Work>
void confineFailure(Unit& unit, Work work) {
    try {
        unit.failure.reset();
        work();
    } catch (const TimeLimitError&) {
        throw;
    } catch (const UserCancelError&) {
        throw;
    } catch (const InternalCompilerError& error) {
        unit.forgetCheck();
        unit.failure = error.message;
        unit.stale = false;
    }
}

bool intersects(const std::set<std::string>& left, const std::set<std::string>& right) {
    const auto& fewer = left.size() < right.size() ? left : right;
    const auto& more = left.size() < right.size() ? right : left;
    return std::any_of(fewer.begin(), fewer.end(), [&](const std::string& name) { return more.count(name) != 0; });
}

}

bool namesUnfinishedType(const std::string& text) {
    for (const std::string marker : {"*blocked-", "*blocked-tp-", "*pending-expansion-"})
        for (std::size_t at = text.find(marker); at != std::string::npos; at = text.find(marker, at + 1)) {
            std::size_t end = text.find_first_not_of("0123456789", at + marker.size());
            if (end != std::string::npos && end > at + marker.size() && text[end] == '*') return true;
        }
    return false;
}

void Unit::forgetCheck() {
    module = nullptr;
    undeclared.clear();
    missed.clear();
    held.clear();
    followed = nullptr;
    kinds = nullptr;
    environment = nullptr;
    exports = nullptr;
    exported = nullptr;
    failure.reset();
    stale = true;
}

std::set<std::string> Unit::kindsRead() const {
    std::set<std::string> read = mentions;
    read.insert(named.begin(), named.end());
    return read;
}

void Units::setSource(const std::string& name, UnitAst ast) {
    Unit& unit = units[name];
    unit.source = std::move(ast.source);
    unit.reading = std::move(ast.reading);
    unit.mentions.clear();
    unit.read.clear();
    unit.declaresTypeFunctions = false;
    unit.holdsAnnotations = false;
    Mentions mentions(unit);
    ReadForDefinitions forDefinitions(unit.reading);
    unit.source->root->visit(&mentions);
    unit.reads.reset();
    unit.stale = true;
}

void Units::remove(const std::string& name) {
    units.erase(name);
}

void Units::setContext(const std::string& name, Mode mode, const std::string& prelude, bool onlyDefinitions) {
    auto found = units.find(name);
    if (found == units.end()) throw std::runtime_error("Unknown unit: " + name);
    Unit& unit = found->second;
    if (unit.mode == mode && unit.prelude == prelude && unit.onlyDefinitions == onlyDefinitions) return;
    unit.mode = mode;
    unit.prelude = prelude;
    unit.onlyDefinitions = onlyDefinitions;
    unit.stale = true;
}

void Units::setProgramNames(ProgramNames names) {
    std::set<std::string> changed;
    for (auto kind : {&ProgramNames::values, &ProgramNames::onlyTypes}) {
        const auto &next = names.*kind, &before = programNames.*kind;
        std::set_symmetric_difference(next.begin(), next.end(), before.begin(), before.end(), std::inserter(changed, changed.end()));
    }
    if (changed.empty()) return;
    programNames = std::move(names);
    programScope = nullptr;
    for (auto& [name, unit] : units)
        if (intersects(unit.mentions, changed)) unit.stale = true;
}

void Units::setDefinitionShape(const std::string& type, const std::string& shape) {
    if (definitions.setShape(type, shape)) markStale({type});
}

void Units::markStale(const std::set<std::string>& names) {
    for (auto& [name, unit] : units)
        if (intersects(unit.mentions, names) || intersects(unit.named, names)) unit.stale = true;
}

void Units::forgetChecks() {
    definitions.forgetTypes();
    passes.clear();
    passesEnded = true;
    for (auto& [name, unit] : units) unit.forgetCheck();
    programScope = nullptr;
}

const Unit& Units::checked(const std::string& name) const {
    auto found = units.find(name);
    if (found == units.end() || found->second.stale || !found->second.module) throw std::runtime_error("Unit requires check before query");
    return found->second;
}

CurrentNames Units::namesFor(const Unit& unit) const {
    auto prelude = units.find(unit.prelude);
    return {prelude == units.end() ? nullptr : prelude->second.exports, programScope};
}

void Units::prepareProgramScope(Frontend& frontend, const SparkdownTypes& types) {
    if (programScope) return;
    const ScopePtr& globals = frontend.globals.globalScope;
    programScope = std::make_shared<Scope>(globals);
    programScope->builtinTypeNames = globals->builtinTypeNames;
    auto symbol = [&](const char* name) { return Symbol(frontend.globals.globalNames.names->getOrAdd(name)); };
    TypeId any = frontend.builtinTypes->anyType;
    programScope->privateTypeBindings["StoryText"] = TypeFun{types.storyText};
    auto declareType = [&](const std::string& name) {
        if (!programScope->lookupType(name)) programScope->privateTypeBindings[name] = TypeFun{any};
    };
    for (const auto& name : programNames.values) {
        Symbol value = symbol(name.c_str());
        if (!globals->lookup(value)) programScope->bindings[value] = Binding{any, Location()};
        declareType(name);
    }
    for (const auto& name : programNames.onlyTypes) declareType(name);
    programScope->bindings[symbol(kAnyValueName)] = Binding{any, Location()};
    programScope->bindings[symbol(kStringValueName)] = Binding{types.makeString, Location()};
    programScope->bindings[symbol(kStoryTextValueName)] = Binding{types.makeStoryText, Location()};
}

void Units::checkUnit(Frontend& frontend, const SparkdownTypes& types, const std::string& name, Unit& unit, double seconds, const AnnotationTypes& written) {
    std::shared_ptr<UnitExports> environment;
    if (!unit.prelude.empty()) {
        auto prelude = units.find(unit.prelude);
        if (prelude == units.end() || !prelude->second.exports) throw std::runtime_error("Missing prelude of unit: " + name);
        environment = prelude->second.exports;
    }
    if (!unit.reads) unit.reads = findGlobalReads(*unit.source, NotNull{&frontend.iceHandler});
    const ScopePtr& visible = environment ? environment->valuesIn(programScope) : programScope;
    const Mode mode = unit.onlyDefinitions ? Mode::NoCheck : unit.mode;
    auto definitionsIn = [&](const std::set<std::string>& names, bool typed) {
        return definitions.scopeFor(written, typed, names, visible, programScope, *frontend.globals.globalNames.names, *frontend.builtinTypes, types.storyText);
    };
    std::optional<DefinitionScope> typed;
    if (mode != Mode::NoCheck) typed = definitionsIn(unit.mentions, true);
    const ScopePtr& parent = typed ? typed->scope : visible;
    AliasInstances aliases;
    TypeCheckLimits limits;
    limits.finishTime = TimeTrace::getClock() + seconds;
    ShowUnfinished showUnfinished;
    const GlobalReads& reads = *unit.reads;
    auto check = [&](const std::vector<GlobalRead>& apart, const SettledTypes& settled, Mode mode, const ScopePtr& parent, bool keepsStores = true, const UnitExports* followed = nullptr) {
        SeparateReads separate(apart);
        NormalizerFuel fuel(parent == visible ? int(FInt::LuauNormalizerInitialFuel) : kNormalizerFuelForDefinitions);
        StoredGlobals stored(reads, environment.get(), *programScope);
        auto module = Luau::check(
            *unit.source, mode, {}, frontend.builtinTypes, NotNull{&frontend.iceHandler}, NotNull{&frontend.moduleResolver},
            NotNull{frontend.fileResolver}, parent, environment ? environment->typeFunctionScope : frontend.globals.globalTypeFunctionScope,
            [&](const ModuleName&, const ScopePtr& scope) {
                if (environment) aliases = environment->installTypes(scope);
                if (followed) followed->installTypes(scope);
                if (keepsStores) stored.bind(*scope, unit.mentions, frontend.builtinTypes);
                separate.bind(*scope, *frontend.builtinTypes, settled);
            },
            frontend.options, limits, false, frontend.stats, {});
        if (module->timeout) throw TimeLimitError(name);
        if (module->cancelled) throw std::runtime_error("Unit check was cancelled");
        nameAssignedTypes(*module, *unit.source, frontend.builtinTypes, NotNull{&frontend.iceHandler}, limits);
        separate.unbind(*module);
        stored.unbind(*module);
        return module;
    };
    std::optional<HiddenValues> ownFunctions;
    if (!environment) ownFunctions.emplace(programScope, reads.functions);
    std::optional<ReadForTypes> forTypes;
    if (mode != Mode::NoCheck) forTypes.emplace(unit.reading, typed ? typed->kinds : std::set<std::string>{});
    auto module = unit.onlyDefinitions ? std::make_shared<Module>(std::make_shared<TypeArena>()) : check(reads.apart, {}, mode, parent);
    auto settle = [&](const std::vector<GlobalRead>& apart, const std::vector<GlobalRead>& names) {
        if (names.empty() || isUnfinished(*module)) return;
        SettledTypes settled = settledTypes(*module, names, frontend.builtinTypes);
        if (settled.types.empty()) return;
        AliasInstances before = aliases;
        auto complete = check(apart, settled, mode, parent);
        if (isUnfinished(*complete)) aliases = std::move(before);
        else module = keepAlive(std::move(complete), settled.arena);
    };
    bool canSeparateMore = !unit.onlyDefinitions && reads.beforeAssignment.size() > reads.apart.size();
    if (canSeparateMore && (isUnfinished(*module) || holdsUnreducedOperator(*module, reads.beforeAssignment))) {
        module = check(reads.beforeAssignment, {}, mode, parent);
        settle(reads.beforeAssignment, reads.beforeAssignment);
    } else if (!unit.onlyDefinitions) {
        const bool all = holdsMismatchedCall(*module, reads.withEarlyFunctions);
        settle(all ? reads.withEarlyFunctions : reads.apart, all ? reads.withEarlyFunctions : reads.functionsToSettle);
    }
    if (ownFunctions) ownFunctions->dropUnknown(*module);
    definitions.dropPropertyErrors(*module, *unit.source);
    hideMadeNames(*module);
    ownFunctions.reset();
    forTypes.reset();
    if (mode == Mode::NoCheck) module->errors.clear();
    dropAliasErrors(*module, *unit.source, aliases);
    replaceUnfinishedErrors(*module, *unit.source);
    dropListItemErrors(*module);
    definitions.nameBlocks(*module);
    for (auto& error : module->errors)
        if (error.moduleName.empty()) error.moduleName = unit.source->name;
    std::stable_sort(module->errors.begin(), module->errors.end(), [](const TypeError& left, const TypeError& right) {
        return left.location.begin < right.location.begin;
    });
    unit.undeclared.clear();
    unit.named = typed ? typed->named : std::set<std::string>{};
    unit.followed = nullptr;
    const std::shared_ptr<UnitExports> given = environment && environment->followed && environment->followed->isNamedIn(unit.read) ? environment->followed : nullptr;
    if (unit.mode != Mode::NoCheck)
        if (auto untyped = definitionsIn(unit.read, false); untyped || given) {
            std::set<std::string> kinds;
            ScopePtr scope = visible;
            if (untyped) {
                unit.named.insert(untyped->named.begin(), untyped->named.end());
                kinds = untyped->kinds;
                kinds.insert(untyped->named.begin(), untyped->named.end());
                scope = untyped->scope;
            }
            if (given) {
                kinds.insert(given->kinds.begin(), given->kinds.end());
                scope = given->valuesWithout(reads.stored, scope);
            }
            ModulePtr read;
            {
                ReadForDefinitions forDefinitions(unit.reading);
                read = check(findStoredReads(*unit.source), {}, Mode::Strict, scope, false, given.get());
                unit.undeclared = definitions.undeclaredIn(*read, *unit.source);
            }
            DefinitionTypes::dropRepeated(*module, unit.undeclared, kinds);
            if (!environment && !isUnfinished(*read)) unit.followed = captureFollowed(frontend, read, *unit.source, reads.stored, [&](TypeId type) { return definitions.levelOf(type) != nullptr; });
            if (unit.followed) {
                unit.followed->held = std::move(untyped->tables);
                unit.followed->kinds = std::move(kinds);
            }
        }
    unit.missed.clear();
    if (!module->errors.empty()) {
        ReadForTypes withStoryLines(unit.reading, typed ? typed->kinds : std::set<std::string>{});
        unit.missed = definitions.missedFields(*module, *unit.source, environment.get());
    }
    for (const StoryBlock& story : unit.reading.storyBlocks)
        for (const auto& [hole, member] : story.unfinished)
            if (auto expected = module->astExpectedTypes.find(hole)) {
                const TypeId type = *expected;
                module->astExpectedTypes[member] = type;
            }
    unit.held.clear();
    if (typed) unit.held = std::move(typed->tables);
    unit.kinds = typed ? typed->scope : nullptr;
    unit.module = std::move(module);
    unit.environment = std::move(environment);
    unit.given = definitions.inputsOf(unit.kindsRead(), written);
    unit.stale = false;
}

void Units::refreshExports(Frontend& frontend, const std::string& name, Unit& prelude) {
    if (prelude.exported == prelude.module) return;
    prelude.exported = prelude.module;
    auto next = captureExports(frontend, prelude.module, *prelude.source);
    next->held = prelude.held;
    next->followed = prelude.followed;
    next->serial = ++nextSerial;
    if (prelude.exports) {
        ExportChanges changes = changedExports(*prelude.exports, *next);
        if (changes.names.empty()) return;
        for (auto& [unitName, unit] : units)
            if (unit.prelude == name && (intersects(unit.mentions, changes.names) || (unit.declaresTypeFunctions && changes.typeFunctions)))
                unit.stale = true;
    }
    prelude.exports = std::move(next);
    std::set<std::size_t> versions{prelude.exports->serial};
    for (const auto& [unitName, unit] : units)
        if (unit.prelude == name && !unit.stale && unit.environment) versions.insert(unit.environment->serial);
    if (versions.size() <= kRetainedExportVersions) return;
    std::size_t oldest = *std::prev(versions.end(), kRetainedExportVersions);
    for (auto& [unitName, unit] : units)
        if (unit.prelude == name && !unit.stale && unit.environment && unit.environment->serial < oldest) unit.stale = true;
}

void Units::leaveOutAnnotations(Unit& unit) {
    AstStatBlock* root = unit.source->root;
    auto leaveOut = [](AstArray<AstStat*>& body) {
        while (body.size > 0 && declaresAnnotation(body.data[body.size - 1])) --body.size;
    };
    leaveOut(root->body);
    for (StoryBlock& story : unit.reading.storyBlocks)
        if (story.block == root)
            for (auto* body : {&story.own, &story.withStory, &story.withReads}) leaveOut(*body);
    unit.holdsAnnotations = false;
    unit.reads.reset();
    unit.forgetCheck();
}

AnnotationTypes Units::writtenAnnotations() const { return passes.empty() ? AnnotationTypes{} : passes.back(); }

std::map<std::string, Unit*> Units::unitsWithAnnotations() {
    std::map<std::string, Unit*> found;
    for (auto& [name, unit] : units)
        if (unit.holdsAnnotations && unit.prelude.empty()) found.emplace(name, &unit);
    return found;
}

bool Units::keepsAnnotations(Frontend& frontend, const SparkdownTypes& types, double seconds, std::set<std::string>& fresh) {
    const AnnotationTypes written = writtenAnnotations();
    const AnnotationTypes given = passesEnded ? written : passes[passes.size() - 2];
    const auto holders = unitsWithAnnotations();
    if (holders.size() != written.size()) return false;
    for (const auto& [name, unit] : holders)
        if (!written.count(unit->source->name)) return false;
    for (const auto& [name, held] : holders) {
        Unit& unit = *held;
        if (!unit.stale) continue;
        confineFailure(unit, [&, &name = name] { checkUnit(frontend, types, name, unit, seconds, given); });
        unit.stale = true;
        if (unit.failure) return false;
        auto next = captureExports(frontend, unit.module, *unit.source);
        if (!sameAnnotations(*written.at(unit.source->name), *next)) return false;
        unit.passesOutdated = true;
        unit.stale = unit.given != definitions.inputsOf(unit.kindsRead(), written);
        if (!unit.stale) fresh.insert(name);
    }
    return true;
}

bool Units::passAnnotations(Frontend& frontend, const SparkdownTypes& types, double seconds, std::set<std::string>& fresh) {
    const auto holders = unitsWithAnnotations();
    std::map<std::string, std::vector<AnnotationPass>> before;
    for (const auto& [name, unit] : holders) {
        before[name] = unit->passes;
        if (unit->stale || unit->passesOutdated) unit->passes.clear();
        unit->passesOutdated = false;
    }
    std::vector<AnnotationTypes> next;
    std::set<std::string> checked;
    bool ended = false;
    while (!ended && next.size() < kAnnotationPasses) {
        const AnnotationTypes given = next.empty() ? AnnotationTypes{} : next.back();
        AnnotationTypes found;
        for (const auto& [name, held] : holders) {
            Unit& unit = *held;
            const AnnotationInputs inputs = definitions.inputsOf(unit.mentions, given);
            auto known = std::find_if(unit.passes.begin(), unit.passes.end(), [&](const AnnotationPass& pass) { return pass.given == inputs; });
            if (known != unit.passes.end()) {
                found[unit.source->name] = known->found;
                continue;
            }
            std::shared_ptr<const UnitExports> result;
            confineFailure(unit, [&, &name = name] {
                checkUnit(frontend, types, name, unit, seconds, given);
                auto exports = captureExports(frontend, unit.module, *unit.source);
                exports->held = unit.held;
                result = std::move(exports);
            });
            unit.stale = true;
            if (unit.failure) {
                leaveOutAnnotations(unit);
                return false;
            }
            for (const auto* earlier : {&before[name], &unit.passes})
                for (const AnnotationPass& pass : *earlier)
                    if (pass.found != result && sameAnnotations(*pass.found, *result)) result = pass.found;
            unit.passes.push_back({inputs, result});
            checked.insert(name);
            found[unit.source->name] = result;
        }
        ended = !next.empty() && found == next.back();
        if (!ended) next.push_back(std::move(found));
    }
    const AnnotationTypes written = writtenAnnotations();
    const AnnotationTypes last = next.back();
    std::set<std::string> changed;
    for (const auto& [document, result] : written)
        if (auto found = last.find(document); found == last.end() || found->second != result) changed.insert(document);
    for (const auto& [document, result] : last)
        if (!written.count(document)) changed.insert(document);
    markStale(definitions.kindsAnnotatedIn(changed));
    passes = std::move(next);
    passesEnded = ended;
    for (const auto& [name, unit] : holders) {
        std::set<AnnotationInputs> used{definitions.inputsOf(unit->mentions, {})};
        for (const AnnotationTypes& pass : passes) used.insert(definitions.inputsOf(unit->mentions, pass));
        auto unused = std::remove_if(unit->passes.begin(), unit->passes.end(), [&](const AnnotationPass& pass) { return !used.count(pass.given); });
        unit->passes.erase(unused, unit->passes.end());
        if (!checked.count(name) || unit->given != definitions.inputsOf(unit->kindsRead(), last)) continue;
        unit->stale = false;
        fresh.insert(name);
    }
    return true;
}

UnitCounts Units::check(Frontend& frontend, const SparkdownTypes& types, double seconds, const Report& report) {
    prepareProgramScope(frontend, types);
    std::set<std::string> fresh;
    if (!keepsAnnotations(frontend, types, seconds, fresh)) {
        fresh.clear();
        while (!passAnnotations(frontend, types, seconds, fresh)) continue;
    }
    definitions.keepTablesOf(passes);
    const AnnotationTypes written = writtenAnnotations();
    std::set<std::string> preludes;
    for (const auto& [name, unit] : units)
        if (!unit.prelude.empty()) preludes.insert(unit.prelude);
    for (const auto& name : preludes) {
        auto found = units.find(name);
        if (found == units.end() || !found->second.prelude.empty()) throw std::runtime_error("Missing prelude unit: " + name);
    }
    UnitCounts counts;
    auto settle = [&](const std::string& name, Unit& unit) {
        bool changed = unit.stale || fresh.count(name);
        if (unit.stale) confineFailure(unit, [&] { checkUnit(frontend, types, name, unit, seconds, written); });
        if (!unit.failure && preludes.count(name)) {
            confineFailure(unit, [&] { refreshExports(frontend, name, unit); });
            changed = changed || unit.failure;
        }
        if (!changed) return;
        report(name, unit);
        ++counts.checked;
    };
    for (auto& [name, unit] : units)
        if (unit.prelude.empty()) settle(name, unit);
    for (auto& [name, unit] : units) {
        if (unit.prelude.empty()) continue;
        if (units.at(unit.prelude).failure) {
            unit.forgetCheck();
            report(name, unit);
            ++counts.skipped;
        } else {
            settle(name, unit);
        }
    }
    return counts;
}

}
