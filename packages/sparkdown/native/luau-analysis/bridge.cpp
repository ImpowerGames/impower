// Minimal production ABI for Luau 7d5f73364fdbbaa984fa545071630eba73cfea98 (MIT).
#include "Luau/Frontend.h"
#include "Luau/BuiltinDefinitions.h"
#include "Luau/AstQuery.h"
#include "Luau/ToString.h"
#include "Luau/Parser.h"
#include "Luau/TypePack.h"
#include "completions.h"
#include "error-kind.h"
#include "unit-ast.h"
#include "units.h"
#include <emscripten/emscripten.h>
#include <emscripten/heap.h>
#include <algorithm>
#include <memory>
#include <map>
#include <sstream>
#include <set>
#include <vector>
#include <cstdlib>

namespace {
std::string quote(const std::string& s) {
    std::string r = "\"";
    const char hex[] = "0123456789abcdef";
    for (unsigned char c : s) {
        if (c == '"' || c == '\\') { r += '\\'; r += char(c); }
        else if (c < 32) { r += "\\u00"; r += hex[c >> 4]; r += hex[c & 15]; }
        else r += char(c);
    }
    return r + "\"";
}
std::string location(const Luau::Location& l);
std::string listed(const std::vector<std::string>& names) {
    std::string text;
    for (const auto& name : names) text += (text.empty() ? "" : ",") + quote(name);
    return "[" + text + "]";
}
std::string missedField(const SparkdownAnalysis::MissedField& field) {
    std::string owners;
    for (const auto& owner : field.owners) owners += (owners.empty() ? "" : ",") + std::string("{\"name\":") + quote(owner.name) + ",\"path\":" + listed(owner.path) + "}";
    return ",\"missed\":{\"key\":" + quote(field.key) + ",\"owners\":[" + owners + "]}";
}
std::string diagnostic(const Luau::TypeError& e, const std::string& missed = "") {
    std::string unknownName;
    if (auto symbol = Luau::get<Luau::UnknownSymbol>(e); symbol && symbol->context == Luau::UnknownSymbol::Binding)
        unknownName = ",\"unknownGlobal\":" + quote(symbol->name);
    return "{\"module\":" + quote(e.moduleName) + ",\"code\":" + std::to_string(e.code()) + ",\"kind\":" + quote(SparkdownAnalysis::errorKind(e)) +
        unknownName + missed + ",\"message\":" + quote(SparkdownAnalysis::withoutSeparateNames(Luau::toString(e))) + ",\"range\":" + location(e.location) + "}";
}
std::string undeclaredProperty(const std::string& module, const SparkdownAnalysis::UndeclaredProperty& e) {
    return "{\"module\":" + quote(module) + ",\"kind\":" + quote(e.written ? "CannotExtendTable" : "UnknownProperty") + ",\"type\":" + quote(e.level.type) +
        ",\"path\":" + listed(e.level.path) + (e.level.added.empty() ? "" : ",\"added\":" + listed(e.level.added)) + (e.level.kinds.empty() ? "" : ",\"kinds\":" + listed(e.level.kinds)) + ",\"key\":" + quote(e.key) + ",\"range\":" + location(e.location) + "}";
}
bool mayBeOutOfMemory(const Luau::ErrorVec& errors) {
    return std::any_of(errors.begin(), errors.end(), [](const Luau::TypeError& e) {
        auto runtime = Luau::get<Luau::UserDefinedTypeFunctionError>(e);
        return runtime && runtime->message.find("not enough memory") != std::string::npos;
    });
}
struct DefinitionFailure : std::runtime_error {
    std::string diagnostics;
    DefinitionFailure(const std::string& name, std::string diagnostics)
        : std::runtime_error("Invalid definition file: " + name), diagnostics(std::move(diagnostics)) {}
};
struct Files : Luau::FileResolver {
    std::map<std::string, std::string> sources;
    std::optional<Luau::SourceCode> readSource(const Luau::ModuleName& name) override {
        auto i = sources.find(name);
        return i == sources.end() ? std::nullopt : std::optional<Luau::SourceCode>{{i->second, Luau::SourceCode::Module}};
    }
    std::optional<Luau::ModuleInfo> resolveModule(const Luau::ModuleInfo* context, Luau::AstExpr* expr, const Luau::TypeCheckLimits&) override {
        if (auto s = expr->as<Luau::AstExprConstantString>()) {
            std::string name(s->value.data, s->value.size);
            if (context && name.compare(0, 2, "./") == 0) {
                auto slash = context->name.rfind('/');
                name = (slash == std::string::npos ? "" : context->name.substr(0, slash + 1)) + name.substr(2);
            }
            return Luau::ModuleInfo{name};
        }
        return std::nullopt;
    }
};
struct Config : Luau::ConfigResolver {
    Luau::Config value;
    const Luau::Config& getConfig(const Luau::ModuleName&, const Luau::TypeCheckLimits&) const override { return value; }
};
struct Project {
    Files files;
    Config config;
    std::map<std::string, std::string> definitions;
    std::vector<std::string> definitionOrder;
    std::unique_ptr<Luau::Frontend> frontend;
    std::optional<SparkdownAnalysis::SparkdownTypes> sparkdownTypes;
    SparkdownAnalysis::Units units;
    size_t checked = 0;
    Project(int mode) { config.value.mode = Luau::Mode(mode); }
    void reset() {
        Luau::FrontendOptions options;
        options.retainFullTypeGraphs = true;
        options.customModuleCheck = [this](const Luau::SourceModule&, const Luau::Module&) { ++checked; };
        units.forgetChecks();
        frontend = std::make_unique<Luau::Frontend>(Luau::SolverMode::New, &files, &config, options);
        Luau::unfreeze(frontend->globals.globalTypes);
        Luau::registerBuiltinGlobals(*frontend, frontend->globals);
        sparkdownTypes = SparkdownAnalysis::registerSparkdownTypes(frontend->globals);
        for (const auto& name : definitionOrder) {
            const auto& source = definitions.at(name);
            auto r = frontend->loadDefinitionFile(frontend->globals, frontend->globals.globalScope, source, name, false);
            if (!r.success) {
                std::string diagnostics = "[";
                bool first = true;
                if (r.module) for (const auto& e : r.module->errors) {
                    if (!first) diagnostics += ','; first = false;
                    auto copy = e; copy.moduleName = name; diagnostics += diagnostic(copy);
                }
                for (const auto& e : r.parseResult.errors) {
                    if (!first) diagnostics += ','; first = false;
                    diagnostics += diagnostic(Luau::TypeError(e.getLocation(), name, Luau::SyntaxError{e.getMessage()}));
                }
                throw DefinitionFailure(name, diagnostics + "]");
            }
        }
        Luau::freeze(frontend->globals.globalTypes);
    }
};
std::unique_ptr<Project> project;
std::string result;
template<class F> const char* guard(F fn) {
    try { result = fn(); }
    catch (const std::bad_alloc&) { project.reset(); result = "{\"status\":\"memory-limit\"}"; }
    catch (const Luau::TimeLimitError&) { project.reset(); result = "{\"status\":\"deadline\"}"; }
    catch (const DefinitionFailure& e) { project.reset(); result = "{\"status\":\"error\",\"message\":" + quote(e.what()) + ",\"diagnostics\":" + e.diagnostics + "}"; }
    catch (const std::exception& e) { project.reset(); result = "{\"status\":\"error\",\"message\":" + quote(e.what()) + "}"; }
    return result.c_str();
}
Project& get() { if (!project) throw std::runtime_error("Session requires reset"); return *project; }
std::string location(const Luau::Location& l) {
    return "{\"start\":{\"line\":" + std::to_string(l.begin.line) + ",\"column\":" + std::to_string(l.begin.column) +
        "},\"end\":{\"line\":" + std::to_string(l.end.line) + ",\"column\":" + std::to_string(l.end.column) + "}}";
}
struct TypeText { std::string text; bool truncated; };
TypeText typeText(Luau::TypeId type, size_t maxLength) {
    Luau::ToStringOptions options; options.maxTypeLength = maxLength; options.maxTableLength = 0;
    auto detailed = Luau::toStringDetailed(type, options);
    auto text = std::move(detailed.name);
    bool truncated = detailed.truncated || text.size() > maxLength;
    if (text.size() > maxLength) {
        size_t boundary = maxLength;
        while (boundary > 0 && (static_cast<unsigned char>(text[boundary]) & 0xc0) == 0x80) --boundary;
        text.resize(boundary);
    }
    return {std::move(text), truncated};
}
std::optional<Luau::TypeId> selectedType(const Luau::Module& module, const Luau::SourceModule& source, Luau::Position position) {
    if (auto local = Luau::findExprOrLocalAtPosition(source, position).getLocal())
        for (const auto& [range, scope] : module.scopes)
            if (auto binding = scope->bindings.find(Luau::Symbol(local)); binding != scope->bindings.end()) return binding->second.typeId;
    if (auto type = Luau::findTypeAtPosition(module, source, position)) return type;
    if (auto expression = Luau::findExprAtPosition(source, position))
        if (auto pack = module.astTypePacks.find(expression))
            if (auto type = Luau::first(*pack)) return type;
    if (auto binding = Luau::findBindingAtPosition(module, source, position)) return binding->typeId;
    return std::nullopt;
}
std::string selectedTypeText(const Luau::Module& module, const Luau::SourceModule& source, int line, int column, int maxLength) {
    auto type = selectedType(module, source, Luau::Position(line, column));
    if (!type) return "{\"status\":\"ok\",\"type\":null}";
    auto [text, truncated] = typeText(*type, size_t(maxLength));
    return "{\"status\":\"ok\",\"type\":" + quote(text) + ",\"truncated\":" + (truncated ? "true}" : "false}");
}
#pragma clang diagnostic push
#pragma clang diagnostic error "-Wswitch"
const char* nameOf(Luau::AutocompleteContext context) {
    using Context = Luau::AutocompleteContext;
    switch (context) {
    case Context::Unknown: return "unknown";
    case Context::Expression: return "expression";
    case Context::Statement: return "statement";
    case Context::Property: return "property";
    case Context::Type: return "type";
    case Context::Keyword: return "keyword";
    case Context::String: return "string";
    case Context::HotComment: return "hotComment";
    }
    throw std::logic_error("Unknown completion context");
}
const char* nameOf(Luau::AutocompleteEntryKind kind) {
    using Kind = Luau::AutocompleteEntryKind;
    switch (kind) {
    case Kind::Property: return "property";
    case Kind::Binding: return "binding";
    case Kind::Keyword: return "keyword";
    case Kind::String: return "string";
    case Kind::Type: return "type";
    case Kind::Module: return "module";
    case Kind::GeneratedFunction: return "generatedFunction";
    case Kind::RequirePath: return "requirePath";
    case Kind::HotComment: return "hotComment";
    }
    throw std::logic_error("Unknown completion kind");
}
const char* nameOf(Luau::TypeCorrectKind correct) {
    using Correct = Luau::TypeCorrectKind;
    switch (correct) {
    case Correct::None: return "none";
    case Correct::Correct: return "correct";
    case Correct::CorrectFunctionResult: return "correctFunctionResult";
    }
    throw std::logic_error("Unknown type correctness");
}
const char* nameOf(Luau::ParenthesesRecommendation parens) {
    using Parens = Luau::ParenthesesRecommendation;
    switch (parens) {
    case Parens::None: return "none";
    case Parens::CursorAfter: return "cursorAfter";
    case Parens::CursorInside: return "cursorInside";
    }
    throw std::logic_error("Unknown parentheses recommendation");
}
#pragma clang diagnostic pop
std::string completionsText(const Luau::AutocompleteResult& found, size_t maxLength) {
    std::map<std::string, const Luau::AutocompleteEntry*> entries;
    for (const auto& [name, entry] : found.entryMap) entries.emplace(name, &entry);
    std::string json = std::string("{\"status\":\"ok\",\"context\":\"") + nameOf(found.context) + "\",\"entries\":[";
    bool first = true;
    auto flag = [&](const char* name, bool value) { json += std::string(",\"") + name + "\":" + (value ? "true" : "false"); };
    for (const auto& [name, entry] : entries) {
        if (!first) json += ','; first = false;
        json += "{\"name\":" + quote(name) + ",\"kind\":\"" + nameOf(entry->kind) + "\"";
        TypeText type{"", false};
        if (entry->type) type = typeText(*entry->type, maxLength);
        bool typed = entry->type && !SparkdownAnalysis::namesUnfinishedType(type.text);
        json += ",\"type\":" + (typed ? quote(type.text) : std::string("null"));
        flag("truncated", typed && type.truncated);
        json += std::string(",\"typeCorrect\":\"") + nameOf(entry->typeCorrect) + "\",\"parens\":\"" + nameOf(entry->parens) + "\"";
        flag("wrongIndexType", entry->wrongIndexType);
        flag("indexedWithSelf", entry->indexedWithSelf);
        flag("deprecated", entry->deprecated);
        flag("replaceDotWithColon", entry->replaceDotWithColon);
        if (entry->insertText) json += ",\"insertText\":" + quote(*entry->insertText);
        json += '}';
    }
    return json + "]}";
}
std::pair<Luau::ModulePtr, const Luau::SourceModule*> checkedModule(const char* name) {
    auto& p = get();
    auto module = p.frontend->moduleResolver.getModule(name);
    auto source = p.frontend->getSourceModule(name);
    if (!module || !source || p.frontend->isDirty(name)) throw std::runtime_error("Module requires check before query");
    return {std::move(module), source};
}
}
extern "C" {
EMSCRIPTEN_KEEPALIVE const char* analysis_create(int mode, int heap) {
    return guard([&] {
        // Each factory instance owns its own FValue lists. Never toggle shared host globals.
        for (auto f = Luau::FValue<bool>::list; f; f = f->next)
            if (std::string(f->name).compare(0, 4, "Luau") == 0) f->value = true;
        for (auto f = Luau::FValue<int>::list; f; f = f->next)
            if (std::string(f->name) == "DebugLuauTypeFunctionRuntimeHeapLimit") f->value = heap;
        project = std::make_unique<Project>(mode); project->reset();
        return std::string("{\"status\":\"ok\",\"abi\":2}");
    });
}
EMSCRIPTEN_KEEPALIVE const char* analysis_set(const char* name, const char* source, int remove) {
    return guard([&] {
        auto& p = get();
        auto old = p.files.sources.find(name);
        bool changed = remove ? old != p.files.sources.end() : old == p.files.sources.end() || old->second != source;
        if (changed) {
            // Missing source nodes have no reverse edges in Frontend. Retained importers
            // still record the missing name and must be invalidated when it appears.
            if (!remove && old == p.files.sources.end())
                for (const auto& [module, node] : p.frontend->sourceNodes)
                    if (node->requireSet.contains(name)) p.frontend->markDirty(module);
            if (remove) {
                // Invalidate dependents before releasing ASTs, type graphs and traces.
                // Dirtying alone retains deleted modules indefinitely.
                p.frontend->clearModules({name});
                p.files.sources.erase(name);
            } else {
                p.frontend->markDirty(name);
                p.files.sources[name] = source;
            }
        }
        return std::string("{\"status\":\"ok\",\"changed\":") + (changed ? "true}" : "false}");
    });
}
EMSCRIPTEN_KEEPALIVE const char* analysis_definition(const char* name, const char* source, int remove) {
    return guard([&] {
        auto& p = get();
        if (remove) {
            p.definitions.erase(name);
            p.definitionOrder.erase(std::remove(p.definitionOrder.begin(), p.definitionOrder.end(), name), p.definitionOrder.end());
        } else {
            if (!p.definitions.count(name)) p.definitionOrder.push_back(name);
            p.definitions[name] = source;
        }
        return std::string("{\"status\":\"ok\"}");
    });
}
EMSCRIPTEN_KEEPALIVE const char* analysis_commit_definitions() {
    return guard([&] { get().reset(); return std::string("{\"status\":\"ok\"}"); });
}
EMSCRIPTEN_KEEPALIVE const char* analysis_check(const char* name, double seconds) {
    return guard([&] {
        auto& p = get();
        if (!p.files.sources.count(name)) throw std::runtime_error("Missing root module");
        auto options = p.frontend->options;
        options.moduleTimeLimitSec = seconds;
        p.checked = 0;
        double start = emscripten_get_now();
        auto r = p.frontend->check(name, options);
        double checkingMs = emscripten_get_now() - start;
        double encodingStart = emscripten_get_now();
        if (!r.timeoutHits.empty()) { project.reset(); return std::string("{\"status\":\"deadline\"}"); }
        std::set<std::string> reachable;
        std::vector<std::string> queue{name};
        while (!queue.empty()) {
            auto current = queue.back(); queue.pop_back();
            if (!reachable.insert(current).second) continue;
            auto node = p.frontend->sourceNodes.find(current);
            auto module = p.frontend->moduleResolver.getModule(current);
            if (module) for (auto& e : module->errors) if (e.moduleName.empty()) e.moduleName = current;
            if (module && module->cancelled) throw std::runtime_error("Module check was cancelled");
            if (module && module->timeout) { project.reset(); return std::string("{\"status\":\"deadline\"}"); }
            if (node != p.frontend->sourceNodes.end()) for (const auto& dependency : node->second->requireSet) queue.push_back(dependency);
        }
        // check() reports only newly checked modules. The public replacement
        // snapshot must also include errors retained by cached dependencies.
        auto complete = p.frontend->getCheckResult(name, true);
        if (!complete) throw std::runtime_error("Module check did not produce a complete result");
        if (!complete->timeoutHits.empty()) { project.reset(); return std::string("{\"status\":\"deadline\"}"); }
        r.errors = std::move(complete->errors);
        std::string json = "{\"status\":\"ok\",\"checkedModules\":" + std::to_string(p.checked) + ",\"diagnostics\":[";
        bool first = true;
        for (const auto& e : r.errors) {
            if (!first) json += ','; first = false;
            json += diagnostic(e);
        }
        json += "],\"modules\":["; first = true;
        for (const auto& module : reachable) {
            if (!p.files.sources.count(module)) continue;
            if (!first) json += ','; first = false; json += quote(module);
        }
        bool ambiguousMemoryError = mayBeOutOfMemory(r.errors);
        json += "],\"nativeCheckingMs\":" + std::to_string(checkingMs) + ",\"nativeEncodingMs\":" + std::to_string(emscripten_get_now() - encodingStart) + "}";
        if (ambiguousMemoryError) { json.replace(json.find("\"ok\""), 4, "\"error\""); project.reset(); }
        return json;
    });
}
EMSCRIPTEN_KEEPALIVE const char* analysis_query(const char* name, int line, int column, int maxLength) {
    return guard([&] {
        auto [module, source] = checkedModule(name);
        return selectedTypeText(*module, *source, line, column, maxLength);
    });
}
EMSCRIPTEN_KEEPALIVE const char* analysis_query_completions(const char* name, int line, int column, int maxLength) {
    return guard([&] {
        auto [module, source] = checkedModule(name);
        Luau::TypeArena arena;
        return completionsText(SparkdownAnalysis::completionsAt(module, *source, *get().frontend, arena, Luau::Position(line, column)), size_t(maxLength));
    });
}
EMSCRIPTEN_KEEPALIVE const char* analysis_unit_source(const char* name, const char* moduleName, const std::uint8_t* ast, unsigned size) {
    return guard([&] {
        get().units.setSource(name, SparkdownAnalysis::decodeUnitAst(ast, size, moduleName));
        return std::string("{\"status\":\"ok\"}");
    });
}
EMSCRIPTEN_KEEPALIVE const char* analysis_unit_context(const char* name, int mode, const char* prelude, int onlyDefinitions) {
    return guard([&] {
        get().units.setContext(name, Luau::Mode(mode), prelude, onlyDefinitions != 0);
        return std::string("{\"status\":\"ok\"}");
    });
}
EMSCRIPTEN_KEEPALIVE const char* analysis_unit_remove(const char* name) {
    return guard([&] {
        get().units.remove(name);
        return std::string("{\"status\":\"ok\"}");
    });
}
EMSCRIPTEN_KEEPALIVE const char* analysis_program_names(const char* values, const char* onlyTypes) {
    return guard([&] {
        auto namesIn = [](const char* lines) {
            std::set<std::string> names;
            std::istringstream input(lines);
            for (std::string name; std::getline(input, name);) if (!name.empty()) names.insert(name);
            return names;
        };
        get().units.setProgramNames({namesIn(values), namesIn(onlyTypes)});
        return std::string("{\"status\":\"ok\"}");
    });
}
EMSCRIPTEN_KEEPALIVE const char* analysis_definition_shape(const char* type, const char* shape) {
    return guard([&] {
        get().units.setDefinitionShape(type, shape);
        return std::string("{\"status\":\"ok\"}");
    });
}
EMSCRIPTEN_KEEPALIVE const char* analysis_check_units(double seconds) {
    return guard([&] {
        auto& p = get();
        size_t parsed = p.frontend->stats.files;
        double encodingMs = 0;
        bool outOfMemory = false;
        std::string lists;
        double start = emscripten_get_now();
        auto counts = p.units.check(*p.frontend, *p.sparkdownTypes, seconds, [&](const std::string& name, const SparkdownAnalysis::Unit& unit) {
            double encodingStart = emscripten_get_now();
            if (!lists.empty()) lists += ',';
            if (!unit.module) {
                lists += "{\"unit\":" + quote(name) + ",\"diagnostics\":[],\"undeclared\":[],\"unchecked\":{"
                    + (unit.failure ? "\"failure\":" + quote(*unit.failure) : std::string()) + "}}";
                encodingMs += emscripten_get_now() - encodingStart;
                return;
            }
            const Luau::Module& module = *unit.module;
            lists += "{\"unit\":" + quote(name) + ",\"diagnostics\":[";
            bool first = true;
            for (const auto& e : module.errors) {
                if (!first) lists += ',';
                first = false;
                auto missed = unit.missed.find(&e);
                lists += diagnostic(e, missed == unit.missed.end() ? std::string() : missedField(missed->second));
            }
            lists += "],\"undeclared\":[";
            first = true;
            for (const auto& e : unit.undeclared) { if (!first) lists += ','; first = false; lists += undeclaredProperty(unit.source->name, e); }
            lists += "]}";
            outOfMemory = outOfMemory || mayBeOutOfMemory(module.errors);
            encodingMs += emscripten_get_now() - encodingStart;
        });
        double totalMs = emscripten_get_now() - start;
        std::string json = std::string("{\"status\":\"") + (outOfMemory ? "error" : "ok") + "\",\"units\":[" + lists + "],\"checkedUnits\":" + std::to_string(counts.checked)
            + ",\"reusedUnits\":" + std::to_string(p.units.size() - counts.checked - counts.skipped) + ",\"parsedModules\":" + std::to_string(p.frontend->stats.files - parsed)
            + ",\"nativeCheckingMs\":" + std::to_string(totalMs - encodingMs) + ",\"nativeEncodingMs\":" + std::to_string(encodingMs) + "}";
        if (outOfMemory) project.reset();
        return json;
    });
}
EMSCRIPTEN_KEEPALIVE const char* analysis_query_unit(const char* name, int line, int column, int maxLength) {
    return guard([&] {
        const auto& unit = get().units.checked(name);
        std::string selected = selectedTypeText(*unit.module, *unit.source, line, column, maxLength);
        return SparkdownAnalysis::namesUnfinishedType(selected) ? std::string("{\"status\":\"ok\",\"type\":null}") : selected;
    });
}
EMSCRIPTEN_KEEPALIVE const char* analysis_query_unit_completions(
    const char* name, int line, int column, int beforeLine, int beforeColumn, int afterLine, int afterColumn, int maxLength) {
    return guard([&] {
        auto& p = get();
        Luau::TypeArena arena;
        SparkdownAnalysis::Cursor cursor{Luau::Position(line, column), Luau::Position(beforeLine, beforeColumn), std::nullopt};
        if (afterLine >= 0) cursor.tokenAfter = Luau::Position(afterLine, afterColumn);
        return completionsText(SparkdownAnalysis::completionsAt(p.units.checked(name), *p.frontend, arena, cursor), size_t(maxLength));
    });
}
EMSCRIPTEN_KEEPALIVE void analysis_dispose() { project.reset(); result.clear(); }
EMSCRIPTEN_KEEPALIVE unsigned analysis_memory_bytes() { return emscripten_get_heap_size(); }
EMSCRIPTEN_KEEPALIVE void* analysis_allocate(unsigned bytes) { return std::malloc(bytes); }
EMSCRIPTEN_KEEPALIVE void analysis_free(void* buffer) { std::free(buffer); }
}
