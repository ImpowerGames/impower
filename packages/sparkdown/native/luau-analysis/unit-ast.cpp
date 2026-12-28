#include "unit-ast.h"
#include "Luau/Allocator.h"
#include "Luau/Ast.h"
#include "Luau/Error.h"
#include <algorithm>
#include <cstring>
#include <memory>
#include <stdexcept>
#include <type_traits>
#include <utility>
#include <vector>

namespace SparkdownAnalysis {

using namespace Luau;

const char* const kAnyValueName = "\x01" "any";
const char* const kStringValueName = "\x01" "string";
const char* const kStoryTextValueName = "\x01" "StoryText";
const char* const kMakeName = "\x01" "make";
const char* const kValueName = "\x01" "value";
const char* const kNewName = "\x01" "new";
const char* const kDefaultsName = "$default";
const char* const kAnnotationMark = "\x04";

namespace {

constexpr std::uint32_t kFormat = 4;

enum class StoryUse : std::uint32_t {
    ForDefinitions,
    ForTypes,
    ForLists,
    Count,
};

struct Holes : AstVisitor {
    std::vector<UnfinishedMember> unfinished;

    bool visit(AstExprError* hole) override {
        auto member = hole->expressions.size == 1 ? hole->expressions.data[0]->as<AstExprIndexName>() : nullptr;
        if (!member) return true;
        hole->expressions.data[0] = member->expr;
        unfinished.push_back({hole, member});
        return true;
    }
};

enum class Tag : std::uint32_t {
    Absent,
    ExprGroup,
    ExprConstantNil,
    ExprConstantBool,
    ExprConstantNumber,
    ExprConstantString,
    ExprLocal,
    ExprGlobal,
    ExprVarargs,
    ExprCall,
    ExprIndexName,
    ExprIndexExpr,
    ExprFunction,
    ExprTable,
    ExprUnary,
    ExprBinary,
    ExprTypeAssertion,
    ExprIfElse,
    ExprInterpString,
    ExprInstantiate,
    ExprError,
    StatBlock,
    StatIf,
    StatWhile,
    StatRepeat,
    StatBreak,
    StatContinue,
    StatReturn,
    StatExpr,
    StatLocal,
    StatFor,
    StatForIn,
    StatAssign,
    StatCompoundAssign,
    StatFunction,
    StatLocalFunction,
    StatTypeAlias,
    StatTypeFunction,
    StatDeclareGlobal,
    StatDeclareFunction,
    StatDeclareExternType,
    StatError,
    TypeReference,
    TypeTable,
    TypeFunction,
    TypeTypeof,
    TypeOptional,
    TypeUnion,
    TypeIntersection,
    TypeError,
    TypeSingletonBool,
    TypeSingletonString,
    TypeGroup,
    TypePackExplicit,
    TypePackVariadic,
    TypePackGeneric,
    Attr,
    GenericType,
    GenericTypePack,
    AnyValue,
    StringValue,
    StoryTextValue,
    NewValue,
    Count,
};

class Decoder {
public:
    Decoder(const std::uint8_t* data, std::size_t size, const std::string& moduleName)
        : at(data)
        , end(data + size)
        , source(std::make_shared<SourceModule>()) {
        source->name = moduleName;
        source->humanReadableName = moduleName;
        source->type = SourceCode::Module;
    }

    UnitAst run() {
        if (number() != kFormat) fail("Unsupported unit AST format");
        std::uint32_t count = number();
        strings.reserve(count);
        for (std::uint32_t i = 0; i < count; ++i) {
            std::uint32_t length = number();
            strings.emplace_back(reinterpret_cast<const char*>(take(length)), length);
        }
        source->root = node<AstStatBlock>();
        if (!source->root || at != end) fail("Incomplete unit AST");
        findUnfollowed();
        return {source, std::move(reading)};
    }

private:
    const std::uint8_t* at;
    const std::uint8_t* end;
    std::shared_ptr<SourceModule> source;
    std::vector<std::string_view> strings;
    std::vector<AstLocal*> locals;
    DefinitionReading reading;
    using Values = AstArray<AstExpr*>;
    std::vector<Values> returned;
    std::vector<std::pair<AstExprFunction*, std::vector<Values>>> results;

    [[noreturn]] static void fail(const char* message) { throw std::runtime_error(message); }

