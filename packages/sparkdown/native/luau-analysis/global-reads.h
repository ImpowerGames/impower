#pragma once
#include "Luau/Module.h"
#include "Luau/Scope.h"
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace SparkdownAnalysis {

struct GlobalRead {
    Luau::AstExprGlobal* node;
    Luau::AstName name;
    Luau::AstName separate;
};

struct GlobalReads {
    std::vector<GlobalRead> inOwnAssignment;
    std::vector<GlobalRead> beforeAssignment;
};

struct SettledTypes {
    std::shared_ptr<Luau::TypeArena> arena;
    std::map<std::string, Luau::TypeId> types;
};

std::string withoutSeparateNames(std::string text);
GlobalReads findGlobalReads(const Luau::SourceModule& source, Luau::NotNull<Luau::InternalErrorReporter> reporter);
std::vector<GlobalRead> findStoredReads(const Luau::SourceModule& source);
bool holdsUnreducedOperator(const Luau::Module& module, const std::vector<GlobalRead>& reads);
SettledTypes settledTypes(const Luau::Module& module, const std::vector<GlobalRead>& reads, Luau::NotNull<Luau::BuiltinTypes> builtins);
Luau::ModulePtr keepAlive(Luau::ModulePtr module, std::shared_ptr<Luau::TypeArena> arena);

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
