#include "unit-ast.h"
#include "Luau/Allocator.h"
#include "Luau/Ast.h"
#include <algorithm>
#include <cstring>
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

namespace {

constexpr std::uint32_t kFormat = 2;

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
        return {source, std::move(reading)};
    }

private:
    const std::uint8_t* at;
    const std::uint8_t* end;
    std::shared_ptr<SourceModule> source;
    std::vector<std::string_view> strings;
    std::vector<AstLocal*> locals;
    DefinitionReading reading;
    std::size_t returnsWithValues = 0;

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
        std::copy(values.begin(), values.end(), data);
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
        AstExpr* made = a.alloc<AstExprIndexName>(where, required<AstExpr>(), name, where, where.begin, '.');
        const AstArray<AstExpr*> args = any->as<AstExprCall>()->args;
        if (args.size > 0) {
            std::vector<AstExprTable::Item> items;
            for (AstExpr* arg : args) items.push_back({AstExprTable::Item::Kind::List, nullptr, arg});
            AstExpr* key = a.alloc<AstExprConstantString>(where, AstArray<char>{const_cast<char*>(name.value), std::strlen(name.value)}, AstExprConstantString::QuoteStyle::QuotedSimple);
            items.push_back({AstExprTable::Item::Kind::Record, key, made});
            made = a.alloc<AstExprIndexName>(where, a.alloc<AstExprTable>(where, copy(items)), name, where, where.begin, '.');
        }
        reading.newValues.push_back({value, any, made});
        return value;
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
        std::vector<AstStat*> all;
        std::size_t next = 0;
        for (std::uint32_t i = 0; i < count; ++i) {
            std::size_t before = number();
            if (before < next || before > own.size) fail("Invalid unit AST story statement");
            while (next < before) all.push_back(own.data[next++]);
            AstExpr* expr = node<AstExpr>();
            all.push_back(expr ? source->allocator->alloc<AstStatExpr>(expr->location, expr) : forgottenLocals());
        }
        while (next < own.size) all.push_back(own.data[next++]);
        reading.storyBlocks.push_back({block, own, copy(all)});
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
            const std::size_t outerReturns = std::exchange(returnsWithValues, 0);
            auto body = required<AstStatBlock>();
            const std::size_t returns = std::exchange(returnsWithValues, outerReturns);
            auto function = a.alloc<AstExprFunction>(where, attributes, generics, genericPacks, self, arguments, vararg, varargLocation, body, functionDepth,
                debugname, returnAnnotation, varargAnnotation, argLocation);
            if (returns > 1 && !returnAnnotation) reading.severalReturns.push_back({function, anyPack(Location(where.begin, where.begin))});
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
            if (values.size > 0) ++returnsWithValues;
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
            if (!reading.severalReturns.empty() && reading.severalReturns.back().function == body) reading.severalReturns.pop_back();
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
    for (const ReturnsAny& several : reading.severalReturns) several.function->returnAnnotation = several.any;
}

ReadForDefinitions::~ReadForDefinitions() {
    for (const NewValue& value : reading.newValues) value.value->expr = value.any;
    for (const StoryBlock& story : reading.storyBlocks) story.block->body = story.own;
    for (const ReturnsAny& several : reading.severalReturns) several.function->returnAnnotation = nullptr;
}

UnitAst decodeUnitAst(const std::uint8_t* data, std::size_t size, const std::string& moduleName) {
    return Decoder(data, size, moduleName).run();
}

}
