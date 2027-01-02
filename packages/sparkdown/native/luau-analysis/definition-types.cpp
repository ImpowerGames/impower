#include "definition-types.h"
#include "unit-ast.h"
#include "Luau/Ast.h"
#include "Luau/Error.h"
#include "Luau/Lexer.h"
#include "Luau/ToString.h"
#include "Luau/TypePack.h"
#include "Luau/TypeUtils.h"
#include "Luau/VisitType.h"
#include <algorithm>
#include <deque>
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
constexpr const char* kOpen = "...";
constexpr const char* kTableGiven = "\x01table";
constexpr const char* kListGiven = "\x01list";
constexpr const char* kWhole = "\x01whole";
constexpr const char* kHeld = "\x01held";
constexpr const char* kInPlace = "\x01inPlace";
constexpr const char* kSomeValue = "x";
constexpr const char* kNotNilShown = "`~nil`";
constexpr char kNextType = '\x01';
constexpr char kNextPart = '\x02';
constexpr char kNextHeld = '\x03';
constexpr char kHeldAt = '\x04';
const std::string kLevelMark = "\x01level ";
const std::string kDeclaredMark = "\x01new";
const std::string kElsewhereMark = "\x01other ";
const std::string kPlaceMark = "\x01place ";
const std::string kItemMark = "\x01item";
const std::set<std::string> kTableMethods = {"at", "clone", "concat", "difference", "every", "find", "insert", "intersection", "ipairs", "keys", "len", "max", "min", "pairs", "random", "remove", "reverse", "some", "sort", "sortby", "sub", "union", "values"};

std::vector<std::string> split(const std::string& text, char separator) {
    std::vector<std::string> parts;
    std::istringstream input(text);
    for (std::string part; std::getline(input, part, separator);) parts.push_back(std::move(part));
    return parts;
}

std::vector<std::string> keysOf(const std::string& path) {
    std::vector<std::string> keys = split(path, kNextPart);
    if (path.empty() || path.back() == kNextPart) keys.emplace_back();
    return keys;
}

bool isNumberKey(const std::string& key) {
    if (key == "0") return true;
    const std::size_t start = key[0] == '-' ? 1 : 0;
    const std::size_t point = key.find('.');
    const std::string whole = key.substr(start, point == std::string::npos ? point : point - start);
    const std::string rest = point == std::string::npos ? "" : key.substr(point + 1);
    auto areDigits = [](const std::string& text) { return !text.empty() && text.find_first_not_of("0123456789") == std::string::npos; };
    if (!areDigits(whole) || (whole.size() > 1 && whole[0] == '0')) return false;
    return point == std::string::npos ? whole != "0" : areDigits(rest) && rest.back() != '0';
}

bool isNameKey(const std::string& key) {
    bool startsPart = true;
    bool isFirstPart = true;
    for (const char c : key) {
        if (c == '@') {
            if (startsPart) return false;
            startsPart = true;
            isFirstPart = false;
            continue;
        }
        const bool isDigit = c >= '0' && c <= '9';
        if (!isDigit && c != '_' && !(c >= 'a' && c <= 'z') && !(c >= 'A' && c <= 'Z')) return false;
        if (isDigit && startsPart && isFirstPart) return false;
        startsPart = false;
    }
    return !startsPart && !Lexer::isReserved(key);
}

std::string quoted(const std::string& key) {
    static const std::map<char, std::string> escapes = {{'\\', "\\\\"}, {'"', "\\\""}, {'\n', "\\n"}, {'\r', "\\r"}, {'\t', "\\t"}, {'{', "\\{"}};
    static const std::map<std::string, std::string> separators = {{"\xE2\x80\xA8", "\\u{2028}"}, {"\xE2\x80\xA9", "\\u{2029}"}};
    std::string text = "\"";
    for (std::size_t i = 0; i < key.size(); ++i) {
        const char c = key[i];
        auto escape = escapes.find(c);
        auto separator = separators.find(key.substr(i, 3));
        if (escape != escapes.end()) text += escape->second;
        else if (separator != separators.end()) {
            text += separator->second;
            i += 2;
        } else if (static_cast<unsigned char>(c) < ' ') {
            const std::string code = std::to_string(static_cast<int>(c));
            text += "\\" + std::string(3 - code.size(), '0') + code;
        } else text += c;
    }
    return text + "\"";
}

std::string keyInPath(const std::string& key) {
    if (isNameKey(key)) return "." + key;
    return "[" + (isNumberKey(key) ? key : quoted(key)) + "]";
}

std::vector<std::string> keysInside(const std::string& inside) {
    return inside.empty() ? std::vector<std::string>{} : keysOf(inside.substr(1));
}

struct HeldFields {
    bool all = false;
    bool inPlace = false;
    std::map<std::string, HeldFields> keys;

    const HeldFields* at(const std::string& key) const {
        if (all) return this;
        auto found = keys.find(key);
        return found == keys.end() ? nullptr : &found->second;
    }
};

HeldFields heldIn(const std::string& written) {
    HeldFields held;
    held.all = written.empty();
    for (const std::string& path : split(written, kNextHeld)) {
        HeldFields* level = &held;
        bool inPlace = false;
        for (const std::string& key : split(path, kNextPart)) {
            inPlace = key == kInPlace;
            if (!inPlace) level = &level->keys[key];
        }
        (inPlace ? level->inPlace : level->all) = true;
    }
    return held;
}

struct ShapeReader {
    std::istringstream lines;
    std::set<std::string>& documents;

    std::string typeIn(const std::string& written) {
        for (const std::string& part : split(written, kNextType))
            if (part[0] == 'a' || part[0] == 'f' || part[0] == 'k') documents.insert(part.substr(1, part.find(kNextPart) - 1));
        return written;
    }
    static std::pair<std::string, std::string> placeIn(const std::string& written) {
        const std::size_t end = written.find(kHeldAt);
        return {written.substr(0, end), written.substr(end + 1)};
    }
    std::unique_ptr<ShapeLevel> inner() { return std::make_unique<ShapeLevel>(level()); }
    ShapeLevel level() {
        ShapeLevel read;
        std::string type;
        bool absent = false;
        bool declared = false;
        auto open = [&](const std::string& key) {
            if (std::exchange(absent, false)) read.absent.insert(key);
            if (std::exchange(declared, false)) read.declared.insert(key);
        };
        for (std::string line; std::getline(lines, line);) {
            if (line.empty()) throw std::runtime_error("Empty definition shape line");
            std::string key = line.substr(1);
            switch (line[0]) {
            case 'T': type = typeIn(key); break;
            case 'Q': absent = true; break;
            case 'W': declared = true; break;
            case 'P':
                open(key);
                read.leaves[key] = std::exchange(type, {});
                break;
            case 'N': {
                open(key);
                std::string written = std::exchange(type, {});
                read.inner.emplace(key, level()).first->second.type = std::move(written);
                break;
            }
            case 'A': read.entries.emplace(key, level()); break;
            case 'K': read.keyed = true; [[fallthrough]];
            case 'I': read.items = inner(); break;
            case 'D': read.made = inner(); break;
            case 'O':
                read.open = true;
                if (!key.empty()) read.openType = typeIn(key);
                break;
            case 'C': read.maker = typeIn(key); break;
            case 'S': read.store = true; break;
            case 'F': read.fromFile.insert(key); break;
            case 'H': read.held.push_back(placeIn(key)); break;
            case 'L': read.lists.push_back(placeIn(key)); break;
            case 'G': read.tables.push_back(placeIn(key)); break;
            case 'E': return read;
            default: throw std::runtime_error("Unknown definition shape line");
            }
        }
        throw std::runtime_error("Unfinished definition shape");
    }
};

bool sameShape(const ShapeLevel& left, const ShapeLevel& right) {
    if (left.type != right.type || left.maker != right.maker || left.leaves != right.leaves || left.keyed != right.keyed || left.open != right.open || left.openType != right.openType || left.absent != right.absent || left.declared != right.declared || left.held != right.held || left.lists != right.lists || left.tables != right.tables || !left.items != !right.items || left.inner.size() != right.inner.size() || left.entries.size() != right.entries.size()) return false;
    if (left.items && !sameShape(*left.items, *right.items)) return false;
    auto areSame = [](const auto& a, const auto& b) { return a.first == b.first && sameShape(a.second, b.second); };
    return std::equal(left.inner.begin(), left.inner.end(), right.inner.begin(), areSame) && std::equal(left.entries.begin(), left.entries.end(), right.entries.begin(), areSame);
}

void addLevel(ShapeLevel& all, const ShapeLevel& level);

bool takesAny(const std::string& type) { return type.empty() || type == "x"; }

std::string joinTypes(const std::string& left, const std::string& right) {
    std::vector<std::string> parts = split(left, kNextType);
    for (std::string& part : split(right, kNextType))
        if (std::find(parts.begin(), parts.end(), part) == parts.end()) parts.push_back(std::move(part));
    std::string joined;
    for (const std::string& part : parts) joined += (joined.empty() ? "" : std::string(1, kNextType)) + part;
    return joined;
}

