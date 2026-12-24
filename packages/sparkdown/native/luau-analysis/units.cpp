#include "units.h"
#include "unit-ast.h"
#include "Luau/TimeTrace.h"
#include <algorithm>
#include <iterator>
#include <map>
#include <stdexcept>

namespace SparkdownAnalysis {

using namespace Luau;

namespace {

constexpr std::size_t kRetainedExportVersions = 4;

struct Mentions : AstVisitor {
    Unit& unit;
    explicit Mentions(Unit& unit)
        : unit(unit) {}
    bool visit(AstExprGlobal* node) override {
        unit.mentions.insert(node->name.value);
        return true;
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
        return true;
    }
};

struct ReadsGlobal : AstVisitor {
    AstName name;
    bool found = false;
    explicit ReadsGlobal(AstName name)
        : name(name) {}
    bool visit(AstExprFunction*) override { return false; }
    bool visit(AstExprGlobal* node) override {
        found = found || node->name == name;
        return false;
    }
};

struct SelfAssignments : AstVisitor {
    struct Seed {
        AstName name;
        AstStatBlock* body;
    };
    std::vector<AstStatBlock*> bodies;
    std::set<std::string> assigned;
    std::map<std::string, Location> firstVisited;
    std::vector<Seed> seeds;
    explicit SelfAssignments(AstStatBlock* root)
        : bodies{root} {}
    bool visit(AstExprGlobal* node) override {
        firstVisited.try_emplace(node->name.value, node->location);
        return true;
    }
    bool visit(AstExprFunction* node) override {
        bodies.push_back(node->body);
        node->body->visit(this);
        bodies.pop_back();
        return false;
    }
    bool visit(AstStatFunction* node) override {
        if (auto global = node->name->as<AstExprGlobal>()) assigned.insert(global->name.value);
        return true;
    }
    bool visit(AstStatAssign* node) override {
        for (AstExpr* target : node->vars) {
            auto global = target->as<AstExprGlobal>();
            if (!global || !assigned.insert(global->name.value).second) continue;
            ReadsGlobal reads(global->name);
            for (AstExpr* value : node->values) value->visit(&reads);
            if (reads.found) seeds.push_back({global->name, bodies.back()});
        }
        for (std::size_t index = 0; index < std::max(node->vars.size, node->values.size); ++index) {
            if (index < node->vars.size) node->vars.data[index]->visit(this);
            if (index < node->values.size) node->values.data[index]->visit(this);
        }
        return false;
    }
};

template<class T> AstArray<T> arrayOf(Allocator& allocator, const std::vector<T>& items) {
    AstArray<T> array;
    array.size = items.size();
    array.data = static_cast<T*>(allocator.allocate(sizeof(T) * items.size()));
    std::copy(items.begin(), items.end(), array.data);
    return array;
}

std::vector<std::string> seedSelfAssigned(SourceModule& source) {
    SelfAssignments assignments(source.root);
    source.root->visit(&assignments);
    std::vector<std::string> names;
    Allocator& allocator = *source.allocator;
    for (const auto& [name, body] : assignments.seeds) {
        Location where{body->location.begin, body->location.begin};
        AstExpr* target = allocator.alloc<AstExprGlobal>(assignments.firstVisited.at(name.value), name);
        AstExpr* seed = allocator.alloc<AstExprGlobal>(where, source.names->getOrAdd(seedNameOf(name.value).c_str()));
        std::vector<AstStat*> statements{allocator.alloc<AstStatAssign>(where, arrayOf<AstExpr*>(allocator, {target}), arrayOf<AstExpr*>(allocator, {seed}))};
        statements.insert(statements.end(), body->body.begin(), body->body.end());
        body->body = arrayOf(allocator, statements);
        names.push_back(name.value);
    }
    return names;
}

void bindSeeds(const Unit& unit, const BuiltinTypes& builtins, const ScopePtr& scope) {
    for (const auto& name : unit.seeded) {
        Symbol value(unit.source->names->getOrAdd(name.c_str()));
        auto before = scope->lookup(value);
        if (!before) scope->globalsToWarn.insert(name);
        scope->bindings[Symbol(unit.source->names->getOrAdd(seedNameOf(name).c_str()))] = Binding{before.value_or(builtins.errorType), Location()};
        scope->bindings[value] = Binding{builtins.anyType, Location()};
    }
}

struct UnfinishedExpression : AstVisitor {
    const Module& module;
    std::optional<Location> found;
    explicit UnfinishedExpression(const Module& module)
        : module(module) {}
    bool visit(AstExpr* node) override {
        if (found) return false;
        const TypeId* type = module.astTypes.find(node);
        if (type && (get<BlockedType>(follow(*type)) || get<PendingExpansionType>(follow(*type)))) found = node->location;
        return !found;
    }
};

bool showsUnfinishedType(const TypeError& error) {
    if (auto internal = get<InternalError>(error)) return internal->message.find("blocked type") != std::string::npos;
    return namesUnfinishedType(toString(error));
}

std::optional<Location> firstLocation(ErrorVec::const_iterator from, ErrorVec::const_iterator to) {
    std::optional<Location> first;
    for (; from != to; ++from)
        if (from->location != Location() && (!first || from->location.begin < first->begin)) first = from->location;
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
    if (!where) where = firstLocation(errors.begin(), shown);
    errors.erase(shown, errors.end());
    errors.push_back(TypeError{where.value_or(source.root->location), source.name, ConstraintSolvingIncompleteError{}});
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

void Units::setSource(const std::string& name, std::shared_ptr<SourceModule> source) {
    Unit& unit = units[name];
    unit.source = std::move(source);
    unit.mentions.clear();
    unit.declaresTypeFunctions = false;
    Mentions mentions(unit);
    unit.source->root->visit(&mentions);
    unit.seeded = seedSelfAssigned(*unit.source);
    unit.stale = true;
}

void Units::setContext(const std::string& name, Mode mode, const std::string& prelude) {
    auto found = units.find(name);
    if (found == units.end()) throw std::runtime_error("Unknown unit: " + name);
    Unit& unit = found->second;
    if (unit.mode == mode && unit.prelude == prelude) return;
    unit.mode = mode;
    unit.prelude = prelude;
    unit.stale = true;
}

void Units::setProgramNames(std::set<std::string> names) {
    std::set<std::string> changed;
    std::set_symmetric_difference(names.begin(), names.end(), programNames.begin(), programNames.end(), std::inserter(changed, changed.end()));
    if (changed.empty()) return;
    programNames = std::move(names);
    programScope = nullptr;
    for (auto& [name, unit] : units)
        if (intersects(unit.mentions, changed)) unit.stale = true;
}

void Units::forgetChecks() {
    for (auto& [name, unit] : units) {
        unit.module = nullptr;
        unit.environment = nullptr;
        unit.exports = nullptr;
        unit.exported = nullptr;
        unit.stale = true;
    }
    programScope = nullptr;
}

const Unit& Units::checked(const std::string& name) const {
    auto found = units.find(name);
    if (found == units.end() || found->second.stale || !found->second.module) throw std::runtime_error("Unit requires check before query");
    return found->second;
}

void Units::prepareProgramScope(Frontend& frontend, const SparkdownTypes& types) {
    if (programScope) return;
    const ScopePtr& globals = frontend.globals.globalScope;
    programScope = std::make_shared<Scope>(globals);
    programScope->builtinTypeNames = globals->builtinTypeNames;
    auto symbol = [&](const char* name) { return Symbol(frontend.globals.globalNames.names->getOrAdd(name)); };
    TypeId any = frontend.builtinTypes->anyType;
    programScope->privateTypeBindings["StoryText"] = TypeFun{types.storyText};
    for (const auto& name : programNames) {
        Symbol value = symbol(name.c_str());
        if (!globals->lookup(value)) programScope->bindings[value] = Binding{any, Location()};
        if (!programScope->lookupType(name)) programScope->privateTypeBindings[name] = TypeFun{any};
    }
    programScope->bindings[symbol(kAnyValueName)] = Binding{any, Location()};
    programScope->bindings[symbol(kStringValueName)] = Binding{types.makeString, Location()};
    programScope->bindings[symbol(kStoryTextValueName)] = Binding{types.makeStoryText, Location()};
}

void Units::checkUnit(Frontend& frontend, const std::string& name, Unit& unit, double seconds) {
    std::shared_ptr<UnitExports> environment;
    if (!unit.prelude.empty()) {
        auto prelude = units.find(unit.prelude);
        if (prelude == units.end() || !prelude->second.exports) throw std::runtime_error("Missing prelude of unit: " + name);
        environment = prelude->second.exports;
    }
    AliasInstances aliases;
    TypeCheckLimits limits;
    limits.finishTime = TimeTrace::getClock() + seconds;
    auto module = Luau::check(
        *unit.source, unit.mode, {}, frontend.builtinTypes, NotNull{&frontend.iceHandler}, NotNull{&frontend.moduleResolver},
        NotNull{frontend.fileResolver}, environment ? environment->valuesIn(programScope) : programScope, environment ? environment->typeFunctionScope : frontend.globals.globalTypeFunctionScope,
        [&](const ModuleName&, const ScopePtr& scope) {
            if (environment) aliases = environment->installTypes(scope);
            bindSeeds(unit, *frontend.builtinTypes, scope);
        },
        frontend.options, limits, false, frontend.stats, {});
    if (module->timeout) throw TimeLimitError(name);
    if (module->cancelled) throw std::runtime_error("Unit check was cancelled");
    if (unit.mode == Mode::NoCheck) module->errors.clear();
    dropAliasErrors(*module, *unit.source, aliases);
    replaceUnfinishedErrors(*module, *unit.source);
    for (auto& error : module->errors)
        if (error.moduleName.empty()) error.moduleName = unit.source->name;
    std::stable_sort(module->errors.begin(), module->errors.end(), [](const TypeError& left, const TypeError& right) {
        return left.location.begin < right.location.begin;
    });
    unit.module = std::move(module);
    unit.environment = std::move(environment);
    unit.stale = false;
}

void Units::refreshExports(Frontend& frontend, const std::string& name, Unit& prelude) {
    if (prelude.exported == prelude.module) return;
    prelude.exported = prelude.module;
    auto next = captureExports(frontend, prelude.module);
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

std::size_t Units::check(Frontend& frontend, const SparkdownTypes& types, double seconds, const Report& report) {
    prepareProgramScope(frontend, types);
    std::size_t count = 0;
    auto run = [&](const std::string& name, Unit& unit) {
        checkUnit(frontend, name, unit, seconds);
        report(name, *unit.module);
        ++count;
    };
    std::set<std::string> preludes;
    for (auto& [name, unit] : units) {
        if (!unit.prelude.empty()) preludes.insert(unit.prelude);
        else if (unit.stale) run(name, unit);
    }
    for (const auto& name : preludes) {
        auto found = units.find(name);
        if (found == units.end() || !found->second.prelude.empty()) throw std::runtime_error("Missing prelude unit: " + name);
        refreshExports(frontend, name, found->second);
    }
    for (auto& [name, unit] : units)
        if (!unit.prelude.empty() && unit.stale) run(name, unit);
    return count;
}

}
