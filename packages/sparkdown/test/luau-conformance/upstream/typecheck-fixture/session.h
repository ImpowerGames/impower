#pragma once

#include "fixtures.h"

#include <cstdint>
#include <map>
#include <optional>
#include <stdexcept>
#include <string>
#include <variant>
#include <vector>

namespace LuauFixture
{

struct RequestError : std::runtime_error
{
    using std::runtime_error::runtime_error;
};

using Value = std::variant<Luau::TypeId, Luau::TypePackId>;
using Request = std::vector<std::string>;

struct Handle
{
    Value value;
    bool lasting;
};

struct Overrides
{
    ~Overrides();
    void set(const std::string& name, const std::string& value);

    std::vector<std::pair<Luau::FValue<bool>*, bool>> booleans;
    std::vector<std::pair<Luau::FValue<int>*, int>> integers;
};

struct Checked
{
    std::string entry;
    Luau::CheckResult result;
    std::map<std::string, std::string> decorated;
    size_t printCalls = 0;
};

struct Session
{
    Session(const std::string& fixture, bool frontendFirst, const Request& flags);

    std::string run(const Request& request);

    std::string source(const std::string& module, const std::string& text, const std::string& type);
    std::string define(const std::string& text);
    std::string check(const std::string& module, const std::string& mode);
    std::string select(const Request& request);
    std::string describe(uint64_t handle, const Luau::TypeFun* alias = nullptr, const Luau::Binding* binding = nullptr);
    std::string print(uint64_t handle, const Request& options);
    std::string results(uint64_t handle);
    std::optional<Value> step(const Value& value, const std::string& name, const std::string& argument, const Luau::TypeFun* alias);
    std::string decorated(const std::string& module);
    std::string scopes(const std::string& module);
    std::string module(const std::string& name);
    bool subtype(uint64_t left, uint64_t right);
    bool mismatchEquals(size_t index, uint64_t wanted, uint64_t given);
    size_t upperBoundContributors(uint64_t handle, const std::string& module);

    uint64_t keep(Value value, bool lasting = false);
    Value value(uint64_t handle) const;
    Luau::TypeId type(uint64_t handle) const;
    std::string error(const Luau::TypeError& error, std::map<std::string, uint64_t>* handles = nullptr);
    std::string arenaOf(Value value);

    Luau::Fixture& fixture();
    Luau::Frontend& frontend();
    Luau::ModulePtr checkedModule(const std::string& name);
    Luau::SourceModule& sourceModule(const std::string& name);
    void requireNewSolver();
    void forgetResults();
    void recheckModules();

    std::string name;
    std::unique_ptr<Holder> holder;
    std::optional<Overrides> overrides;
    std::optional<Checked> checked;
    std::optional<size_t> internalErrorCalls;
    Luau::ModulePtr definitions;
    std::map<uint64_t, Handle> handles;
    std::vector<std::unique_ptr<Luau::TypeArena>> queryArenas;
};

std::string quote(const std::string& text);
std::string changedFlags();

} // namespace LuauFixture
