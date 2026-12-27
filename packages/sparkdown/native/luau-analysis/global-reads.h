#pragma once
#include "Luau/Module.h"
#include "Luau/Scope.h"
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <utility>
#include <vector>

namespace SparkdownAnalysis {

struct GlobalRead {
    Luau::AstExprGlobal* node;
    Luau::AstName name;
    Luau::AstName separate;
    bool ofFunction = false;
    std::optional<Luau::Location> call;
};

struct GlobalReads {
    std::vector<GlobalRead> apart;
    std::vector<GlobalRead> functionsToSettle;
    std::vector<GlobalRead> withEarlyFunctions;
    std::vector<GlobalRead> beforeAssignment;
    std::map<Luau::AstName, std::size_t> functions;
    std::set<Luau::AstName> stored;
    std::set<Luau::AstName> declared;
};

struct SettledTypes {
    std::shared_ptr<Luau::TypeArena> arena;
    std::map<std::string, Luau::TypeId> types;
};

std::string messageOf(const Luau::TypeError& error);
GlobalReads findGlobalReads(const Luau::SourceModule& source, Luau::NotNull<Luau::InternalErrorReporter> reporter);
std::vector<GlobalRead> findStoredReads(const Luau::SourceModule& source);
bool holdsMismatchedCall(const Luau::Module& module, const std::vector<GlobalRead>& reads);
bool holdsUnreducedOperator(const Luau::Module& module, const std::vector<GlobalRead>& reads);
SettledTypes settledTypes(const Luau::Module& module, const std::vector<GlobalRead>& reads, Luau::NotNull<Luau::BuiltinTypes> builtins);
Luau::ModulePtr keepAlive(Luau::ModulePtr module, std::shared_ptr<Luau::TypeArena> arena);

class HiddenValues {
public:
    HiddenValues(Luau::ScopePtr scope, const std::map<Luau::AstName, std::size_t>& names);
    ~HiddenValues();
    HiddenValues(const HiddenValues&) = delete;
    HiddenValues& operator=(const HiddenValues&) = delete;
    void dropUnknown(Luau::Module& module) const;

private:
    Luau::ScopePtr scope;
    std::vector<std::pair<Luau::Symbol, Luau::Binding>> hidden;
};

class SeparateReads {
public:
    explicit SeparateReads(const std::vector<GlobalRead>& reads);
    ~SeparateReads();
    SeparateReads(const SeparateReads&) = delete;
    SeparateReads& operator=(const SeparateReads&) = delete;
    void bind(Luau::Scope& scope, const Luau::BuiltinTypes& builtins, const SettledTypes& settled) const;
    void unbind(Luau::Module& module) const;

private:
    const std::vector<GlobalRead>& reads;
};

}
