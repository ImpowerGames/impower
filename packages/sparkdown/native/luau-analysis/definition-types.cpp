#include "definition-types.h"
#include "unit-ast.h"
#include "Luau/Ast.h"
#include "Luau/Error.h"
#include "Luau/TypePack.h"
#include <algorithm>
#include <functional>
#include <iterator>
#include <sstream>
#include <stdexcept>
#include <tuple>
#include <utility>

namespace SparkdownAnalysis {

using namespace Luau;

namespace {

constexpr const char* kItem = "0";
constexpr const char* kDefaults = "$default";
constexpr const char* kOpen = "...";
constexpr char kNextType = '\x01';
constexpr char kNextPart = '\x02';

std::vector<std::string> split(const std::string& text, char separator) {
    std::vector<std::string> parts;
    std::istringstream input(text);
    for (std::string part; std::getline(input, part, separator);) parts.push_back(std::move(part));
    return parts;
}

struct ShapeReader {
    std::istringstream lines;
    std::set<std::string>& documents;

    std::string typeIn(const std::string& written) {
        for (const std::string& part : split(written, kNextType))
            if (part[0] == 'a') documents.insert(part.substr(1, part.find(kNextPart) - 1));
        return written;
    }
    std::unique_ptr<ShapeLevel> inner() { return std::make_unique<ShapeLevel>(level()); }
    ShapeLevel level() {
        ShapeLevel read;
        std::string type;
        for (std::string line; std::getline(lines, line);) {
            if (line.empty()) throw std::runtime_error("Empty definition shape line");
            std::string key = line.substr(1);
            switch (line[0]) {
            case 'T': type = typeIn(key); break;
            case 'P': read.leaves[key] = std::exchange(type, {}); break;
            case 'N': {
                std::string written = std::exchange(type, {});
                read.inner.emplace(key, level()).first->second.type = std::move(written);
                break;
            }
            case 'K': read.keyed = true; [[fallthrough]];
            case 'I': read.items = inner(); break;
            case 'D': read.made = inner(); break;
            case 'O':
                read.open = true;
                if (!key.empty()) read.openType = typeIn(key);
                break;
            case 'E': return read;
            default: throw std::runtime_error("Unknown definition shape line");
            }
        }
        throw std::runtime_error("Unfinished definition shape");
    }
};

bool sameShape(const ShapeLevel& left, const ShapeLevel& right) {
    if (left.type != right.type || left.leaves != right.leaves || left.keyed != right.keyed || left.open != right.open || left.openType != right.openType || !left.items != !right.items || left.inner.size() != right.inner.size()) return false;
    if (left.items && !sameShape(*left.items, *right.items)) return false;
    return std::equal(left.inner.begin(), left.inner.end(), right.inner.begin(), [](const auto& a, const auto& b) { return a.first == b.first && sameShape(a.second, b.second); });
}

enum class Use { Read, Write, Value };

struct TableBuilder {
    using Annotation = std::function<std::optional<TypeId>(const std::string&, const std::string&)>;
    using PathTypes = std::map<std::string, TypeId>;
    DefinitionTables& tables;
    const BuiltinTypes& builtins;
    TypeId storyText;
    DefinitionLevel at;
    Annotation annotation;
    PathTypes writes;

    template<class Build> auto within(const std::string& segment, Build build) {
        at.path.push_back(segment);
        auto type = build();
        at.path.pop_back();
        return type;
    }
    std::string pathInside() const {
        std::string text;
        for (std::size_t i = 1; i < at.path.size(); ++i) text += (i > 1 ? std::string(1, kNextPart) : "") + at.path[i];
        return text;
    }
    std::string name() const {
        std::string text = at.type;
        for (std::size_t i = 1; i < at.path.size(); ++i) text += at.path[i] == kItem ? "[1]" : "." + at.path[i];
        return text;
    }

