#pragma once
#include "definition-types.h"
#include "global-reads.h"
#include "sparkdown-types.h"
#include "unit-ast.h"
#include "unit-exports.h"
#include <functional>
#include <optional>
#include <vector>

namespace SparkdownAnalysis {

bool namesUnfinishedType(const std::string& text);

struct UnitCounts {
    std::size_t checked = 0;
    std::size_t skipped = 0;
};

struct ProgramNames {
    std::set<std::string> values;
    std::set<std::string> onlyTypes;
};

struct Unit {
    std::shared_ptr<Luau::SourceModule> source;
    DefinitionReading reading;
    Luau::Mode mode = Luau::Mode::Nonstrict;
    std::string prelude;
    bool onlyDefinitions = false;
    std::set<std::string> mentions;
    std::set<std::string> values;
    bool holdsAnnotations = false;
    std::vector<std::shared_ptr<const void>> held;
    Luau::ScopePtr kinds;
    std::optional<GlobalReads> reads;
    bool declaresTypeFunctions = false;
    Luau::ModulePtr module;
    std::vector<UndeclaredProperty> undeclared;
    std::shared_ptr<UnitExports> environment;
    std::shared_ptr<UnitExports> exports;
    Luau::ModulePtr exported;
    bool stale = true;
    std::optional<std::string> failure;

    void forgetCheck();
};

class Units {
public:
    using Report = std::function<void(const std::string&, const Unit&)>;

    void setSource(const std::string& name, UnitAst ast);
    void setContext(const std::string& name, Luau::Mode mode, const std::string& prelude, bool onlyDefinitions);
    void remove(const std::string& name);
    void setProgramNames(ProgramNames names);
    void setDefinitionShape(const std::string& type, const std::string& shape);
    void forgetChecks();

    UnitCounts check(Luau::Frontend& frontend, const SparkdownTypes& types, double seconds, const Report& report);
    const Unit& checked(const std::string& name) const;
    std::size_t size() const { return units.size(); }

private:
    std::map<std::string, Unit> units;
    ProgramNames programNames;
    std::map<std::string, std::shared_ptr<UnitExports>> annotations;
    DefinitionTypes definitions;
    Luau::ScopePtr programScope;
    std::size_t nextSerial = 0;

    void prepareProgramScope(Luau::Frontend& frontend, const SparkdownTypes& types);
    void checkUnit(Luau::Frontend& frontend, const SparkdownTypes& types, const std::string& name, Unit& unit, double seconds, PropertyTypes properties);
    void refreshAnnotations(Luau::Frontend& frontend, const std::string& document, const Unit& unit);
    void forgetAnnotations(const std::string& document);
    void leaveOutAnnotations(Unit& unit);
    void markStale(const std::set<std::string>& names);
    void refreshExports(Luau::Frontend& frontend, const std::string& name, Unit& prelude);
};

}