void addKey(ShapeLevel& all, const std::string& key, const std::string& type, const ShapeLevel* block) {
    auto leaf = all.leaves.find(key);
    auto inner = all.inner.find(key);
    const bool isLeaf = leaf != all.leaves.end();
    const bool isBlock = inner != all.inner.end();
    if (!isLeaf && !isBlock) {
        if (!block) all.leaves.emplace(key, type);
        else {
            ShapeLevel& added = all.inner[key];
            added.type = type;
            addLevel(added, *block);
        }
        return;
    }
    const std::string before = isLeaf ? leaf->second : inner->second.type;
    if ((isLeaf && takesAny(before)) || (!block && takesAny(type))) {
        all.inner.erase(key);
        all.leaves[key].clear();
        return;
    }
    const std::string both = joinTypes(before, type);
    if (isLeaf && !block) {
        leaf->second = both;
        return;
    }
    all.leaves.erase(key);
    ShapeLevel& joined = all.inner[key];
    joined.type = both;
    if (block) addLevel(joined, *block);
}

template<class Add> void settleEntries(ShapeLevel& all, Add add) {
    for (auto entry = all.entries.begin(); entry != all.entries.end();) {
        auto inner = all.inner.find(entry->first);
        if (inner != all.inner.end()) add(inner->second, entry->second);
        entry = inner != all.inner.end() || all.leaves.count(entry->first) ? all.entries.erase(entry) : std::next(entry);
    }
}

void addLevel(ShapeLevel& all, const ShapeLevel& level) {
    all.keyed = all.keyed || level.keyed;
    all.open = all.open || level.open;
    all.declared.insert(level.declared.begin(), level.declared.end());
    all.fromFile.insert(level.fromFile.begin(), level.fromFile.end());
    for (const auto& [key, type] : level.leaves) addKey(all, key, type, nullptr);
    for (const auto& [key, inner] : level.inner) addKey(all, key, inner.type, &inner);
    for (const auto& [key, entry] : level.entries) addLevel(all.entries[key], entry);
    settleEntries(all, addLevel);
    if (!level.items) return;
    if (!all.items) all.items = std::make_unique<ShapeLevel>();
    addLevel(*all.items, *level.items);
}

void addWritten(ShapeLevel& all, const ShapeLevel& written) {
    all.keyed = all.keyed || written.keyed;
    all.open = all.open || written.open;
    for (const auto& [key, type] : written.leaves)
        if (!all.leaves.count(key) && !all.inner.count(key)) {
            all.leaves.emplace(key, type);
            all.written.insert(key);
        }
    for (const auto& [key, block] : written.inner) {
        auto inner = all.inner.find(key);
        if (inner == all.inner.end()) {
            if (!all.leaves.count(key)) all.written.insert(key);
            addKey(all, key, block.type, &block);
            continue;
        }
        inner->second.type = joinTypes(inner->second.type, block.type);
        addWritten(inner->second, block);
    }
    for (const auto& [key, entry] : written.entries) addWritten(all.entries[key], entry);
    settleEntries(all, addWritten);
    if (!written.items) return;
    if (!all.items) all.items = std::make_unique<ShapeLevel>();
    addWritten(*all.items, *written.items);
}

enum class Use { Read, Write, Value };

struct WrittenNames {
    bool unknown = false;
    std::map<std::string, std::vector<TypeId>> keys;
    std::vector<TypeId> items;
    std::vector<TypeId> others;
    std::vector<TypeId> tables;
    HeldDefinitions definitions;
    std::set<std::string> methods;
};
constexpr std::size_t kMostNestedNames = 8;
constexpr std::size_t kMostWrittenKeys = 2500;
constexpr std::size_t kMostWrittenKeysOfKind = 100000;

struct PendingNames {
    TypeId table;
    DefinitionLevel at;
    WrittenNames names;
    std::vector<TypeId> within;
};

std::vector<TypeId> optionsOf(TypeId type) {
    type = follow(type);
    auto options = get<UnionType>(type);
    return options ? std::vector<TypeId>(begin(options), end(options)) : std::vector<TypeId>{type};
}

Property addedProperty(TypeId type) {
    Property property = Property::rw(type);
    property.tags.push_back(kDeclaredMark);
    return property;
}

bool isMarkedItem(const Property& property) {
    return std::find(property.tags.begin(), property.tags.end(), kItemMark) != property.tags.end();
}

Property readOnlyLike(const Property& property, TypeId type) {
    Property copy = Property::readonly(type);
    if (isMarkedItem(property)) copy.tags.push_back(kItemMark);
    return copy;
}

struct TableBuilder {
    using Annotation = std::function<std::optional<TypeId>(const std::string&, const std::string&)>;
    using PathTypes = std::map<std::string, TypeId>;
    DefinitionTables& tables;
    const BuiltinTypes& builtins;
    TypeId storyText;
    DefinitionLevel at;
    Annotation annotation;
    PathTypes writes;
    std::function<const DefinitionLevel*(TypeId)> definitionAt;
    std::function<std::optional<TypeId>(TypeId)> madeToRead = {};
    std::function<const ShapeLevel*(const HeldDefinition&)> shapeOf = {};
    std::function<TypeId(const HeldDefinitions&)> heldTable = {};
    std::function<void()> fillHeldTables = {};
    std::vector<TypeId> named = {};
    HeldDefinitions joined = {};
    std::map<std::tuple<TypeId, bool, Use>, TypeId> loose = {};
    std::map<TypeId, TypeId> readable = {};
    const ShapeLevel* anyDefinition = nullptr;
    bool onlyMarks = false;
    bool isKindMarked = false;
    std::size_t writtenKeysLeft = 0;
    std::deque<PendingNames> pending = {};
    std::set<std::size_t> itemSegments = {};

    template<class Build> auto within(const std::string& segment, Build build) {
        at.path.push_back(segment);
        auto type = build();
        at.path.pop_back();
        return type;
    }
    template<class Build> auto withinItem(Build build) {
        const std::size_t depth = at.path.size();
        itemSegments.insert(depth);
        auto type = within(kItem, build);
        itemSegments.erase(depth);
        return type;
    }
    std::string pathInside() const {
        std::string text;
        for (std::size_t i = 1; i < at.path.size(); ++i) text += (i > 1 ? std::string(1, kNextPart) : "") + at.path[i];
        return text;
    }
    std::string name() const {
        std::string text = at.type;
        for (std::size_t i = 1; i < at.path.size(); ++i) text += itemSegments.count(i) ? "[1]" : keyInPath(at.path[i]);
        return text;
    }