    TypeId add(TableType table, const std::string& name) {
        table.state = TableState::Sealed;
        if (!name.empty()) table.name = name;
        TypeId type = tables.arena.addType(std::move(table));
        persist(type);
        return type;
    }
    TypeId unionOf(const std::vector<TypeId>& options) {
        std::vector<TypeId> distinct;
        for (TypeId option : options) {
            if (get<AnyType>(follow(option))) return builtins.anyType;
            if (std::find(distinct.begin(), distinct.end(), option) == distinct.end()) distinct.push_back(option);
        }
        if (distinct.size() == 1) return distinct[0];
        TypeId type = tables.arena.addType(UnionType{std::move(distinct)});
        persist(type);
        return type;
    }

    TypeId scalar(char code, Use use) {
        switch (code) {
        case 'n': return builtins.numberType;
        case 'b': return builtins.booleanType;
        case 't': return storyText;
        case 's': return use == Use::Write ? unionOf({builtins.stringType, storyText}) : builtins.stringType;
        case 'x': return builtins.anyType;
        default: throw std::runtime_error("Unknown definition property type");
        }
    }
    TypeId annotated(const std::string& place) {
        std::size_t end = place.find(kNextPart);
        auto found = annotation(place.substr(0, end), place.substr(end + 1));
        return found.value_or(builtins.anyType);
    }
    TypeId listOf(const std::string& codes) {
        std::vector<TypeId> items;
        for (char code : codes) items.push_back(scalar(code, Use::Read));
        TableType list;
        list.indexer = TableIndexer{builtins.numberType, unionOf(items)};
        return add(std::move(list), "");
    }
    TypeId typed(const std::string& written, Use use) {
        std::vector<TypeId> options;
        for (const std::string& part : split(written, kNextType)) {
            const std::string rest = part.substr(1);
            switch (part[0]) {
            case '?':
                if (use != Use::Read) options.push_back(builtins.nilType);
                break;
            case 'a': options.push_back(annotated(rest)); break;
            case 'l': options.push_back(listOf(rest)); break;
            case 'r':
                if (use == Use::Read) return builtins.anyType;
                options.push_back(add(TableType{}, rest));
                options.push_back(builtins.stringType);
                break;
            default: options.push_back(scalar(part[0], use));
            }
        }
        return options.empty() ? builtins.anyType : unionOf(options);
    }

    TypeId given(const ShapeLevel& level) {
        if (!level.type.empty()) return typed(level.type, Use::Value);
        auto optional = [&](TypeId type) { return Property::readonly(unionOf({type, builtins.nilType})); };
        TableType table;
        for (const auto& [key, type] : level.leaves) table.props[key] = optional(typed(type, Use::Value));
        for (const auto& [key, inner] : level.inner) table.props[key] = optional(within(key, [&, &inner = inner] { return given(inner); }));
        if (level.items && !level.open)
            table.indexer = TableIndexer{level.keyed ? builtins.anyType : builtins.numberType, within(kItem, [&] { return given(*level.items); }), true};
        return add(std::move(table), name());
    }
    PathTypes valuesOf(const ShapeLevel& level) {
        PathTypes found;
        addValues(level, found);
        return found;
    }
    void addValues(const ShapeLevel& level, PathTypes& found) {
        auto addLevel = [&](const std::string& key, const ShapeLevel& inner) {
            within(key, [&] {
                if (inner.type.empty()) addValues(inner, found);
                return found.emplace(pathInside(), given(inner)).second;
            });
        };
        auto addType = [&](const std::string& key, const std::string& type) {
            within(key, [&] { return found.emplace(pathInside(), typed(type, Use::Value)).second; });
        };
        for (const auto& [key, type] : level.leaves) addType(key, type);
        if (!level.openType.empty()) addType(kOpen, level.openType);
        for (const auto& [key, inner] : level.inner) addLevel(key, inner);
        if (level.items) addLevel(kItem, *level.items);
    }
    TypeId lookup(const PathTypes& types) {
        TableType table;
        for (const auto& [key, type] : types) table.props[key] = Property::readonly(type);
        table.indexer = TableIndexer{builtins.stringType, builtins.anyType};
        return add(std::move(table), "");
    }