    const std::uint8_t* take(std::size_t size) {
        if (std::size_t(end - at) < size) fail("Truncated unit AST");
        auto start = at;
        at += size;
        return start;
    }
    std::uint32_t number() {
        std::uint32_t value = 0;
        for (unsigned shift = 0; shift < 35; shift += 7) {
            std::uint8_t byte = *take(1);
            value |= std::uint32_t(byte & 127) << shift;
            if (byte < 128) return value;
        }
        fail("Invalid unit AST number");
    }
    template<class Enum> Enum choice(std::uint32_t count) {
        std::uint32_t value = number();
        if (value >= count) fail("Invalid unit AST choice");
        return Enum(value);
    }
    bool flag() { return choice<int>(2) != 0; }
    double real() {
        double value;
        std::memcpy(&value, take(sizeof value), sizeof value);
        return value;
    }
    Position position() {
        std::uint32_t line = number();
        return Position(line, number());
    }
    Location location() {
        Position begin = position();
        return Location(begin, position());
    }
    std::optional<Location> optionalLocation() { return flag() ? std::optional<Location>(location()) : std::nullopt; }

    std::string_view text() {
        std::uint32_t index = number();
        if (index >= strings.size()) fail("Invalid unit AST string");
        return strings[index];
    }
    AstName name() {
        std::string_view value = text();
        return source->names->getOrAdd(value.data(), value.size());
    }
    std::optional<AstName> optionalName() { return flag() ? std::optional<AstName>(name()) : std::nullopt; }
    AstArray<char> characters() {
        std::string_view value = text();
        auto data = static_cast<char*>(source->allocator->allocate(value.size() + 1));
        std::copy(value.begin(), value.end(), data);
        data[value.size()] = 0;
        return {data, value.size()};
    }

    template<class T> AstArray<T> copy(const std::vector<T>& values) {
        if (values.empty()) return {nullptr, 0};
        auto data = static_cast<T*>(source->allocator->allocate(values.size() * sizeof(T)));
        std::uninitialized_copy(values.begin(), values.end(), data);
        return {data, values.size()};
    }
    template<class Read> auto list(Read read) {
        std::uint32_t count = number();
        std::vector<decltype(read())> values;
        values.reserve(std::min<std::size_t>(count, std::size_t(end - at)));
        for (std::uint32_t i = 0; i < count; ++i) values.push_back(read());
        return copy(values);
    }
    template<class T> AstArray<T*> nodes() {
        return list([&] { return required<T>(); });
    }
    AstArray<AstLocal*> localList() {
        return list([&] { return requiredLocal(); });
    }