    void mark(TableType& table, DefinitionLevel level) {
        table.tags.push_back(kLevelMark + std::to_string(tables.serial) + ' ' + std::to_string(tables.levels.size()));
        tables.levels.push_back(std::move(level));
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
    TypeId functionAt(const std::string& place) {
        TypeId type = annotated(place);
        tables.functions.insert(follow(type));
        return type;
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
            case 'a': options.push_back(use == Use::Read ? annotated(rest) : loosened(annotated(rest), nullptr, use)); break;
            case 'k':
                if (use == Use::Read) return builtins.anyType;
                options.push_back(loosened(annotated(rest), nullptr, use));
                break;
            case 'f': options.push_back(use == Use::Read ? functionAt(rest) : builtins.anyType); break;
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
        if (level.items && !level.open) table.indexer = itemsOf(level, {withinItem([&] { return given(*level.items); })});
        return add(std::move(table), name());
    }
    TableIndexer itemsOf(const ShapeLevel& level, std::vector<TypeId> items) {
        if (level.keyed) return TableIndexer{builtins.anyType, items[0], true};
        for (const auto& [key, type] : level.leaves)
            if (isNumberKey(key)) items.push_back(typed(type, Use::Value));
        return TableIndexer{builtins.numberType, unionOf(items), true};
    }
    static bool hasItems(const ShapeLevel& level) {
        auto isItem = [](const auto& entry) { return entry.first != kItem && isNumberKey(entry.first); };
        const bool isNumbered = std::any_of(level.leaves.begin(), level.leaves.end(), isItem) || std::any_of(level.inner.begin(), level.inner.end(), isItem);
        return level.open ? isNumbered && !level.keyed && level.openType.empty() : isNumbered || level.items;
    }
    TypeId optional(TypeId type) { return type == tables.notNil ? builtins.anyType : unionOf({type, builtins.nilType}); }
    TypeId valued(const std::string& written) {
        if (written != kSomeValue && (written.empty() || written[0] != 'f')) return typed(written, Use::Value);
        if (!tables.notNil) {
            tables.notNil = tables.arena.addType(NegationType{builtins.nilType});
            persist(tables.notNil);
        }
        return tables.notNil;
    }
    static bool takesEmpty(TypeId type) {
        if (auto parts = get<IntersectionType>(follow(type))) return std::all_of(parts->parts.begin(), parts->parts.end(), takesEmpty);
        auto table = get<TableType>(follow(type));
        return table && !table->indexer && std::all_of(table->props.begin(), table->props.end(), [](const auto& entry) { return !entry.second.readTy || isOptional(*entry.second.readTy); });
    }
    TypeId readOnly(TypeId definition) {
        if (auto shared = madeToRead(definition)) return *shared;
        auto [found, isNew] = readable.emplace(definition, nullptr);
        if (!isNew) return found->second;
        TypeId copy = tables.arena.addType(TableType{});
        found->second = copy;
        TableType next = *get<TableType>(definition);
        for (auto& [name, property] : next.props) {
            if (property.readTy) property = readOnlyLike(property, name == kMakeName ? *property.readTy : loosened(*property.readTy));
        }
        if (next.indexer) next.indexer = TableIndexer{next.indexer->indexType, loosened(next.indexer->indexResultType), true};
        *getMutable<TableType>(copy) = std::move(next);
        persist(copy);
        return copy;
    }
    TypeId loosened(TypeId type, const HeldFields* held = nullptr, Use use = Use::Value) {
        type = follow(type);
        auto eachOf = [&](const std::vector<TypeId>& parts) {
            std::vector<TypeId> found;
            for (TypeId part : parts) found.push_back(loosened(part, held, use));
            return found;
        };
        if (auto options = get<UnionType>(type)) return unionOf(eachOf(options->options));
        if (auto parts = get<IntersectionType>(type)) {
            TypeId joined = tables.arena.addType(IntersectionType{eachOf(parts->parts)});
            persist(joined);
            return joined;
        }
        auto table = get<TableType>(type);
        if (!table) return type;
        if (definitionAt(type)) return readOnly(type);
        const bool isUniform = !held || held->all;
        const std::tuple<TypeId, bool, Use> key{type, held != nullptr, use};
        if (auto found = loose.find(key); isUniform && found != loose.end()) return found->second;
        TypeId copy = tables.arena.addType(TableType{});
        if (isUniform) loose.emplace(key, copy);
        TableType next = *table;
        if (held) next.name = next.syntheticName = std::nullopt;
        for (auto& [name, property] : next.props) {
            if (!property.readTy) continue;
            const HeldFields* inner = held ? held->at(name) : nullptr;
            TypeId read = loosened(*property.readTy, inner, use);
            const bool mayLack = held && (held->inPlace || (inner && (inner->all || takesEmpty(read))));
            property = readOnlyLike(property, mayLack ? optional(read) : read);
        }
        if (next.indexer && use != Use::Write) next.indexer = TableIndexer{next.indexer->indexType, loosened(next.indexer->indexResultType), true};
        *getMutable<TableType>(copy) = std::move(next);
        persist(copy);
        tables.wholes.push_back(copy);
        return copy;
    }
    TypeId whole(const ShapeLevel& level, const HeldFields* held = nullptr) {
        if (!level.type.empty()) return held ? loosened(valued(level.type), held) : valued(level.type);
        if (held && held->all) return given(level);
        TableType table;
        auto put = [&](const std::string& key, auto build) {
            const HeldFields* inner = held ? held->at(key) : nullptr;
            TypeId type = within(key, [&] { return build(inner); });
            const bool mayLack = level.absent.count(key) || (held && held->inPlace) || (inner && (inner->all || takesEmpty(type)));
            Property& property = table.props[key] = Property::readonly(mayLack ? optional(type) : type);
            if (!level.keyed && isNumberKey(key)) property.tags.push_back(kItemMark);
        };
        for (const auto& [key, type] : level.leaves) put(key, [&, &type = type](const HeldFields* inner) { return inner ? loosened(valued(type), inner) : valued(type); });
        for (const auto& [key, inside] : level.inner) put(key, [&, &inside = inside](const HeldFields* inner) { return whole(inside, inner); });
        if (hasItems(level)) {
            std::vector<TypeId> items;
            if (level.items) items.push_back(withinItem([&] { return level.keyed ? given(*level.items) : whole(*level.items); }));
            for (const auto& [key, inside] : level.inner)
                if (!level.keyed && (level.items ? key == kItem : isNumberKey(key))) items.push_back(within(key, [&, &inside = inside] { return whole(inside); }));
            table.indexer = itemsOf(level, std::move(items));
            if (!level.keyed) table.tags.push_back(kItemMark);
        }
        TypeId type = add(std::move(table), "");
        tables.wholes.push_back(type);
        return type;
    }
    void nameWholes() {
        for (TypeId type : tables.wholes) {
            auto table = getMutable<TableType>(type);
            if (table->name || table->syntheticName) continue;
            TableType shown = *table;
            for (auto& [key, property] : shown.props)
                if (property.readTy) property = Property::rw(*property.readTy == tables.notNil ? builtins.anyType : *property.readTy);
            if (std::any_of(shown.props.begin(), shown.props.end(), [](const auto& entry) { return isNumberKey(entry.first); })) shown.indexer = std::nullopt;
            else if (shown.indexer) shown.indexer->isReadOnly = false;
            TypeArena arena;
            table->name = toString(arena.addType(std::move(shown)));
        }
    }
    TypeId withHeld(const ShapeLevel& level, const std::vector<std::string>& path, std::size_t depth, const HeldFields& held) {
        auto named = [&](TypeId complete, TypeId shown) {
            tables.blocks.emplace(complete, shown);
            return complete;
        };
        if (depth == path.size()) return named(whole(level, &held), given(level));
        const std::string& key = path[depth];
        if (key == kOpen) return named(loosened(valued(level.openType), &held), valued(level.openType));
        if (key == kItem && level.items && !level.inner.count(key)) return withinItem([&] { return withHeld(*level.items, path, depth + 1, held); });
        return within(key, [&] {
            if (auto inner = level.inner.find(key); inner != level.inner.end()) return withHeld(inner->second, path, depth + 1, held);
            auto leaf = level.leaves.find(key);
            return leaf == level.leaves.end() ? builtins.anyType : named(loosened(valued(leaf->second), &held), valued(leaf->second));
        });
    }
    static std::string typeWritten(const ShapeLevel& root, const std::string& place) {
        const ShapeLevel* level = &root;
        for (const std::string& key : keysOf(place)) {
            if (key == kOpen) return level->openType;
            auto leaf = level->leaves.find(key);
            if (leaf != level->leaves.end()) return leaf->second;
            auto inner = level->inner.find(key);
            if (inner != level->inner.end()) level = &inner->second;
            else if (key == kItem && level->items) level = level->items.get();
            else return "";
        }
        return level->type;
    }
    static bool needsField(TypeId type) {
        type = follow(type);
        if (auto options = get<UnionType>(type)) return std::all_of(options->options.begin(), options->options.end(), needsField);
        if (auto parts = get<IntersectionType>(type)) return std::any_of(parts->parts.begin(), parts->parts.end(), needsField);
        auto table = get<TableType>(type);
        return !table || std::any_of(table->props.begin(), table->props.end(), [](const auto& entry) { return entry.second.readTy && !isOptional(*entry.second.readTy); });
    }
    static bool holdsItems(TypeId type) {
        type = follow(type);
        if (auto options = get<UnionType>(type)) return std::any_of(options->options.begin(), options->options.end(), holdsItems);
        if (auto parts = get<IntersectionType>(type)) return std::any_of(parts->parts.begin(), parts->parts.end(), holdsItems);
        auto table = get<TableType>(type);
        return table && (table->indexer || table->state != TableState::Sealed);
    }
    std::vector<TypeId> typesInside(const std::string& written, const std::vector<std::string>& inside) {
        std::vector<TypeId> types{typed(written, Use::Value)};
        for (const std::string& key : inside) {
            WrittenNames names = namesOf(types);
            if (names.unknown) return {};
            auto found = names.keys.find(key);
            types = found != names.keys.end() ? found->second : key == kItem ? names.items : std::vector<TypeId>{};
            types.insert(types.end(), names.others.begin(), names.others.end());
        }
        return types;
    }
    static bool mayBeTable(TypeId type) {
        type = follow(type);
        if (auto options = get<UnionType>(type)) return std::any_of(options->options.begin(), options->options.end(), mayBeTable);
        if (auto parts = get<IntersectionType>(type)) return std::any_of(parts->parts.begin(), parts->parts.end(), mayBeTable);
        if (auto primitive = get<PrimitiveType>(type)) return primitive->type == PrimitiveType::Table;
        return !get<SingletonType>(type) && !get<FunctionType>(type) && !get<ExternType>(type) && !get<NeverType>(type);
    }
    TypeId tableGiven(const std::vector<TypeId>& types) {
        return types.empty() || std::any_of(types.begin(), types.end(), mayBeTable) ? builtins.anyType : unionOf(types);
    }
    bool mayBeList(TypeId type) {
        type = follow(type);
        if (auto options = get<UnionType>(type)) return std::any_of(options->options.begin(), options->options.end(), [&](TypeId option) { return mayBeList(option); });
        return mayBeTable(type) && (namesOf({type}).unknown || (holdsItems(type) && !needsField(type)));
    }
    TypeId listGiven(const std::vector<TypeId>& types) {
        return types.empty() || std::any_of(types.begin(), types.end(), [&](TypeId type) { return mayBeList(type); }) ? builtins.anyType : unionOf(types);
    }
    PathTypes valuesOf(const ShapeLevel& level) {
        PathTypes found;
        addValues(level, found);
        for (const auto& [place, inside] : level.lists) found.emplace(place + kNextPart + kListGiven + inside, listGiven(typesInside(typeWritten(level, place), keysInside(inside))));
        for (const auto& [place, inside] : level.tables) found.emplace(place + kNextPart + kTableGiven + inside, tableGiven(typesInside(typeWritten(level, place), keysInside(inside))));
        for (const auto& [place, written] : level.held) found.emplace(place + kNextPart + kHeld + written, withHeld(level, keysOf(place), 0, heldIn(written)));
        return found;
    }
    void addValues(const ShapeLevel& level, PathTypes& found) {
        auto addGiven = [&](const std::string& type, TypeId value) {
            if (!type.empty() && type[0] == 'a') found.emplace(pathInside() + kNextPart + kTableGiven, tableGiven({value}));
        };
        auto addLevel = [&](const ShapeLevel& inner) {
            return [&] {
                TypeId value = given(inner);
                if (inner.type.empty()) {
                    addValues(inner, found);
                    TypeId complete = whole(inner);
                    tables.blocks.emplace(complete, value);
                    found.emplace(pathInside() + kNextPart + kWhole, complete);
                }
                addGiven(inner.type, value);
                return found.emplace(pathInside(), value).second;
            };
        };
        auto addType = [&](const std::string& key, const std::string& type) {
            within(key, [&] {
                TypeId value = typed(type, Use::Value);
                addGiven(type, value);
                return found.emplace(pathInside(), value).second;
            });
        };
        for (const auto& [key, type] : level.leaves) addType(key, type);
        if (!level.openType.empty()) addType(kOpen, level.openType);
        for (const auto& [key, inner] : level.inner) within(key, addLevel(inner));
        if (level.items) withinItem(addLevel(*level.items));
    }
    TypeId lookup(const PathTypes& types) {
        TableType table;
        for (const auto& [key, type] : types) table.props[key] = Property::readonly(type);
        table.indexer = TableIndexer{builtins.stringType, builtins.anyType};
        return add(std::move(table), "");
    }

    TypeId writeOf(const std::string& key) {
        return within(key, [&] {
            auto found = writes.find(pathInside() + kNextPart + kWhole);
            return found == writes.end() ? builtins.anyType : found->second;
        });
    }
    void addNames(TypeId type, WrittenNames& names, std::set<TypeId>& seen) {
        type = follow(type);
        if (!seen.insert(type).second || get<NeverType>(type)) return;
        auto addAll = [&](const std::vector<TypeId>& parts) {
            for (TypeId part : parts) addNames(part, names, seen);
        };
        auto table = get<TableType>(type);
        if (auto options = get<UnionType>(type)) addAll(options->options);
        else if (auto parts = get<IntersectionType>(type)) addAll(parts->parts);
        else if (auto single = get<SingletonType>(type)) {
            if (get<StringSingleton>(single)) addNames(builtins.stringType, names, seen);
        } else if (auto primitive = get<PrimitiveType>(type)) {
            auto methods = primitive->metatable ? get<TableType>(follow(*primitive->metatable)) : nullptr;
            auto index = methods ? methods->props.find("__index") : TableType::Props::const_iterator{};
            auto library = methods && index != methods->props.end() && index->second.readTy ? get<TableType>(follow(*index->second.readTy)) : nullptr;
            if (library) for (const auto& [key, property] : library->props) names.methods.insert(key);
            else if (primitive->type != PrimitiveType::NilType && primitive->type != PrimitiveType::Number && primitive->type != PrimitiveType::Boolean) names.unknown = true;
        } else if (!table) names.unknown = true;
        else {
            names.tables.push_back(type);
            const DefinitionLevel* level = definitionAt(type);
            if (level && level->path.size() == 1) {
                names.definitions.push_back({level->type, level->path[0]});
                names.unknown = names.unknown || !shapeOf || !shapeOf(names.definitions.back());
                return;
            }
            for (const auto& [key, property] : table->props) names.keys[key].push_back(property.readTy ? *property.readTy : builtins.anyType);
            if (table->indexer && isOfItems(*table->indexer)) names.items.push_back(table->indexer->indexResultType);
            else if (table->indexer || table->state != TableState::Sealed) names.others.push_back(table->indexer ? table->indexer->indexResultType : builtins.anyType);
        }
    }
    void fillHeld(TypeId type, const HeldDefinitions& definitions) {
        writtenKeysLeft = kMostWrittenKeys;
        if (definitions.size() == 1) fill(type, *shapeOf(definitions[0]), false, nullptr);
        else {
            WrittenNames names;
            names.definitions = definitions;
            fill(type, ShapeLevel{}, false, &names);
        }
        nameLevels();
        getMutable<TableType>(type)->props[kMakeName] = Property::readonly(type);
    }
    WrittenNames namesOf(const std::vector<TypeId>& written) {
        WrittenNames names;
        std::set<TypeId> seen;
        for (TypeId type : written) addNames(type, names, seen);
        return names;
    }
    bool takesKeys(const WrittenNames& names) {
        std::size_t keys = 1 + names.keys.size() + names.methods.size();
        for (const HeldDefinition& definition : names.definitions) {
            const ShapeLevel* shape = shapeOf(definition);
            keys += shape->leaves.size() + shape->inner.size();
        }
        if (keys > writtenKeysLeft) return false;
        writtenKeysLeft -= keys;
        return true;
    }
    TypeId withNames(const ShapeLevel& level, const std::vector<TypeId>& written) {
        if (written.empty()) return tableOf(level, false);
        WrittenNames names = namesOf(written);
        const bool repeats = std::any_of(names.definitions.begin(), names.definitions.end(), [&](const HeldDefinition& definition) { return std::count(joined.begin(), joined.end(), definition) > 1; });
        if (names.unknown || repeats || !takesKeys(names)) return builtins.anyType;
        joined.insert(joined.end(), names.definitions.begin(), names.definitions.end());
        TypeId type = tableOf(level, false, &names);
        joined.resize(joined.size() - names.definitions.size());
        return type;
    }
    TypeId namesAlone(const std::string& key, const std::vector<TypeId>& written) {
        WrittenNames names = namesOf(written);
        if (!names.unknown && !names.definitions.empty() && names.tables.size() == names.definitions.size() && names.methods.empty()) return heldTable(names.definitions);
        const bool repeats = std::any_of(names.tables.begin(), names.tables.end(), [&](TypeId table) { return std::find(named.begin(), named.end(), table) != named.end(); });
        if (names.unknown || names.tables.empty() || repeats || at.path.size() > kMostNestedNames || !takesKeys(names)) return builtins.anyType;
        TypeId type = tables.arena.addType(TableType{});
        std::vector<TypeId> inside = named;
        inside.insert(inside.end(), names.tables.begin(), names.tables.end());
        DefinitionLevel place = at;
        place.path.push_back(key);
        pending.push_back({type, std::move(place), std::move(names), std::move(inside)});
        return type;
    }
    void nameLevels() {
        const DefinitionLevel outer = at;
        for (; !pending.empty(); pending.pop_front()) {
            PendingNames& next = pending.front();
            at = std::move(next.at);
            named = std::move(next.within);
            fill(next.table, ShapeLevel{}, false, &next.names);
        }
        at = outer;
        named.clear();
    }
    std::vector<TypeId> writtenFor(const std::string& key, const std::string& type, const WrittenNames* names, bool isBlock = false) {
        std::vector<TypeId> written;
        for (const std::string& part : split(type, kNextType)) {
            if (part[0] == 'a' || part[0] == 'k') written.push_back(annotated(part.substr(1)));
            else if (type.size() == part.size() && !isBlock) continue;
            else if (part.size() > 1) written.push_back(builtins.anyType);
            else if (part[0] == 's' || part[0] == 't') written.push_back(builtins.stringType);
        }
        if (!names || (!written.empty() && names->definitions.empty())) return written;
        auto found = names->keys.find(key);
        const std::vector<TypeId>& others = found != names->keys.end() ? found->second : names->others;
        written.insert(written.end(), others.begin(), others.end());
        return written;
    }

    static bool isOfItems(const TableIndexer& indexer) {
        auto key = get<PrimitiveType>(follow(indexer.indexType));
        return key && key->type == PrimitiveType::Number;
    }
    static bool hasKey(TypeId type, const std::string& key) {
        type = follow(type);
        if (auto options = get<UnionType>(type)) return std::all_of(options->options.begin(), options->options.end(), [&](TypeId option) { return hasKey(option, key); });
        if (auto parts = get<IntersectionType>(type)) return std::any_of(parts->parts.begin(), parts->parts.end(), [&](TypeId part) { return hasKey(part, key); });
        auto table = get<TableType>(type);
        return table && table->props.count(key);
    }
    TypeId withDeclared(TypeId type, const ShapeLevel& level) {
        std::set<std::string> added;
        for (const std::string& key : level.declared)
            if (!hasKey(type, key)) added.insert(key);
        return withDeclared(type, level, added);
    }
    static bool takesKey(const TableIndexer& indexer, const std::string& key) {
        const std::vector<TypeId> options = optionsOf(indexer.indexType);
        return !isOfItems(indexer) && std::any_of(options.begin(), options.end(), [&](TypeId option) {
            auto word = get<StringSingleton>(get<SingletonType>(follow(option)));
            return !word || word->value == key;
        });
    }
    template<class Takes> TypeId withEntries(TypeId type, const ShapeLevel& level, Takes takes) {
        auto add = [&](const std::map<std::string, ShapeLevel>& entries) {
            for (const auto& [key, inside] : entries)
                if (takes(key)) type = withDeclared(type, inside);
        };
        add(level.inner);
        add(level.entries);
        return type;
    }
    TypeId withDeclared(TypeId type, const ShapeLevel& level, const std::set<std::string>& added) {
        type = follow(type);
        auto eachOf = [&](const std::vector<TypeId>& parts) {
            std::vector<TypeId> found;
            for (TypeId part : parts) found.push_back(withDeclared(part, level, added));
            return found;
        };
        if (auto options = get<UnionType>(type)) {
            const std::vector<TypeId> found = eachOf(options->options);
            return found == options->options ? type : unionOf(found);
        }
        if (auto parts = get<IntersectionType>(type)) {
            std::vector<TypeId> found = eachOf(parts->parts);
            if (found == parts->parts) return type;
            TypeId joined = tables.arena.addType(IntersectionType{std::move(found)});
            persist(joined);
            return joined;
        }
        auto table = get<TableType>(type);
        if (!table) return type;
        TableType next = *table;
        bool isChanged = false;
        auto isEntry = [&](const std::string& key) { return table->indexer && takesKey(*table->indexer, key); };
        for (const std::string& key : added) {
            if (onlyMarks) {
                next.tags.push_back(kElsewhereMark + at.type + kNextPart + key);
                isChanged = true;
                continue;
            }
            if (isEntry(key) || next.props.count(key)) continue;
            next.props[key] = addedProperty(builtins.anyType);
            isChanged = true;
        }
        auto addInside = [&](const std::string& key, const ShapeLevel& inside) {
            auto held = table->props.find(key);
            if (held == table->props.end() || !held->second.readTy) return;
            TypeId after = withDeclared(*held->second.readTy, inside);
            if (after == follow(*held->second.readTy)) return;
            Property& property = next.props.at(key);
            if (property.isShared()) property.writeTy = after;
            property.readTy = after;
            isChanged = true;
        };
        for (const auto& [key, inside] : level.inner) addInside(key, inside);
        for (const auto& [key, inside] : level.entries) addInside(key, inside);
        if (table->indexer) {
            TypeId held = table->indexer->indexResultType;
            const bool isList = isOfItems(*table->indexer);
            TypeId after = !isList ? withEntries(held, level, [&](const std::string& key) { return !table->props.count(key) && isEntry(key); }) : level.items ? withDeclared(held, *level.items) : held;
            if (follow(after) != follow(held)) {
                next.indexer->indexResultType = after;
                isChanged = true;
            }
        }
        return isChanged ? add(std::move(next), "") : type;
    }

    const ShapeLevel* inAnyDefinition() const {
        const ShapeLevel* level = anyDefinition;
        for (std::size_t i = 1; level && i < at.path.size(); ++i) {
            auto inner = level->inner.find(at.path[i]);
            level = inner != level->inner.end() ? &inner->second : at.path[i] == kItem ? level->items.get() : nullptr;
        }
        return level;
    }
    template<class Add> TypeId marked(TypeId type, Add add) {
        const ShapeLevel* others = inAnyDefinition();
        if (!others) return type;
        onlyMarks = true;
        TypeId after = add(*others);
        onlyMarks = false;
        isKindMarked = isKindMarked || follow(after) != follow(type);
        return after;
    }
    TypeId readOf(const std::string& key, const std::string& written, const ShapeLevel* inner) {
        TypeId type = typed(written, Use::Read);
        if (inner) type = withDeclared(type, *inner);
        return within(key, [&] { return marked(type, [&](const ShapeLevel& others) { return withDeclared(type, others); }); });
    }

    TypeId tableOf(const ShapeLevel& level, bool isTyped, const WrittenNames* names = nullptr) {
        TypeId type = tables.arena.addType(TableType{});
        fill(type, level, isTyped, names);
        return type;
    }
    void fill(TypeId type, const ShapeLevel& level, bool isTyped, const WrittenNames* names) {
        if (!names || names->definitions.empty()) return fillLevel(type, level, isTyped, names);
        ShapeLevel all;
        for (const HeldDefinition& definition : names->definitions) addLevel(all, *shapeOf(definition));
        for (const std::string& key : all.fromFile)
            if (!all.inner.count(key)) all.leaves.emplace(key, "");
        addWritten(all, level);
        const std::vector<std::string> outer = std::exchange(at.kinds, {});
        for (const auto& [kind, definition] : names->definitions) {
            const std::string& named = definition == kDefaultsName ? kind : definition;
            if (std::find(at.kinds.begin(), at.kinds.end(), named) == at.kinds.end()) at.kinds.push_back(named);
        }
        fillLevel(type, all, isTyped, names);
        at.kinds = outer;
    }
    void fillLevel(TypeId type, const ShapeLevel& level, bool isTyped, const WrittenNames* names) {
        TypeId any = builtins.anyType;
        TableType table;
        table.state = TableState::Sealed;
        const bool isJoined = names && !names->definitions.empty();
        for (const auto& [key, type] : level.leaves) {
            if (isTyped) table.props[key] = Property::rw(readOf(key, type, nullptr), typed(type, Use::Write));
            else table.props[key] = Property::rw(isJoined && takesAny(type) ? any : namesAlone(key, writtenFor(key, type, names)), any);
        }
        for (const auto& [key, inner] : level.inner) {
            if (!isTyped) table.props[key] = Property::rw(within(key, [&, &key = key, &inner = inner] { return withNames(inner, writtenFor(key, inner.type, names, true)); }), any);
            else if (!inner.type.empty()) table.props[key] = Property::rw(readOf(key, inner.type, &inner), typed(inner.type, Use::Write));
            else table.props[key] = Property::rw(within(key, [&, &inner = inner] { return tableOf(inner, true); }), writeOf(key));
        }
        std::optional<TypeId> item;
        if (level.items) item = withinItem([&] { return isTyped ? tableOf(*level.items, true) : withNames(*level.items, names ? names->items : std::vector<TypeId>{}); });
        else if (names && !names->items.empty()) item = namesAlone(kItem, names->items);
        DefinitionLevel place = at;
        if (!place.kinds.empty()) {
            auto addKnown = [&](const auto& entries) {
                for (const auto& [key, entry] : entries)
                    if (!level.written.count(key)) place.added.push_back(key);
            };
            addKnown(level.leaves);
            addKnown(level.inner);
        }
        if (names) {
            for (const auto& [key, types] : names->keys) {
                if (table.props.count(key)) continue;
                auto entry = level.entries.find(key);
                table.props[key] = Property::rw(entry == level.entries.end() ? namesAlone(key, types) : within(key, [&, &types = types] { return withNames(entry->second, types); }), any);
                place.added.push_back(key);
            }
            for (const std::string& key : names->methods) table.props.emplace(key, Property::readonly(any));
        }
        if ((names && !names->others.empty()) || (item && level.open)) table.indexer = TableIndexer{any, any};
        else if (item) table.indexer = TableIndexer{level.keyed ? any : builtins.numberType, *item};
        else if (level.open) table.indexer = TableIndexer{builtins.stringType, isTyped ? typed(level.openType, Use::Read) : any};
        if (isTyped && !level.openType.empty()) {
            auto isOpen = [&](const std::string& key) { return !table.props.count(key); };
            TypeId type = withEntries(table.indexer->indexResultType, level, isOpen);
            table.indexer->indexResultType = marked(type, [&](const ShapeLevel& others) { return withEntries(type, others, isOpen); });
        }
        if (isTyped) {
            if (at.path.size() > 1 && item && table.indexer && isOfItems(*table.indexer)) {
                table.tags.push_back(kItemMark);
                for (auto& [key, property] : table.props)
                    if (isNumberKey(key)) property.tags.push_back(kItemMark);
            }
            table.name = name();
            table.tags.push_back(kPlaceMark + at.type + (at.path.size() > 1 ? kNextPart + pathInside() : ""));
        }
        mark(table, std::move(place));
        *getMutable<TableType>(type) = std::move(table);
    }

    void withoutTypes(const ShapeLevel& root) {
        const std::size_t share = std::min(kMostWrittenKeys, kMostWrittenKeysOfKind / (root.inner.size() + 1));
        auto made = [&](const std::string& name, const ShapeLevel& level) {
            writtenKeysLeft = share;
            TypeId type = within(name, [&] { return tableOf(level, false); });
            nameLevels();
            getMutable<TableType>(type)->props[kMakeName] = Property::readonly(type);
            return type;
        };
        TableType table;
        if (root.made) tables.made = made(kDefaultsName, *root.made);
        for (const auto& [key, inner] : root.inner) table.props[key] = Property::rw(made(key, inner), builtins.anyType);
        fillHeldTables();
        mark(table, DefinitionLevel{at.type, {}, {}, {}, true});
        finish(root, std::move(table));
    }
    void storeFields(const ShapeLevel& root) {
        tables.table = tableOf(root, false);
        persist(tables.table);
    }
    TypeId makerOf(const ShapeLevel& level, TypeId made) {
        FunctionType maker{builtins.anyTypePack, tables.arena.addTypePack({made})};
        auto init = level.maker.empty() ? nullptr : get<FunctionType>(follow(typed(level.maker, Use::Read)));
        if (init) {
            auto [taken, rest] = flatten(init->argTypes);
            if (!taken.empty()) taken.erase(taken.begin());
            maker.generics = init->generics;
            maker.genericPacks = init->genericPacks;
            maker.argTypes = tables.arena.addTypePack(TypePack{std::move(taken), rest});
        }
        TypeId type = tables.arena.addType(std::move(maker));
        persist(type);
        return type;
    }
    void withTypes(const ShapeLevel& root) {
        PathTypes values;
        PathTypes makers;
        std::optional<TypeId> plain;
        if (root.made) {
            writes = within(kDefaultsName, [&] { return valuesOf(*root.made); });
            values.emplace(kDefaultsName, lookup(writes));
            tables.made = within(kDefaultsName, [&] { return tableOf(*root.made, true); });
            anyDefinition = nullptr;
            plain = isKindMarked ? within(kDefaultsName, [&] { return tableOf(*root.made, true); }) : *tables.made;
            makers.emplace(kDefaultsName, makerOf(*root.made, *plain));
        }
        TableType table;
        for (const auto& [key, inner] : root.inner) {
            const bool addsNothing = root.made && sameShape(inner, *root.made);
            if (addsNothing) {
                table.props[key] = Property::rw(*plain, builtins.anyType);
                makers.emplace(key, makers.at(kDefaultsName));
                values.emplace(key, values.at(kDefaultsName));
                continue;
            }
            writes = within(key, [&, &inner = inner] { return valuesOf(inner); });
            values.emplace(key, lookup(writes));
            TypeId definition = within(key, [&, &inner = inner] { return tableOf(inner, true); });
            table.props[key] = Property::rw(definition, builtins.anyType);
            makers.emplace(key, makerOf(inner, definition));
        }
        if (root.made)
            for (const auto& [key, type] : root.made->leaves)
                if (type[0] == 'f') table.props.emplace(key, Property::rw(typed(type, Use::Read), builtins.anyType));
        table.props[kNewName] = Property::readonly(lookup(makers));
        table.props[kValueName] = Property::readonly(lookup(values));
        table.name = "typeof(" + at.type + ")";
        finish(root, std::move(table));
        if (tables.made) tables.madeToRead = readOnly(*tables.made);
        nameWholes();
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
        Location expression;
        Location key;
        std::optional<std::string> name;
        AstExpr* holder = nullptr;
        bool written = false;
        bool called = false;
    };
    std::map<Place, Site> sites;

    static Place placeOf(const Location& at) { return {at.begin.line, at.begin.column, at.end.line, at.end.column}; }
    void read(AstExpr* node, const Location& key, std::optional<std::string> name, AstExpr* holder) {
        Site& site = sites[placeOf(node->location)];
        site.expression = node->location;
        site.key = key;
        site.name = std::move(name);
        site.holder = holder;
    }
    void write(AstExpr* target) {
        if (target->is<AstExprIndexName>() || target->is<AstExprIndexExpr>()) sites[placeOf(target->location)].written = true;
    }
    bool visit(AstExprIndexName* node) override {
        if (node->index == kMakeName || node->index == kNewName) return true;
        read(node, node->indexLocation, node->index.value, node->expr);
        sites[placeOf(node->location)].called = node->op == ':';
        return true;
    }
    bool visit(AstExprIndexExpr* node) override {
        auto key = node->index->as<AstExprConstantString>();
        read(node, node->index->location, key ? std::optional<std::string>(std::in_place, key->value.data, key->value.size) : std::nullopt, node->expr);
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

struct MissedKey {
    TypeId table;
    std::string key;
};

bool isDeclaredElsewhere(const TypeError& error, const MissedKey& missed, const std::set<std::string>& kinds) {
    if (get<PropertyAccessViolation>(error)) return false;
    auto missing = get<MissingUnionProperty>(error);
    bool isMarked = false;
    for (TypeId option : missing ? missing->missing : optionsOf(missed.table)) {
        if (isNil(option)) continue;
        const std::vector<TypeId> parts = flattenIntersection(option);
        auto has = [&](auto test) {
            return std::any_of(parts.begin(), parts.end(), [&](TypeId part) {
                auto table = get<TableType>(follow(part));
                return table && test(*table);
            });
        };
        if (has([&](const TableType& table) { return table.props.count(missed.key) != 0; })) return false;
        const bool isFollowed = std::any_of(kinds.begin(), kinds.end(), [&](const std::string& kind) {
            return has([&](const TableType& table) { return std::find(table.tags.begin(), table.tags.end(), kElsewhereMark + kind + kNextPart + missed.key) != table.tags.end(); });
        });
        if (!isFollowed) return false;
        isMarked = true;
    }
    return isMarked;
}

bool isTable(TypeId type) {
    type = follow(type);
    auto parts = get<IntersectionType>(type);
    return get<TableType>(type) || get<MetatableType>(type) || (parts && std::any_of(begin(parts), end(parts), isTable));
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

struct TableOwners : TypeOnceVisitor {
    std::vector<TypeId> wanted;
    std::vector<std::string> path;
    std::optional<std::vector<std::string>> found;
    explicit TableOwners(TypeId wanted)
        : TypeOnceVisitor("TableOwners", true), wanted(optionsOf(wanted)) {}
    bool isWanted(TypeId type, const TableType& table) const {
        return std::any_of(wanted.begin(), wanted.end(), [&](TypeId option) {
            option = follow(option);
            if (type == option) return true;
            auto other = get<TableType>(option);
            return other && table.definitionLocation != Location() && table.definitionLocation == other->definitionLocation && table.definitionModuleName == other->definitionModuleName;
        });
    }
    void within(const std::string& part, TypeId type) {
        path.push_back(part);
        traverse(type);
        path.pop_back();
    }
    bool visit(TypeId type, const TableType& table) override {
        if (found) return false;
        if (isWanted(type, table)) {
            found = path;
            return false;
        }
        for (const auto& [key, property] : table.props)
            if (property.readTy) within(key, *property.readTy);
        if (table.indexer) within(kItem, table.indexer->indexResultType);
        return false;
    }
    bool visit(TypeId, const FunctionType&) override { return false; }
};

std::optional<FieldOwner> ownerWritten(AstExpr* holder) {
    std::vector<std::string> path;
    for (;;) {
        if (auto group = holder->as<AstExprGroup>()) holder = group->expr;
        else if (auto name = holder->as<AstExprIndexName>()) {
            path.push_back(name->index.value);
            holder = name->expr;
        } else if (auto index = holder->as<AstExprIndexExpr>()) {
            auto key = index->index->as<AstExprConstantString>();
            path.push_back(key ? std::string(key->value.data, key->value.size) : kItem);
            holder = index->expr;
        } else {
            auto global = holder->as<AstExprGlobal>();
            if (!global) return std::nullopt;
            std::reverse(path.begin(), path.end());
            return FieldOwner{global->name.value, std::move(path)};
        }
    }
}

bool hasInferredItems(const TableType& given, const TableType* wanted) {
    return wanted && std::count(wanted->tags.begin(), wanted->tags.end(), kItemMark) != 0 && wanted->indexer && given.indexer && given.indexer->isReadOnly && follow(given.indexer->indexResultType) == follow(wanted->indexer->indexResultType);
}

TypeId withoutItems(TableType table, Module& module) {
    table.indexer = std::nullopt;
    return module.internalTypes->addType(std::move(table));
}

std::optional<MissedKey> missedKey(const TypeError& error) {
    if (auto unknown = get<UnknownProperty>(error)) return MissedKey{unknown->table, unknown->key};
    if (auto unknown = get<UnknownPropButFoundLikeProp>(error)) return MissedKey{unknown->table, unknown->key};
    if (auto unknown = get<CannotExtendTable>(error); unknown && unknown->context == CannotExtendTable::Property)
        return MissedKey{unknown->tableType, unknown->prop};
    if (auto locked = get<PropertyAccessViolation>(error); locked && locked->context == PropertyAccessViolation::CannotWrite) return MissedKey{locked->table, locked->key};
    if (auto missing = get<MissingUnionProperty>(error)) return MissedKey{missing->type, missing->key};
    return std::nullopt;
}

}

bool DefinitionTypes::setShape(const std::string& type, const std::string& shape) {
    auto found = kinds.find(type);
    if (found == kinds.end() ? shape.empty() : found->second.text == shape) return false;
    if (found != kinds.end()) kinds.erase(found);
    if (shape.empty()) return true;
    Kind kind;
    kind.version = ++nextVersion;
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

KindVersion DefinitionTypes::versionOf(const std::string& name, const AnnotationTypes& written) const {
    auto kind = kinds.find(name);
    return kind == kinds.end() ? KindVersion{} : KindVersion{kind->second.version, kind->second.inputs(written)};
}

const ShapeLevel* DefinitionTypes::shapeOf(const HeldDefinition& held) const {
    auto found = kinds.find(held.first);
    if (found == kinds.end()) return nullptr;
    const Kind& kind = found->second;
    if (held.second != kDefaultsName) {
        auto definition = kind.shape.inner.find(held.second);
        return definition == kind.shape.inner.end() ? nullptr : &definition->second;
    }
    if (kind.shape.made && !kind.anyOfKind) {
        auto all = std::make_shared<ShapeLevel>();
        addLevel(*all, *kind.shape.made);
        for (const auto& [name, definition] : kind.shape.inner) addLevel(*all, definition);
        kind.anyOfKind = std::move(all);
    }
    return kind.anyOfKind.get();
}

void DefinitionTypes::keepTablesOf(const std::vector<AnnotationTypes>& passes) {
    for (auto& [name, kind] : kinds) {
        std::set<AnnotationInputs> used{kind.inputs({})};
        for (const AnnotationTypes& pass : passes) used.insert(kind.inputs(pass));
        for (auto* made : {&kind.typed, &kind.untyped})
            for (auto tables = made->begin(); tables != made->end();) tables = used.count(tables->first) ? std::next(tables) : made->erase(tables);
    }
}

void DefinitionTypes::forgetTypes() {
    heldKinds = nullptr;
    made.clear();
    for (auto& [type, kind] : kinds) {
        kind.untyped.clear();
        kind.typed.clear();
    }
}

std::shared_ptr<DefinitionTables> DefinitionTypes::tablesOf(const std::string& name, Kind& kind, const AnnotationTypes& written, bool typed, const BuiltinTypes& builtins, TypeId storyText) {
    AnnotationInputs given = kind.inputs(written);
    std::shared_ptr<DefinitionTables>& tables = (typed ? kind.typed : kind.untyped)[given];
    if (tables && std::all_of(tables->named.begin(), tables->named.end(), [&](const auto& named) { return named.second == versionOf(named.first, written); })) return tables;
    tables = std::make_shared<DefinitionTables>();
    tables->serial = nextSerial++;
    tables->annotations = std::move(given);
    auto annotation = [&](const std::string& document, const std::string& text) -> std::optional<TypeId> {
        auto found = written.find(document);
        if (found == written.end() || !found->second) return std::nullopt;
        auto local = found->second->values.find(kAnnotationMark + text);
        return local == found->second->values.end() ? std::nullopt : std::optional<TypeId>(local->second.typeId);
    };
    TableBuilder builder{*tables, builtins, storyText, {name, {}, {}}, annotation, {}, [&](TypeId type) { return levelOf(type, true); }, [&](TypeId type) { return madeToRead(type); }};
    if (kind.shape.store) builder.storeFields(kind.shape);
    else if (!typed) {
        auto isCurrent = [&](const auto& named) { return named.second == versionOf(named.first, written); };
        if (!heldKinds || !std::all_of(heldKinds->named.begin(), heldKinds->named.end(), isCurrent)) {
            heldKinds = std::make_shared<HeldKinds>();
            heldKinds->serial = nextSerial++;
            made[heldKinds->serial] = heldKinds;
        }
        const std::shared_ptr<HeldKinds> held = heldKinds;
        tables->held = held;
        std::set<HeldDefinitions> own;
        std::set<HeldDefinitions>* reads = &own;
        std::deque<HeldDefinitions> pending;
        builder.shapeOf = [&](const HeldDefinition& definition) {
            reads->insert({definition});
            held->named.emplace(definition.first, versionOf(definition.first, written));
            return shapeOf(definition);
        };
        builder.heldTable = [&](const HeldDefinitions& definitions) {
            reads->insert(definitions);
            auto [found, isNew] = held->tables.emplace(definitions, nullptr);
            if (isNew) {
                found->second = held->arena.addType(TableType{});
                pending.push_back(definitions);
            }
            return found->second;
        };
        builder.fillHeldTables = [&] {
            for (; !pending.empty(); pending.pop_front()) {
                const HeldDefinitions definitions = pending.front();
                reads = &held->reads[definitions];
                TableBuilder inner{*held, builtins, storyText, {definitions[0].first, {definitions[0].second}, {}}, annotation, {}, builder.definitionAt, builder.madeToRead, builder.shapeOf, builder.heldTable};
                inner.fillHeld(held->tables.at(definitions), definitions);
            }
            reads = &own;
        };
        builder.withoutTypes(kind.shape);
        std::vector<HeldDefinitions> open(own.begin(), own.end());
        while (!open.empty()) {
            const HeldDefinitions definitions = open.back();
            open.pop_back();
            for (const HeldDefinition& definition : definitions) tables->named.emplace(definition.first, held->named.at(definition.first));
            if (auto found = held->reads.find(definitions); found != held->reads.end())
                for (const HeldDefinitions& next : found->second)
                    if (own.insert(next).second) open.push_back(next);
        }
    }
    else {
        tables->typed = true;
        builder.anyDefinition = shapeOf({name, kDefaultsName});
        builder.withTypes(kind.shape);
    }
    for (auto known = made.begin(); known != made.end();) known = known->second.expired() ? made.erase(known) : std::next(known);
    made[tables->serial] = tables;
    return tables;
}

std::optional<DefinitionScope> DefinitionTypes::scopeFor(const AnnotationTypes& written, bool typed, const std::set<std::string>& mentions, const ScopePtr& visible, const ScopePtr& program,
    AstNameTable& names, const BuiltinTypes& builtins, TypeId storyText) {
    std::optional<DefinitionScope> found;
    for (const std::string& name : mentions) {
        auto kind = kinds.find(name);
        if (kind == kinds.end()) continue;
        const bool isStore = kind->second.shape.store;
        if (isStore && typed) continue;
        Symbol symbol(names.getOrAdd(name.c_str()));
        if (!program->bindings.count(symbol) || (!isStore && visible != program && visible->bindings.count(symbol))) continue;
        auto tables = tablesOf(name, kind->second, written, typed, builtins, storyText);
        if (!found) {
            found.emplace(DefinitionScope{std::make_shared<Scope>(visible), {}, {}, {}});
            found->scope->builtinTypeNames = visible->builtinTypeNames;
        }
        found->scope->bindings[symbol] = Binding{tables->table, Location()};
        if (tables->made && program->privateTypeBindings.count(name)) found->scope->privateTypeBindings[name] = TypeFun{*tables->made};
        for (const auto& [kind, version] : tables->named) found->named.insert(kind);
        found->tables.push_back(std::move(tables));
        found->kinds.insert(name);
    }
    return found;
}

void DefinitionTypes::dropPropertyErrors(Module& module, const SourceModule& source) const {
    std::optional<IndexedKeys> indexed;
    auto isTableMethod = [&](const TypeError& error, const MissedKey& missed) {
        const std::vector<TypeId> holders = optionsOf(missed.table);
        if (!std::all_of(holders.begin(), holders.end(), isTable) || !kTableMethods.count(missed.key)) return false;
        if (!indexed) source.root->visit(&indexed.emplace());
        auto site = indexed->sites.find(IndexedKeys::placeOf(error.location));
        return site != indexed->sites.end() && site->second.called;
    };
    auto isKeyOfSome = [&](const TypeError& error, const MissedKey& missed) {
        auto lacking = get<MissingUnionProperty>(error);
        bool isDeclared = false;
        bool isKnown = lacking != nullptr;
        bool isFromFile = false;
        bool isMissing = false;
        for (TypeId holder : lacking ? lacking->missing : optionsOf(missed.table)) {
            holder = follow(holder);
            auto table = get<TableType>(holder);
            auto primitive = get<PrimitiveType>(holder);
            if (primitive && primitive->type == PrimitiveType::NilType) continue;
            if (table && table->props.count(missed.key)) {
                isKnown = true;
                continue;
            }
            const DefinitionLevel* level = levelOf(holder, true);
            const ShapeLevel* shape = level && level->path.size() == 1 ? shapeOf({level->type, level->path[0]}) : nullptr;
            const bool isOfFile = shape && shape->fromFile.count(missed.key);
            const bool isAllowed = isOfFile || (shape && (shape->open || shape->leaves.count(missed.key) || shape->inner.count(missed.key)));
            isFromFile = isFromFile || isOfFile;
            isDeclared = isDeclared || isAllowed;
            isMissing = isMissing || !isAllowed;
        }
        return isDeclared && !(isMissing && (isKnown || isFromFile));
    };
    auto isReportedApart = [&](const TypeError& error) {
        if (auto called = get<CannotCallNonFunction>(error)) {
            const std::vector<TypeId> options = optionsOf(called->ty);
            return options.size() > 1 && std::all_of(options.begin(), options.end(), [](TypeId option) { return get<FunctionType>(follow(option)) != nullptr; }) &&
                   std::any_of(options.begin(), options.end(), [&](TypeId option) { return isDefinitionFunction(option); });
        }
        auto missed = missedKey(error);
        return missed && (missed->key == kMakeName || missed->key == kValueName || missed->key == kNewName || levelOf(missed->table, true) || isTableMethod(error, *missed) || isKeyOfSome(error, *missed));
    };
    module.errors.erase(std::remove_if(module.errors.begin(), module.errors.end(), isReportedApart), module.errors.end());
}

std::map<const TypeError*, MissedField> DefinitionTypes::missedFields(const Module& module, const SourceModule& source, const UnitExports* environment) const {
    std::map<const TypeError*, MissedField> fields;
    std::optional<IndexedKeys> indexed;
    for (const TypeError& error : module.errors) {
        auto missed = missedKey(error);
        if (!missed || levelOf(missed->table, true)) continue;
        MissedField field{missed->key, {}};
        if (!indexed) source.root->visit(&indexed.emplace());
        auto site = indexed->sites.find(IndexedKeys::placeOf(error.location));
        if (site != indexed->sites.end())
            if (auto owner = ownerWritten(site->second.holder)) field.owners.push_back(std::move(*owner));
        auto add = [&](const std::string& name, TypeId type) {
            TableOwners owners(missed->table);
            owners.traverse(type);
            if (owners.found) field.owners.push_back({name, std::move(*owners.found)});
        };
        if (environment) {
            for (const auto& [name, binding] : environment->values) add(name, binding.typeId);
        } else {
            for (const auto& [symbol, binding] : module.getModuleScope()->bindings)
                if (!symbol.local) add(symbol.c_str(), binding.typeId);
        }
        if (!field.owners.empty()) fields.emplace(&error, std::move(field));
    }
    return fields;
}

void DefinitionTypes::leaveOutGivenItems(Module& module) {
    auto lacksNothing = [&](TypeError& error) {
        auto missing = get_if<MissingProperties>(&error.data);
        auto wanted = missing ? get<TableType>(follow(missing->superType)) : nullptr;
        auto given = missing ? get<TableType>(follow(missing->subType)) : nullptr;
        if (!wanted || !given || !given->indexer || !TableBuilder::isOfItems(*given->indexer)) return false;
        if (hasInferredItems(*given, wanted)) {
            missing->subType = withoutItems(*given, module);
            return false;
        }
        auto isGiven = [&](const std::string& name) {
            auto property = wanted->props.find(name);
            return property != wanted->props.end() && isMarkedItem(property->second);
        };
        std::vector<Name>& names = missing->properties;
        names.erase(std::remove_if(names.begin(), names.end(), isGiven), names.end());
        return names.empty();
    };
    module.errors.erase(std::remove_if(module.errors.begin(), module.errors.end(), lacksNothing), module.errors.end());
}

void DefinitionTypes::nameBlocks(Module& module) const {
    leaveOutGivenItems(module);
    for (TypeError& error : module.errors) {
        auto mismatch = get_if<TypeMismatch>(&error.data);
        if (!mismatch) continue;
        TypeId wanted = follow(mismatch->wantedType);
        if (auto given = get<TableType>(follow(mismatch->givenType)); given && hasInferredItems(*given, get<TableType>(wanted))) {
            mismatch->givenType = withoutItems(*given, module);
        }
        auto owner = std::find_if(made.begin(), made.end(), [&](const auto& entry) {
            auto tables = entry.second.lock();
            return tables && &tables->arena == wanted->owningArena;
        });
        if (owner == made.end()) continue;
        auto tables = owner->second.lock();
        if (tables->notNil) mismatch->reason = withoutReasons(mismatch->reason, [](const std::string& reason) { return reason.find(kNotNilShown) != std::string::npos; });
        if (isTable(mismatch->givenType) || !tables->blocks.count(wanted)) continue;
        TypeMismatch named = *mismatch;
        named.wantedType = tables->blocks.at(wanted);
        error.data = std::move(named);
    }
}

void DefinitionTypes::dropRepeated(Module& module, const std::vector<UndeclaredProperty>& undeclared, const std::set<std::string>& kinds) {
    auto isReported = [&](const TypeError& error) {
        auto missed = missedKey(error);
        return missed && (isDeclaredElsewhere(error, *missed, kinds) || std::any_of(undeclared.begin(), undeclared.end(), [&](const UndeclaredProperty& property) { return property.key == missed->key && property.expression == error.location; }));
    };
    module.errors.erase(std::remove_if(module.errors.begin(), module.errors.end(), isReported), module.errors.end());
}

bool DefinitionTypes::isDefinitionFunction(TypeId type) const {
    return std::any_of(made.begin(), made.end(), [&](const auto& entry) {
        auto tables = entry.second.lock();
        return tables && tables->functions.count(follow(type));
    });
}

const DefinitionLevel* DefinitionTypes::levelOf(TypeId type, bool typed) const {
    type = follow(type);
    if (auto parts = get<IntersectionType>(type)) {
        for (TypeId part : parts->parts)
            if (auto level = levelOf(part, typed)) return level;
        return nullptr;
    }
    auto [tables, index] = holderOf(type);
    return tables && tables->typed == typed ? &tables->levels[index] : nullptr;
}

std::optional<TypeId> DefinitionTypes::madeToRead(TypeId type) const {
    type = follow(type);
    auto tables = holderOf(type).first;
    return tables && tables->madeToRead && (type == *tables->made || type == *tables->madeToRead) ? tables->madeToRead : std::nullopt;
}

std::pair<std::shared_ptr<const DefinitionTables>, std::size_t> DefinitionTypes::holderOf(TypeId type) const {
    auto table = get<TableType>(type);
    if (!table) return {};
    auto tag = std::find_if(table->tags.begin(), table->tags.end(), [](const std::string& tag) { return tag.compare(0, kLevelMark.size(), kLevelMark) == 0; });
    if (tag == table->tags.end()) return {};
    std::istringstream mark(tag->substr(kLevelMark.size()));
    std::size_t serial, index;
    mark >> serial >> index;
    auto found = made.find(serial);
    return {found == made.end() ? nullptr : found->second.lock(), index};
}

TypeId DefinitionTypes::kindLacking(TypeId type, const std::string& key) const {
    TypeId kind = nullptr;
    for (TypeId part : flattenIntersection(type)) {
        part = follow(part);
        const DefinitionLevel* level = levelOf(part);
        if (!level || !level->holdsDefinitions) {
            if (mayHaveKey(part, key)) return nullptr;
        } else if (get<TableType>(part)->props.count(key)) return nullptr;
        else if (!kind) kind = part;
    }
    return kind;
}

std::vector<UndeclaredProperty> DefinitionTypes::undeclaredIn(const Module& module, const SourceModule& source) const {
    std::map<IndexedKeys::Place, UndeclaredProperty> found;
    IndexedKeys indexed;
    source.root->visit(&indexed);
    std::optional<OtherValues> others;
    auto mayComeFromElsewhere = [&](const DefinitionLevel* level, const std::string& key, const Location& where, AstExpr* holder) {
        if (!others) source.root->visit(&others.emplace(*this, module, source));
        return others->haveKey(level, key, where) && others->mayBeIn(holder);
    };
    for (const TypeError& error : module.errors) {
        auto missed = missedKey(error);
        const DefinitionLevel* level = missed ? levelOf(missed->table) : nullptr;
        if (!level) continue;
        auto site = indexed.sites.find(IndexedKeys::placeOf(error.location));
        if (site == indexed.sites.end() || (site->second.called && kTableMethods.count(missed->key))) continue;
        if (mayComeFromElsewhere(level, missed->key, error.location, site->second.holder)) continue;
        const Location& at = site->second.key;
        found.emplace(IndexedKeys::placeOf(at), UndeclaredProperty{at, error.location, *level, missed->key, site->second.written});
    }
    for (const auto& [place, site] : indexed.sites) {
        const TypeId* held = site.name ? module.astTypes.find(site.holder) : nullptr;
        TypeId kind = held ? kindLacking(*held, *site.name) : nullptr;
        if (!kind || (site.called && kTableMethods.count(*site.name))) continue;
        const DefinitionLevel* level = levelOf(kind);
        if (mayComeFromElsewhere(level, *site.name, site.expression, site.holder)) continue;
        found.emplace(IndexedKeys::placeOf(site.key), UndeclaredProperty{site.key, site.expression, *level, *site.name, site.written});
    }
    std::vector<UndeclaredProperty> undeclared;
    for (auto& [place, property] : found) undeclared.push_back(std::move(property));
    return undeclared;
}

}