    TypeId writeOf(const std::string& key) {
        return within(key, [&] {
            auto found = writes.find(pathInside());
            return found == writes.end() ? builtins.anyType : found->second;
        });
    }
    TypeId tableOf(const ShapeLevel& level, bool isTyped) {
        TypeId any = builtins.anyType;
        TableType table;
        table.state = TableState::Sealed;
        for (const auto& [key, type] : level.leaves) table.props[key] = isTyped ? Property::rw(typed(type, Use::Read), typed(type, Use::Write)) : Property::rw(any, any);
        for (const auto& [key, inner] : level.inner) {
            const bool isAnnotated = !inner.type.empty() && inner.type[0] == 'a';
            if (isTyped ? !inner.type.empty() : isAnnotated) table.props[key] = isTyped ? Property::rw(typed(inner.type, Use::Read), typed(inner.type, Use::Write)) : Property::rw(any, any);
            else table.props[key] = Property::rw(within(key, [&, &inner = inner] { return tableOf(inner, isTyped); }), isTyped ? writeOf(key) : any);
        }
        std::optional<TypeId> item;
        if (level.items) item = within(kItem, [&] { return tableOf(*level.items, isTyped); });
        if (item && level.open) table.indexer = TableIndexer{any, any};
        else if (item) table.indexer = TableIndexer{level.keyed ? any : builtins.numberType, *item};
        else if (level.open) table.indexer = TableIndexer{builtins.stringType, isTyped ? typed(level.openType, Use::Read) : any};
        if (isTyped) table.name = name();
        TypeId type = tables.arena.addType(std::move(table));
        tables.levels.emplace(type, at);
        return type;
    }

    void withoutTypes(const ShapeLevel& root) {
        auto made = [&](const std::string& name, const ShapeLevel& level) {
            TypeId type = within(name, [&] { return tableOf(level, false); });
            getMutable<TableType>(type)->props[kMakeName] = Property::readonly(type);
            return type;
        };
        TableType table;
        if (root.made) tables.made = made(kDefaults, *root.made);
        for (const auto& [key, inner] : root.inner) table.props[key] = Property::rw(made(key, inner), builtins.anyType);
        finish(root, std::move(table));
    }
    void withTypes(const ShapeLevel& root) {
        PathTypes values;
        if (root.made) {
            writes = within(kDefaults, [&] { return valuesOf(*root.made); });
            values.emplace(kDefaults, lookup(writes));
            tables.made = within(kDefaults, [&] { return tableOf(*root.made, true); });
        }
        TableType table;
        for (const auto& [key, inner] : root.inner) {
            const bool addsNothing = root.made && sameShape(inner, *root.made);
            if (addsNothing) {
                table.props[key] = Property::rw(*tables.made, builtins.anyType);
                continue;
            }
            writes = within(key, [&, &inner = inner] { return valuesOf(inner); });
            values.emplace(key, lookup(writes));
            table.props[key] = Property::rw(within(key, [&, &inner = inner] { return tableOf(inner, true); }), builtins.anyType);
        }
        table.props[kValueName] = Property::readonly(lookup(values));
        table.name = "typeof(" + at.type + ")";
        finish(root, std::move(table));
    }
    void finish(const ShapeLevel& root, TableType table) {
        table.state = TableState::Sealed;
        if (root.open) table.indexer = TableIndexer{builtins.stringType, builtins.anyType};
        if (tables.made) table.props[kMakeName] = Property::readonly(*tables.made);
        tables.table = tables.arena.addType(std::move(table));
        persist(tables.table);
    }
};

struct IndexedKeys : AstVisitor {
    using Place = std::tuple<unsigned, unsigned, unsigned, unsigned>;
    struct Site {
        Location key;
        AstExpr* holder = nullptr;
        bool written = false;
    };
    std::map<Place, Site> sites;