    template<class T> T* node() {
        AstNode* value = read();
        if (!value) return nullptr;
        T* typed = nullptr;
        if constexpr (std::is_same_v<T, AstExpr>) typed = value->asExpr();
        else if constexpr (std::is_same_v<T, AstStat>) typed = value->asStat();
        else if constexpr (std::is_same_v<T, AstType>) typed = value->asType();
        else if constexpr (std::is_same_v<T, AstTypePack>) {
            if (value->is<AstTypePackExplicit>() || value->is<AstTypePackVariadic>() || value->is<AstTypePackGeneric>())
                typed = static_cast<AstTypePack*>(value);
        } else typed = value->as<T>();
        if (!typed) fail("Unexpected unit AST node");
        return typed;
    }
    template<class T> T* required() {
        T* value = node<T>();
        if (!value) fail("Missing unit AST node");
        return value;
    }
    AstLocal* local() {
        std::uint32_t id = number();
        if (id == 0) return nullptr;
        if (id <= locals.size()) return locals[id - 1];
        if (id != locals.size() + 1) fail("Invalid unit AST local");
        AstName localName = name();
        Location where = location();
        auto value = source->allocator->alloc<AstLocal>(localName, where, nullptr, 0, 0, nullptr, false);
        locals.push_back(value);
        value->functionDepth = number();
        value->loopDepth = number();
        value->isConst = flag();
        value->isExported = flag();
        value->shadow = local();
        value->annotation = node<AstType>();
        return value;
    }
    AstLocal* requiredLocal() {
        AstLocal* value = local();
        if (!value) fail("Missing unit AST local");
        return value;
    }
    AstTypeList typeList() {
        auto types = nodes<AstType>();
        return {types, node<AstTypePack>()};
    }
    AstArray<AstTypeOrPack> typesOrPacks() {
        return list([&] {
            AstTypeOrPack value;
            if (flag()) value.typePack = required<AstTypePack>();
            else value.type = required<AstType>();
            return value;
        });
    }
    AstArgumentName argumentName() {
        AstName argument = name();
        return {argument, location()};
    }
    AstTableAccess access() {
        std::uint32_t value = number();
        if (value < 1 || value > 3) fail("Invalid unit AST table access");
        return AstTableAccess(value);
    }
    AstTableIndexer* indexer() {
        if (!flag()) return nullptr;
        auto value = source->allocator->alloc<AstTableIndexer>();
        value->indexType = required<AstType>();
        value->resultType = required<AstType>();
        value->location = location();
        value->access = access();
        value->accessLocation = optionalLocation();
        return value;
    }
    AstExprGroup* sparkdownValue(const Location& where, const char* callee) {
        Allocator& a = *source->allocator;
        auto operands = nodes<AstExpr>();
        AstExpr* function = a.alloc<AstExprGlobal>(Location{where.begin, where.begin}, source->names->getOrAdd(callee));
        AstExpr* call = a.alloc<AstExprCall>(where, function, operands, false, AstArray<AstTypeOrPack>{}, where);
        return a.alloc<AstExprGroup>(where, call);
    }
    AstExprGroup* newValue(const Location& where) {
        Allocator& a = *source->allocator;
        AstExprGroup* value = sparkdownValue(where, kAnyValueName);
        AstExpr* any = value->expr;
        AstName name = source->names->getOrAdd(kMakeName);
        AstExpr* definition = required<AstExpr>();
        AstExpr* made = a.alloc<AstExprIndexName>(where, definition, name, where, where.begin, '.');
        AstExpr* typed = definition->is<AstExprGlobal>() ? made : definition;
        AstExpr* root = definition;
        while (auto path = root->as<AstExprIndexName>()) root = path->expr;
        auto kind = root->as<AstExprGlobal>();
        const AstArray<AstExpr*> args = any->as<AstExprCall>()->args;
        if (args.size > 0) {
            auto withArguments = [&](AstExpr* result) {
                std::vector<AstExprTable::Item> items;
                for (AstExpr* arg : args) items.push_back({AstExprTable::Item::Kind::List, nullptr, arg});
                AstExpr* key = a.alloc<AstExprConstantString>(where, AstArray<char>{const_cast<char*>(name.value), std::strlen(name.value)}, AstExprConstantString::QuoteStyle::QuotedSimple);
                items.push_back({AstExprTable::Item::Kind::Record, key, result});
                return a.alloc<AstExprIndexName>(where, a.alloc<AstExprTable>(where, copy(items)), name, where, where.begin, '.');
            };
            const bool isMade = typed == made;
            made = withArguments(made);
            typed = isMade ? made : withArguments(typed);
        }
        auto named = definition->as<AstExprIndexName>();
        if (kind && (definition == kind || (named && named->expr == kind))) {
            AstExpr* makers = a.alloc<AstExprIndexName>(where, kind, source->names->getOrAdd(kNewName), where, where.begin, '.');
            AstExpr* maker = a.alloc<AstExprIndexName>(where, makers, named ? named->index : source->names->getOrAdd(kDefaultsName), where, where.begin, '.');
            typed = a.alloc<AstExprCall>(where, maker, args, false, AstArray<AstTypeOrPack>{}, where);
        }
        reading.newValues.push_back({value, any, made, typed, definition, kind ? kind->name.value : nullptr});
        return value;
    }
    void findUnfollowed() {
        if (results.empty()) return;
        std::vector<ReturnsAny> found;
        {
            ReadForDefinitions forDefinitions(reading);
            KnownValues values;
            source->root->visit(&values);
            for (const auto& [function, returns] : results) {
                const Values& first = returns.front();
                if (returns.size() == 1 && std::all_of(first.begin(), first.end(), [&](AstExpr* value) { return values.isKnown(value); })) continue;
                const Position at = function->location.begin;
                found.push_back({function, anyPack(Location(at, at))});
            }
        }
        reading.unfollowed = std::move(found);
    }
    AstTypePack* anyPack(const Location& where) {
        Allocator& a = *source->allocator;
        AstType* any = a.alloc<AstTypeReference>(where, std::nullopt, source->names->getOrAdd("any"), std::nullopt, where);
        return a.alloc<AstTypePackVariadic>(where, any);
    }
    AstStat* forgottenLocals() {
        Allocator& a = *source->allocator;
        std::vector<AstExpr*> targets, values;
        Location where;
        for (AstLocal* local : localList()) {
            where = local->location;
            targets.push_back(a.alloc<AstExprLocal>(where, local, false));
            values.push_back(a.alloc<AstExprGlobal>(where, source->names->getOrAdd(kAnyValueName)));
        }
        return a.alloc<AstStatAssign>(where, copy(targets), copy(values));
    }
    void storyStatements(AstStatBlock* block) {
        std::uint32_t count = number();
        if (count == 0) return;
        const AstArray<AstStat*> own = block->body;
        std::vector<AstStat*> all, reads;
        Holes holes;
        std::size_t next = 0;
        auto addOwn = [&](std::size_t end) {
            for (; next < end; ++next) {
                all.push_back(own.data[next]);
                reads.push_back(own.data[next]);
            }
        };
        for (std::uint32_t i = 0; i < count; ++i) {
            std::size_t before = number();
            if (before < next || before > own.size) fail("Invalid unit AST story statement");
            addOwn(before);
            AstExpr* expr = node<AstExpr>();
            if (!expr) {
                all.push_back(forgottenLocals());
                continue;
            }
            const StoryUse use = choice<StoryUse>(std::uint32_t(StoryUse::Count));
            if (use == StoryUse::ForLists) expr->visit(&holes);
            AstStat* stat = source->allocator->alloc<AstStatExpr>(expr->location, expr);
            all.push_back(stat);
            if (use != StoryUse::ForDefinitions) reads.push_back(stat);
        }
        addOwn(own.size);
        reading.storyBlocks.push_back({block, own, copy(all), copy(reads), std::move(holes.unfinished)});
    }