    static Place placeOf(const Location& at) { return {at.begin.line, at.begin.column, at.end.line, at.end.column}; }
    void read(AstExpr* node, const Location& key, AstExpr* holder) {
        Site& site = sites[placeOf(node->location)];
        site.key = key;
        site.holder = holder;
    }
    void write(AstExpr* target) {
        if (target->is<AstExprIndexName>() || target->is<AstExprIndexExpr>()) sites[placeOf(target->location)].written = true;
    }
    bool visit(AstExprIndexName* node) override {
        if (node->index == kMakeName) return true;
        read(node, node->indexLocation, node->expr);
        return true;
    }
    bool visit(AstExprIndexExpr* node) override {
        read(node, node->index->location, node->expr);
        return true;
    }
    bool visit(AstStatAssign* node) override {
        for (AstExpr* target : node->vars) write(target);
        return true;
    }
    bool visit(AstStatCompoundAssign* node) override {
        write(node->var);
        return true;
    }
    bool visit(AstStatFunction* node) override {
        write(node->name);
        return true;
    }
};

std::vector<TypeId> optionsOf(TypeId type) {
    type = follow(type);
    auto options = get<UnionType>(type);
    return options ? std::vector<TypeId>(begin(options), end(options)) : std::vector<TypeId>{type};
}

bool mayHaveKey(TypeId type, const std::string& key) {
    if (get<PrimitiveType>(type)) return false;
    auto table = get<TableType>(type);
    return !table || table->indexer || table->props.count(key);
}

struct OtherValues : KnownValues {
    const DefinitionTypes& definitions;
    const Module& module;
    const AstArray<AstStat*> statements;
    struct Given {
        TypeId value;
        const AstStat* function;
    };
    std::multimap<const DefinitionLevel*, Given> found;

    OtherValues(const DefinitionTypes& definitions, const Module& module, const SourceModule& source)
        : definitions(definitions), module(module), statements(source.root->body) {
        for (const TypeError& error : module.errors) {
            if (auto mismatch = get<TypeMismatch>(error)) add(mismatch->wantedType, mismatch->givenType, error.location);
            else if (auto packs = get<TypePackMismatch>(error)) {
                auto given = begin(packs->givenTp);
                for (auto wanted = begin(packs->wantedTp); wanted != end(packs->wantedTp) && given != end(packs->givenTp); ++wanted, ++given) add(*wanted, *given, error.location);
            }
        }
    }
    static bool isFunction(AstStat* statement) { return statement->is<AstStatFunction>() || statement->is<AstStatLocalFunction>(); }
    const AstStat* functionAt(const Location& where) const {
        for (AstStat* statement : statements)
            if (isFunction(statement) && statement->location.contains(where.begin)) return statement;
        AstStat* last = statements.size ? statements.data[statements.size - 1] : nullptr;
        return last && isFunction(last) && last->location.end <= where.begin ? last : nullptr;
    }
    void add(TypeId wanted, TypeId given, const Location& where) {
        for (TypeId holder : optionsOf(wanted))
            if (const DefinitionLevel* level = definitions.levelOf(holder))
                for (TypeId value : optionsOf(given)) found.emplace(level, Given{value, functionAt(where)});
    }
    bool visit(AstStatAssign* node) override {
        for (std::size_t i = 0; i < node->vars.size && i < node->values.size; ++i) {
            const TypeId* wanted = module.astTypes.find(node->vars.data[i]);
            const TypeId* given = module.astTypes.find(node->values.data[i]);
            if (wanted && given) add(*wanted, *given, node->location);
        }
        return KnownValues::visit(node);
    }
    bool isDefinition(AstExprIndexName* expr) const override {
        const TypeId* type = module.astTypes.find(expr);
        const DefinitionLevel* level = type ? definitions.levelOf(*type) : nullptr;
        return level && level->path.size() == 1;
    }
    bool mayBeIn(AstExpr* holder) const {
        return !isKnown(holder);
    }
    bool haveKey(const DefinitionLevel* level, const std::string& key, const Location& where) const {
        auto [value, last] = found.equal_range(level);
        const AstStat* function = functionAt(where);
        return std::any_of(value, last, [&](const auto& entry) { return entry.second.function == function && mayHaveKey(entry.second.value, key); });
    }
};

struct MissedKey {
    TypeId table;
    std::string key;
};

std::optional<MissedKey> missedKey(const TypeError& error) {
    if (auto unknown = get<UnknownProperty>(error)) return MissedKey{unknown->table, unknown->key};
    if (auto unknown = get<UnknownPropButFoundLikeProp>(error)) return MissedKey{unknown->table, unknown->key};
    if (auto unknown = get<CannotExtendTable>(error); unknown && unknown->context == CannotExtendTable::Property)
        return MissedKey{unknown->tableType, unknown->prop};
    return std::nullopt;
}

}

bool DefinitionTypes::setShape(const std::string& type, const std::string& shape) {
    auto found = kinds.find(type);
    if (found == kinds.end() ? shape.empty() : found->second.text == shape) return false;
    if (found != kinds.end()) kinds.erase(found);
    if (shape.empty()) return true;
    Kind kind;
    kind.text = shape;
    kind.shape = ShapeReader{std::istringstream(shape), kind.documents}.level();
    kinds.emplace(type, std::move(kind));
    return true;
}

std::set<std::string> DefinitionTypes::kindsAnnotatedIn(const std::set<std::string>& documents) const {
    std::set<std::string> found;
    for (const auto& [name, kind] : kinds)
        if (std::any_of(kind.documents.begin(), kind.documents.end(), [&](const std::string& document) { return documents.count(document) != 0; })) found.insert(name);
    return found;
}

AnnotationInputs DefinitionTypes::Kind::inputs(const AnnotationTypes& written) const {
    AnnotationInputs given;
    for (const std::string& document : documents) {
        auto found = written.find(document);
        given.push_back(found == written.end() ? nullptr : found->second);
    }
    return given;
}

AnnotationInputs DefinitionTypes::inputsOf(const std::set<std::string>& mentions, const AnnotationTypes& written) const {
    AnnotationInputs all;
    for (const std::string& name : mentions) {
        auto kind = kinds.find(name);
        if (kind == kinds.end()) continue;
        AnnotationInputs given = kind->second.inputs(written);
        all.insert(all.end(), given.begin(), given.end());
    }
    return all;
}

void DefinitionTypes::keepTablesOf(const std::vector<AnnotationTypes>& passes) {
    for (auto& [name, kind] : kinds) {
        std::set<AnnotationInputs> used{kind.inputs({})};
        for (const AnnotationTypes& pass : passes) used.insert(kind.inputs(pass));
        for (auto tables = kind.typed.begin(); tables != kind.typed.end();) tables = used.count(tables->first) ? std::next(tables) : kind.typed.erase(tables);
    }
}

void DefinitionTypes::forgetTypes() {
    arenas.clear();
    for (auto& [type, kind] : kinds) {
        kind.untyped = nullptr;
        kind.typed.clear();
    }
}

std::shared_ptr<DefinitionTables> DefinitionTypes::tablesOf(const std::string& name, Kind& kind, const AnnotationTypes* written, const BuiltinTypes& builtins, TypeId storyText) {
    AnnotationInputs given = written ? kind.inputs(*written) : AnnotationInputs{};
    std::shared_ptr<DefinitionTables>& tables = written ? kind.typed[given] : kind.untyped;
    if (tables) return tables;
    tables = std::make_shared<DefinitionTables>();
    tables->annotations = std::move(given);
    auto annotation = [&](const std::string& document, const std::string& text) -> std::optional<TypeId> {
        auto found = written->find(document);
        if (found == written->end()) return std::nullopt;
        auto local = found->second->values.find(kAnnotationMark + text);
        return local == found->second->values.end() ? std::nullopt : std::optional<TypeId>(local->second.typeId);
    };
    TableBuilder builder{*tables, builtins, storyText, {name, {}}, annotation, {}};
    if (!written) builder.withoutTypes(kind.shape);
    else {
        tables->typed = true;
        builder.withTypes(kind.shape);
    }
    for (auto arena = arenas.begin(); arena != arenas.end();) arena = arena->second.expired() ? arenas.erase(arena) : std::next(arena);
    arenas[&tables->arena] = tables;
    return tables;
}

std::optional<DefinitionScope> DefinitionTypes::scopeFor(const AnnotationTypes* written, const std::set<std::string>& mentions, const ScopePtr& visible, const ScopePtr& program,
    AstNameTable& names, const BuiltinTypes& builtins, TypeId storyText) {
    std::optional<DefinitionScope> found;
    for (const std::string& name : mentions) {
        auto kind = kinds.find(name);
        if (kind == kinds.end()) continue;
        Symbol symbol(names.getOrAdd(name.c_str()));
        if (!program->bindings.count(symbol) || (visible != program && visible->bindings.count(symbol))) continue;
        auto tables = tablesOf(name, kind->second, written, builtins, storyText);
        if (!found) {
            found.emplace(DefinitionScope{std::make_shared<Scope>(visible), {}, {}});
            found->scope->builtinTypeNames = visible->builtinTypeNames;
        }
        found->scope->bindings[symbol] = Binding{tables->table, Location()};
        if (tables->made && program->privateTypeBindings.count(name)) found->scope->privateTypeBindings[name] = TypeFun{*tables->made};
        found->tables.push_back(std::move(tables));
        found->kinds.insert(name);
    }
    return found;
}

void DefinitionTypes::dropPropertyErrors(Module& module) const {
    auto isReportedApart = [&](const TypeError& error) {
        auto missed = missedKey(error);
        return missed && (missed->key == kMakeName || missed->key == kValueName || levelOf(missed->table, true));
    };
    module.errors.erase(std::remove_if(module.errors.begin(), module.errors.end(), isReportedApart), module.errors.end());
}

const DefinitionLevel* DefinitionTypes::levelOf(TypeId type, bool typed) const {
    type = follow(type);
    if (auto parts = get<IntersectionType>(type)) {
        for (TypeId part : parts->parts)
            if (auto level = levelOf(part, typed)) return level;
        return nullptr;
    }
    auto arena = arenas.find(type->owningArena);
    auto tables = arena == arenas.end() ? nullptr : arena->second.lock();
    if (!tables || tables->typed != typed) return nullptr;
    auto found = tables->levels.find(type);
    return found == tables->levels.end() ? nullptr : &found->second;
}

std::vector<UndeclaredProperty> DefinitionTypes::undeclaredIn(const Module& module, const SourceModule& source) const {
    std::map<IndexedKeys::Place, UndeclaredProperty> found;
    std::optional<IndexedKeys> indexed;
    std::optional<OtherValues> others;
    for (const TypeError& error : module.errors) {
        auto missed = missedKey(error);
        const DefinitionLevel* level = missed ? levelOf(missed->table) : nullptr;
        if (!level) continue;
        if (!indexed) {
            source.root->visit(&indexed.emplace());
            source.root->visit(&others.emplace(*this, module, source));
        }
        auto site = indexed->sites.find(IndexedKeys::placeOf(error.location));
        if (site == indexed->sites.end()) continue;
        if (others->haveKey(level, missed->key, error.location) && others->mayBeIn(site->second.holder)) continue;
        const Location& at = site->second.key;
        found.emplace(IndexedKeys::placeOf(at), UndeclaredProperty{at, *level, missed->key, site->second.written});
    }
    std::vector<UndeclaredProperty> undeclared;
    for (auto& [place, property] : found) undeclared.push_back(std::move(property));
    return undeclared;
}

}