    AstNode* read() {
        Tag tag = choice<Tag>(std::uint32_t(Tag::Count));
        if (tag == Tag::Absent) return nullptr;
        Location where = location();
        AstNode* value = readNode(tag, where);
        if (AstStat* stat = value->asStat()) stat->hasSemicolon = flag();
        return value;
    }

    AstNode* readNode(Tag tag, const Location& where) {
        Allocator& a = *source->allocator;
        switch (tag) {
        case Tag::ExprGroup:
            return a.alloc<AstExprGroup>(where, required<AstExpr>());
        case Tag::ExprConstantNil:
            return a.alloc<AstExprConstantNil>(where);
        case Tag::ExprConstantBool:
            return a.alloc<AstExprConstantBool>(where, flag());
        case Tag::ExprConstantNumber: {
            double value = real();
            return a.alloc<AstExprConstantNumber>(where, value, flag() ? ConstantNumberParseResult::Malformed : ConstantNumberParseResult::Ok);
        }
        case Tag::ExprConstantString: {
            auto value = characters();
            return a.alloc<AstExprConstantString>(where, value, choice<AstExprConstantString::QuoteStyle>(4));
        }
        case Tag::ExprLocal: {
            auto value = requiredLocal();
            return a.alloc<AstExprLocal>(where, value, flag());
        }
        case Tag::ExprGlobal:
            return a.alloc<AstExprGlobal>(where, name());
        case Tag::ExprVarargs:
            return a.alloc<AstExprVarargs>(where);
        case Tag::ExprCall: {
            auto function = required<AstExpr>();
            auto arguments = nodes<AstExpr>();
            bool self = flag();
            auto types = typesOrPacks();
            return a.alloc<AstExprCall>(where, function, arguments, self, types, location());
        }
        case Tag::ExprIndexName: {
            auto expr = required<AstExpr>();
            auto index = name();
            auto indexLocation = location();
            auto operatorPosition = position();
            return a.alloc<AstExprIndexName>(where, expr, index, indexLocation, operatorPosition, flag() ? ':' : '.');
        }
        case Tag::ExprIndexExpr: {
            auto expr = required<AstExpr>();
            return a.alloc<AstExprIndexExpr>(where, expr, required<AstExpr>());
        }
        case Tag::ExprFunction: {
            auto attributes = nodes<AstAttr>();
            auto generics = nodes<AstGenericType>();
            auto genericPacks = nodes<AstGenericTypePack>();
            auto self = local();
            auto arguments = localList();
            bool vararg = flag();
            auto varargLocation = location();
            auto varargAnnotation = node<AstTypePack>();
            auto returnAnnotation = node<AstTypePack>();
            auto functionDepth = number();
            auto debugname = name();
            auto argLocation = optionalLocation();
            auto outerReturns = std::exchange(returned, {});
            auto body = required<AstStatBlock>();
            auto returns = std::exchange(returned, outerReturns);
            auto function = a.alloc<AstExprFunction>(where, attributes, generics, genericPacks, self, arguments, vararg, varargLocation, body, functionDepth,
                debugname, returnAnnotation, varargAnnotation, argLocation);
            if (!returns.empty() && !returnAnnotation) results.emplace_back(function, std::move(returns));
            return function;
        }
        case Tag::ExprTable:
            return a.alloc<AstExprTable>(where, list([&] {
                auto kind = choice<AstExprTable::Item::Kind>(3);
                auto key = node<AstExpr>();
                if (!key != (kind == AstExprTable::Item::Kind::List)) fail("Invalid unit AST table item");
                return AstExprTable::Item{kind, key, required<AstExpr>()};
            }));
        case Tag::ExprUnary: {
            auto op = choice<AstExprUnary::Op>(3);
            return a.alloc<AstExprUnary>(where, op, required<AstExpr>());
        }
        case Tag::ExprBinary: {
            auto op = choice<AstExprBinary::Op>(AstExprBinary::Op__Count);
            auto left = required<AstExpr>();
            return a.alloc<AstExprBinary>(where, op, left, required<AstExpr>());
        }
        case Tag::ExprTypeAssertion: {
            auto expr = required<AstExpr>();
            return a.alloc<AstExprTypeAssertion>(where, expr, required<AstType>());
        }
        case Tag::ExprIfElse: {
            auto condition = required<AstExpr>();
            bool hasThen = flag();
            auto trueExpr = required<AstExpr>();
            bool hasElse = flag();
            return a.alloc<AstExprIfElse>(where, condition, hasThen, trueExpr, hasElse, required<AstExpr>());
        }
        case Tag::ExprInterpString: {
            auto parts = list([&] { return characters(); });
            auto expressions = nodes<AstExpr>();
            if (parts.size != expressions.size + 1) fail("Invalid unit AST interpolated string");
            return a.alloc<AstExprInterpString>(where, parts, expressions);
        }
        case Tag::ExprInstantiate: {
            auto expr = required<AstExpr>();
            return a.alloc<AstExprInstantiate>(where, expr, typesOrPacks());
        }
        case Tag::ExprError: {
            auto expressions = nodes<AstExpr>();
            return a.alloc<AstExprError>(where, expressions, number());
        }
        case Tag::StatBlock: {
            auto body = nodes<AstStat>();
            auto block = a.alloc<AstStatBlock>(where, body, flag());
            storyStatements(block);
            return block;
        }
        case Tag::StatIf: {
            auto condition = required<AstExpr>();
            auto thenbody = required<AstStatBlock>();
            auto elsebody = node<AstStat>();
            auto thenLocation = optionalLocation();
            return a.alloc<AstStatIf>(where, condition, thenbody, elsebody, thenLocation, optionalLocation());
        }
        case Tag::StatWhile: {
            auto condition = required<AstExpr>();
            auto body = required<AstStatBlock>();
            bool hasDo = flag();
            return a.alloc<AstStatWhile>(where, condition, body, hasDo, location());
        }
        case Tag::StatRepeat: {
            auto body = required<AstStatBlock>();
            return a.alloc<AstStatRepeat>(where, required<AstExpr>(), body, body->hasEnd);
        }
        case Tag::StatBreak:
            return a.alloc<AstStatBreak>(where);
        case Tag::StatContinue:
            return a.alloc<AstStatContinue>(where);
        case Tag::StatReturn: {
            auto values = nodes<AstExpr>();
            if (values.size > 0) returned.push_back(values);
            return a.alloc<AstStatReturn>(where, values);
        }
        case Tag::StatExpr:
            return a.alloc<AstStatExpr>(where, required<AstExpr>());
        case Tag::StatLocal: {
            auto vars = localList();
            auto values = nodes<AstExpr>();
            auto equalsSign = optionalLocation();
            auto value = a.alloc<AstStatLocal>(where, vars, values, equalsSign, flag());
            value->isExported = flag();
            value->keywordLocation = optionalLocation();
            return value;
        }
        case Tag::StatFor: {
            auto variable = requiredLocal();
            auto from = required<AstExpr>();
            auto to = required<AstExpr>();
            auto step = node<AstExpr>();
            auto body = required<AstStatBlock>();
            bool hasDo = flag();
            return a.alloc<AstStatFor>(where, variable, from, to, step, body, hasDo, location());
        }
        case Tag::StatForIn: {
            auto vars = localList();
            auto values = nodes<AstExpr>();
            auto body = required<AstStatBlock>();
            bool hasIn = flag();
            auto inLocation = location();
            bool hasDo = flag();
            return a.alloc<AstStatForIn>(where, vars, values, body, hasIn, inLocation, hasDo, location());
        }
        case Tag::StatAssign: {
            auto vars = nodes<AstExpr>();
            return a.alloc<AstStatAssign>(where, vars, nodes<AstExpr>());
        }
        case Tag::StatCompoundAssign: {
            auto op = choice<AstExprBinary::Op>(AstExprBinary::Op__Count);
            auto variable = required<AstExpr>();
            return a.alloc<AstStatCompoundAssign>(where, op, variable, required<AstExpr>());
        }
        case Tag::StatFunction: {
            auto variable = required<AstExpr>();
            return a.alloc<AstStatFunction>(where, variable, required<AstExprFunction>());
        }
        case Tag::StatLocalFunction: {
            auto variable = requiredLocal();
            auto function = required<AstExprFunction>();
            bool isConst = flag();
            return a.alloc<AstStatLocalFunction>(where, variable, function, isConst, isConst ? where.begin : Position::missing());
        }
        case Tag::StatTypeAlias: {
            auto alias = name();
            auto nameLocation = location();
            auto generics = nodes<AstGenericType>();
            auto genericPacks = nodes<AstGenericTypePack>();
            auto type = required<AstType>();
            return a.alloc<AstStatTypeAlias>(where, alias, nameLocation, generics, genericPacks, type, flag());
        }
        case Tag::StatTypeFunction: {
            auto function = name();
            auto nameLocation = location();
            auto body = required<AstExprFunction>();
            if (!results.empty() && results.back().first == body) results.pop_back();
            bool exported = flag();
            return a.alloc<AstStatTypeFunction>(where, function, nameLocation, body, exported, flag());
        }
        case Tag::StatDeclareGlobal: {
            auto global = name();
            auto nameLocation = location();
            return a.alloc<AstStatDeclareGlobal>(where, global, nameLocation, required<AstType>());
        }
        case Tag::StatDeclareFunction: {
            auto attributes = nodes<AstAttr>();
            auto function = name();
            auto nameLocation = location();
            auto generics = nodes<AstGenericType>();
            auto genericPacks = nodes<AstGenericTypePack>();
            auto params = typeList();
            auto paramNames = list([&] { return argumentName(); });
            bool vararg = flag();
            auto varargLocation = location();
            return a.alloc<AstStatDeclareFunction>(where, attributes, function, nameLocation, generics, genericPacks, params, paramNames, vararg,
                varargLocation, required<AstTypePack>());
        }
        case Tag::StatDeclareExternType: {
            auto type = name();
            auto superName = optionalName();
            auto props = list([&] {
                AstDeclaredExternTypeProperty property;
                property.name = name();
                property.nameLocation = location();
                property.ty = required<AstType>();
                property.isMethod = flag();
                property.location = location();
                property.access = access();
                return property;
            });
            return a.alloc<AstStatDeclareExternType>(where, type, superName, props, indexer());
        }
        case Tag::StatError: {
            auto expressions = nodes<AstExpr>();
            auto statements = nodes<AstStat>();
            return a.alloc<AstStatError>(where, expressions, statements, number());
        }
        case Tag::TypeReference: {
            auto prefix = optionalName();
            auto type = name();
            auto prefixLocation = optionalLocation();
            auto nameLocation = location();
            bool hasParameterList = flag();
            return a.alloc<AstTypeReference>(where, prefix, type, prefixLocation, nameLocation, hasParameterList, typesOrPacks());
        }
        case Tag::TypeTable: {
            auto props = list([&] {
                AstTableProp property;
                property.name = name();
                property.location = location();
                property.type = required<AstType>();
                property.access = access();
                property.accessLocation = optionalLocation();
                return property;
            });
            return a.alloc<AstTypeTable>(where, props, indexer());
        }
        case Tag::TypeFunction: {
            auto attributes = nodes<AstAttr>();
            auto generics = nodes<AstGenericType>();
            auto genericPacks = nodes<AstGenericTypePack>();
            auto argTypes = typeList();
            auto argNames = list([&] { return flag() ? std::optional<AstArgumentName>(argumentName()) : std::nullopt; });
            return a.alloc<AstTypeFunction>(where, attributes, generics, genericPacks, argTypes, argNames, required<AstTypePack>());
        }
        case Tag::TypeTypeof:
            return a.alloc<AstTypeTypeof>(where, required<AstExpr>());
        case Tag::TypeOptional:
            return a.alloc<AstTypeOptional>(where);
        case Tag::TypeUnion:
            return a.alloc<AstTypeUnion>(where, nodes<AstType>());
        case Tag::TypeIntersection:
            return a.alloc<AstTypeIntersection>(where, nodes<AstType>());
        case Tag::TypeError: {
            auto types = nodes<AstType>();
            bool isMissing = flag();
            return a.alloc<AstTypeError>(where, types, isMissing, number());
        }
        case Tag::TypeSingletonBool:
            return a.alloc<AstTypeSingletonBool>(where, flag());
        case Tag::TypeSingletonString:
            return a.alloc<AstTypeSingletonString>(where, characters());
        case Tag::TypeGroup:
            return a.alloc<AstTypeGroup>(where, required<AstType>());
        case Tag::TypePackExplicit:
            return a.alloc<AstTypePackExplicit>(where, typeList());
        case Tag::TypePackVariadic:
            return a.alloc<AstTypePackVariadic>(where, required<AstType>());
        case Tag::TypePackGeneric:
            return a.alloc<AstTypePackGeneric>(where, name());
        case Tag::Attr: {
            auto type = choice<AstAttr::Type>(5);
            auto arguments = nodes<AstExpr>();
            return a.alloc<AstAttr>(where, type, arguments, name());
        }
        case Tag::GenericType: {
            auto generic = name();
            return a.alloc<AstGenericType>(where, generic, node<AstType>());
        }
        case Tag::GenericTypePack: {
            auto generic = name();
            return a.alloc<AstGenericTypePack>(where, generic, node<AstTypePack>());
        }
        case Tag::AnyValue:
            return sparkdownValue(where, kAnyValueName);
        case Tag::StringValue:
            return sparkdownValue(where, kStringValueName);
        case Tag::StoryTextValue:
            return sparkdownValue(where, kStoryTextValueName);
        case Tag::NewValue:
            return newValue(where);
        case Tag::Absent:
        case Tag::Count:
            break;
        }
        fail("Unsupported unit AST node");
    }
};

}

ReadForDefinitions::ReadForDefinitions(const DefinitionReading& reading)
    : reading(reading) {
    for (const NewValue& value : reading.newValues) value.value->expr = value.made;
    for (const StoryBlock& story : reading.storyBlocks) story.block->body = story.withStory;
    for (const ReturnsAny& result : reading.unfollowed) result.function->returnAnnotation = result.any;
}

ReadForDefinitions::~ReadForDefinitions() {
    for (const NewValue& value : reading.newValues) value.value->expr = value.any;
    for (const StoryBlock& story : reading.storyBlocks) story.block->body = story.own;
    for (const ReturnsAny& result : reading.unfollowed) result.function->returnAnnotation = nullptr;
}

ReadForTypes::ReadForTypes(const DefinitionReading& reading, const std::set<std::string>& kinds)
    : reading(reading) {
    for (const NewValue& value : reading.newValues)
        if (value.kind && kinds.count(value.kind)) value.value->expr = value.typed;
    for (const StoryBlock& story : reading.storyBlocks) story.block->body = story.withReads;
}

ReadForTypes::~ReadForTypes() {
    for (const NewValue& value : reading.newValues) value.value->expr = value.any;
    for (const StoryBlock& story : reading.storyBlocks) story.block->body = story.own;
}

bool KnownValues::visit(AstStatLocal* node) {
    for (std::size_t i = 0; i < node->vars.size; ++i) store(node->vars.data[i], node->values, i);
    return true;
}

bool KnownValues::visit(AstStatAssign* node) {
    for (std::size_t i = 0; i < node->vars.size; ++i)
        if (auto target = node->vars.data[i]->as<AstExprLocal>()) store(target->local, node->values, i);
    return true;
}

void KnownValues::store(AstLocal* local, const AstArray<AstExpr*>& values, std::size_t at) {
    std::vector<AstExpr*>& held = stored[local];
    if (values.size > 0) held.push_back(values.data[std::min(at, values.size - 1)]);
}

bool KnownValues::isDefinition(AstExprIndexName* path) const {
    return path->expr->is<AstExprGlobal>();
}

bool KnownValues::isKnown(AstExpr* expr) const {
    std::set<AstLocal*> seen;
    return isKnown(expr, seen);
}

bool KnownValues::isKnown(AstExpr* expr, std::set<AstLocal*>& seen) const {
    if (auto group = expr->as<AstExprGroup>()) return isKnown(group->expr, seen);
    if (expr->is<AstExprGlobal>()) return true;
    if (auto either = expr->as<AstExprIfElse>()) return isKnown(either->trueExpr, seen) && isKnown(either->falseExpr, seen);
    if (auto both = expr->as<AstExprBinary>()) {
        if (both->op == AstExprBinary::And) return isKnown(both->right, seen);
        return both->op == AstExprBinary::Or && isKnown(both->left, seen) && isKnown(both->right, seen);
    }
    if (auto index = expr->as<AstExprIndexName>()) {
        if (auto arguments = index->expr->as<AstExprTable>(); arguments && index->index == kMakeName)
            return isKnown(arguments->items.data[arguments->items.size - 1].value, seen);
        return (index->index == kMakeName || isDefinition(index)) && isKnown(index->expr, seen);
    }
    auto name = expr->as<AstExprLocal>();
    auto held = name ? stored.find(name->local) : stored.end();
    if (held == stored.end()) return false;
    if (!seen.insert(name->local).second) return true;
    return std::all_of(held->second.begin(), held->second.end(), [&](AstExpr* value) { return isKnown(value, seen); });
}

bool isMadeName(const std::string& name) {
    return name == kMakeName || name == kValueName || name == kNewName;
}

std::string withoutReasons(const std::string& reason, const std::function<bool(const std::string&)>& isDropped) {
    static const std::string kBullet = "\n\t * ";
    if (!isDropped(reason)) return reason;
    std::vector<std::string> kept;
    for (std::size_t bullet = reason.find(kBullet); bullet != std::string::npos;) {
        const std::size_t begin = bullet + kBullet.size();
        bullet = reason.find(kBullet, begin);
        std::string one = reason.substr(begin, bullet == std::string::npos ? bullet : bullet - begin);
        if (!isDropped(one)) kept.push_back(std::move(one));
    }
    if (kept.empty()) return "";
    if (kept.size() == 1) return "\n" + kept.front();
    std::string text = reason.substr(0, reason.find(kBullet));
    for (const std::string& one : kept) text += kBullet + one;
    return text;
}

void hideMadeNames(Module& module) {
    auto namesMade = [](const std::string& text) {
        return text.find(kMakeName) != std::string::npos || text.find(kValueName) != std::string::npos || text.find(kNewName) != std::string::npos;
    };
    auto lacksOnlyMade = [&](TypeError& error) {
        if (auto mismatch = get_if<TypeMismatch>(&error.data)) mismatch->reason = withoutReasons(mismatch->reason, namesMade);
        if (auto mismatch = get_if<TypePackMismatch>(&error.data)) mismatch->reason = withoutReasons(mismatch->reason, namesMade);
        auto missing = get_if<MissingProperties>(&error.data);
        if (!missing) return false;
        auto& fields = missing->properties;
        fields.erase(std::remove_if(fields.begin(), fields.end(), isMadeName), fields.end());
        return fields.empty();
    };
    module.errors.erase(std::remove_if(module.errors.begin(), module.errors.end(), lacksOnlyMade), module.errors.end());
}

UnitAst decodeUnitAst(const std::uint8_t* data, std::size_t size, const std::string& moduleName) {
    return Decoder(data, size, moduleName).run();
}

}
