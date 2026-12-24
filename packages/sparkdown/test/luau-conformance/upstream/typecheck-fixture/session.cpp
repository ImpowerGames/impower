#include "session.h"

#include "error-kind.h"

#include "Luau/AstQuery.h"
#include "Luau/Normalize.h"
#include "Luau/PrettyPrinter.h"
#include "Luau/Scope.h"
#include "Luau/Subtyping.h"
#include "Luau/ToString.h"
#include "Luau/TypeAttach.h"
#include "Luau/TypeInfer.h"
#include "Luau/TypePack.h"

#include <charconv>
#include <type_traits>

using namespace Luau;

namespace LuauFixture
{

namespace
{

constexpr double kModuleTimeLimitSeconds = 60;
const std::string kMainModule = "MainModule";

size_t printCalls = 0;

void countPrintCall(const std::string&)
{
    ++printCalls;
}

struct KindName
{
#define KIND(Name) \
    const char* operator()(const Luau::Name&) const \
    { \
        return #Name; \
    }
    KIND(BoundType)
    KIND(ErrorType)
    KIND(FreeType)
    KIND(GenericType)
    KIND(PrimitiveType)
    KIND(SingletonType)
    KIND(BlockedType)
    KIND(PendingExpansionType)
    KIND(FunctionType)
    KIND(TableType)
    KIND(MetatableType)
    KIND(ExternType)
    KIND(AnyType)
    KIND(UnionType)
    KIND(IntersectionType)
    KIND(LazyType)
    KIND(UnknownType)
    KIND(NeverType)
    KIND(NegationType)
    KIND(NoRefineType)
    KIND(TypeFunctionInstanceType)
    KIND(BoundTypePack)
    KIND(ErrorTypePack)
    KIND(FreeTypePack)
    KIND(GenericTypePack)
    KIND(TypePack)
    KIND(VariadicTypePack)
    KIND(BlockedTypePack)
    KIND(TypeFunctionInstanceTypePack)
#undef KIND
};

std::string boolean(bool value)
{
    return value ? "true" : "false";
}

std::string number(size_t value)
{
    return std::to_string(value);
}

struct Object
{
    std::string text = "{";

    Object& add(const std::string& key, const std::string& json)
    {
        if (text.size() > 1)
            text += ',';
        text += quote(key) + ":" + json;
        return *this;
    }

    std::string done() const
    {
        return text + "}";
    }
};

template<typename Items, typename Print>
std::string array(const Items& items, Print print)
{
    std::string text = "[";
    for (const auto& item : items)
    {
        if (text.size() > 1)
            text += ',';
        text += print(item);
    }
    return text + "]";
}

std::string positionJson(const Position& position)
{
    return Object{}.add("line", number(position.line)).add("column", number(position.column)).done();
}

std::string locationJson(const Location& location)
{
    return Object{}.add("begin", positionJson(location.begin)).add("end", positionJson(location.end)).done();
}

std::string tupleJson(const Location& location)
{
    return "[" + number(location.begin.line) + "," + number(location.begin.column) + "," + number(location.end.line) + "," +
           number(location.end.column) + "]";
}

std::string levelJson(const TypeLevel& level)
{
    return "[" + std::to_string(level.level) + "," + std::to_string(level.subLevel) + "]";
}

const char* kindOf(TypeId type)
{
    return Luau::visit(KindName{}, type->ty);
}

const char* kindOf(TypePackId pack)
{
    return Luau::visit(KindName{}, pack->ty);
}

std::string packFacts(const std::vector<TypeId>& head, const std::optional<TypePackId>& tail)
{
    Object facts;
    facts.add("length", number(head.size())).add("tail", boolean(tail.has_value()));
    if (tail)
        facts.add("tailKind", quote(kindOf(follow(*tail))));
    return facts.done();
}

std::string directFacts(TypePackId pack)
{
    if (auto direct = get<TypePack>(follow(pack)))
        return packFacts(direct->head, direct->tail);
    return "{}";
}

std::string flattenedFacts(TypePackId pack)
{
    auto [head, tail] = flatten(pack);
    return packFacts(head, tail);
}

struct ErrorFields
{
    Session& session;
    Object data;
    std::map<std::string, uint64_t> handles;

    void field(const std::string& name, TypeId value)
    {
        data.add(name, quote(toString(value)));
        handles[name] = session.keep(value);
    }

    void field(const std::string& name, TypePackId value)
    {
        data.add(name, quote(toString(value)));
        handles[name] = session.keep(value);
    }

    void field(const std::string& name, const std::string& value)
    {
        data.add(name, quote(value));
    }

    void field(const std::string& name, const char* value)
    {
        data.add(name, quote(value));
    }

    void field(const std::string& name, size_t value)
    {
        data.add(name, number(value));
    }

    void field(const std::string& name, bool value)
    {
        data.add(name, boolean(value));
    }

    void field(const std::string& name, const Location& value)
    {
        data.add(name, locationJson(value));
    }

    template<typename T>
    void field(const std::string& name, const std::optional<T>& value)
    {
        if (value)
            field(name, *value);
    }

    void field(const std::string& name, const std::vector<TypeId>& values)
    {
        data.add(
            name,
            array(
                values,
                [](TypeId type)
                {
                    return quote(toString(type));
                }
            )
        );
        for (size_t i = 0; i < values.size(); ++i)
            handles[name + ":" + number(i)] = session.keep(values[i]);
    }

    template<typename Strings>
    void strings(const std::string& name, const Strings& values)
    {
        data.add(name, array(values, quote));
    }

    void operator()(const TypeMismatch& e)
    {
        static const char* contexts[] = {"CovariantContext", "InvariantContext"};
        field("wantedType", e.wantedType);
        field("givenType", e.givenType);
        field("context", contexts[e.context]);
        field("reason", e.reason);
        if (e.error)
        {
            ErrorFields nested{session, {}, {}};
            Luau::visit(nested, e.error->data);
            data.add("error", nested.data.done());
        }
    }

    void operator()(const UnknownSymbol& e)
    {
        static const char* contexts[] = {"Binding", "Type"};
        field("name", e.name);
        field("context", contexts[e.context]);
    }

    void operator()(const UnknownProperty& e)
    {
        field("table", e.table);
        field("key", e.key);
    }

    void operator()(const NotATable& e)
    {
        field("ty", e.ty);
    }

    void operator()(const CannotExtendTable& e)
    {
        static const char* contexts[] = {"Property", "Indexer", "Metatable"};
        field("tableType", e.tableType);
        field("context", contexts[e.context]);
        field("prop", e.prop);
    }

    void operator()(const CannotCompareUnrelatedTypes& e)
    {
        field("left", e.left);
        field("right", e.right);
        field("op", toString(e.op));
    }

    void operator()(const OnlyTablesCanHaveMethods& e)
    {
        field("tableType", e.tableType);
    }

    void operator()(const DuplicateTypeDefinition& e)
    {
        field("name", e.name);
        field("previousLocation", e.previousLocation);
    }

    void operator()(const CountMismatch& e)
    {
        static const char* contexts[] = {"Arg", "FunctionResult", "ExprListResult", "Return"};
        field("expected", e.expected);
        field("maximum", e.maximum);
        field("actual", e.actual);
        field("context", contexts[e.context]);
        field("isVariadic", e.isVariadic);
        field("function", e.function);
    }

    void operator()(const UnknownRequire& e)
    {
        field("modulePath", e.modulePath);
    }

    void operator()(const IncorrectGenericParameterCount& e)
    {
        field("name", e.name);
        field("typeFun", e.typeFun.type);
        field("typeParameterCount", e.typeFun.typeParams.size());
        field("typePackParameterCount", e.typeFun.typePackParams.size());
        field("actualParameters", e.actualParameters);
        field("actualPackParameters", e.actualPackParameters);
    }

    void operator()(const SyntaxError& e)
    {
        field("message", e.message);
    }

    void operator()(const UnknownPropButFoundLikeProp& e)
    {
        field("table", e.table);
        field("key", e.key);
        strings("candidates", e.candidates);
    }

    void operator()(const GenericError& e)
    {
        field("message", e.message);
    }

    void operator()(const InternalError& e)
    {
        field("message", e.message);
    }

    void operator()(const CannotCallNonFunction& e)
    {
        field("ty", e.ty);
    }

    void operator()(const ExtraInformation& e)
    {
        field("message", e.message);
    }

    void operator()(const DeprecatedApiUsed& e)
    {
        field("symbol", e.symbol);
        field("useInstead", e.useInstead);
    }

    void operator()(const ModuleHasCyclicDependency& e)
    {
        strings("cycle", e.cycle);
    }

    void operator()(const CyclicModuleTopLevelAccess& e)
    {
        field("cyclicModuleName", e.cyclicModuleName);
        field("localName", e.localName);
        field("propName", e.propName);
    }

    void operator()(const FunctionExitsWithoutReturning& e)
    {
        field("expectedReturnType", e.expectedReturnType);
    }

    void operator()(const IllegalRequire& e)
    {
        field("moduleName", e.moduleName);
        field("reason", e.reason);
    }

    void operator()(const MissingProperties& e)
    {
        static const char* contexts[] = {"Missing", "Extra"};
        field("superType", e.superType);
        field("subType", e.subType);
        strings("properties", e.properties);
        field("context", contexts[e.context]);
    }

    void operator()(const DuplicateGenericParameter& e)
    {
        field("parameterName", e.parameterName);
    }

    void operator()(const CannotInferBinaryOperation& e)
    {
        field("op", toString(e.op));
        field("suggestedToAnnotate", e.suggestedToAnnotate);
        field("kind", size_t(e.kind));
    }

    void operator()(const SwappedGenericTypeParameter& e)
    {
        static const char* kinds[] = {"Type", "Pack"};
        field("name", e.name);
        field("kind", kinds[e.kind]);
    }

    void operator()(const OptionalValueAccess& e)
    {
        field("optional", e.optional);
    }

    void operator()(const MissingUnionProperty& e)
    {
        field("type", e.type);
        field("missing", e.missing);
        field("key", e.key);
    }

    void operator()(const TypesAreUnrelated& e)
    {
        field("left", e.left);
        field("right", e.right);
    }

    void operator()(const TypePackMismatch& e)
    {
        field("wantedTp", e.wantedTp);
        field("givenTp", e.givenTp);
        field("reason", e.reason);
    }

    void operator()(const DynamicPropertyLookupOnExternTypesUnsafe& e)
    {
        field("ty", e.ty);
    }

    void operator()(const UninhabitedTypeFunction& e)
    {
        field("ty", e.ty);
    }

    void operator()(const ExplicitFunctionAnnotationRecommended& e)
    {
        data.add(
            "recommendedArgs",
            array(
                e.recommendedArgs,
                [](const auto& argument)
                {
                    return "[" + quote(argument.first) + "," + quote(toString(argument.second)) + "]";
                }
            )
        );
        for (size_t i = 0; i < e.recommendedArgs.size(); ++i)
            handles["recommendedArgs:" + number(i)] = session.keep(e.recommendedArgs[i].second);
        field("recommendedReturn", e.recommendedReturn);
    }

    void operator()(const UninhabitedTypePackFunction& e)
    {
        field("tp", e.tp);
    }

    void operator()(const WhereClauseNeeded& e)
    {
        field("ty", e.ty);
    }

    void operator()(const PackWhereClauseNeeded& e)
    {
        field("tp", e.tp);
    }

    void operator()(const CheckedFunctionCallError& e)
    {
        field("expected", e.expected);
        field("passed", e.passed);
        field("checkedFunctionName", e.checkedFunctionName);
        field("argumentIndex", e.argumentIndex);
    }

    void operator()(const NonStrictFunctionDefinitionError& e)
    {
        field("functionName", e.functionName);
        field("argument", e.argument);
        field("argumentType", e.argumentType);
    }

    void operator()(const PropertyAccessViolation& e)
    {
        static const char* contexts[] = {"CannotRead", "CannotWrite"};
        field("table", e.table);
        field("key", e.key);
        field("context", contexts[e.context]);
    }

    void operator()(const CheckedFunctionIncorrectArgs& e)
    {
        field("functionName", e.functionName);
        field("expected", e.expected);
        field("actual", e.actual);
    }

    void operator()(const CannotAssignToNever& e)
    {
        static const char* reasons[] = {"PropertyNarrowed"};
        field("rhsType", e.rhsType);
        field("cause", e.cause);
        field("reason", reasons[size_t(e.reason)]);
    }

    void operator()(const UnexpectedTypeInSubtyping& e)
    {
        field("ty", e.ty);
    }

    void operator()(const UnexpectedTypePackInSubtyping& e)
    {
        field("tp", e.tp);
    }

    void operator()(const UserDefinedTypeFunctionError& e)
    {
        field("message", e.message);
    }

    void operator()(const UnsupportedType& e)
    {
        field("errorKind", "UnsupportedType");
        field("type", e.type);
    }

    void operator()(const UnsupportedTypePack& e)
    {
        field("errorKind", "UnsupportedTypePack");
        field("pack", e.pack);
    }

    void operator()(const RuntimeError& e)
    {
        field("errorKind", "RuntimeError");
        field("message", e.message);
    }

    void operator()(const FailedToCompile& e)
    {
        field("errorKind", "FailedToCompile");
        field("functionName", e.functionName);
        field("compileError", e.compileError);
    }

    void operator()(const TypeFunctionMissing& e)
    {
        field("errorKind", "TypeFunctionMissing");
        field("functionName", e.functionName);
    }

    void operator()(const BuiltInTypeFunctionError& e)
    {
        field("location", e.error.location);
        field("moduleName", e.error.moduleName);
        Luau::visit(*this, e.error.data);
    }

    void operator()(const ReservedIdentifier& e)
    {
        field("name", e.name);
    }

    void operator()(const GenericTypeCountMismatch& e)
    {
        field("subTyGenericCount", e.subTyGenericCount);
        field("superTyGenericCount", e.superTyGenericCount);
    }

    void operator()(const GenericTypePackCountMismatch& e)
    {
        field("subTyGenericPackCount", e.subTyGenericPackCount);
        field("superTyGenericPackCount", e.superTyGenericPackCount);
    }

    void operator()(const MultipleNonviableOverloads& e)
    {
        field("attemptedArgCount", e.attemptedArgCount);
    }

    void operator()(const GenericBoundsMismatch& e)
    {
        field("genericName", std::string(e.genericName));
        field("lowerBounds", e.lowerBounds);
        field("upperBounds", e.upperBounds);
    }

    void operator()(const InstantiateGenericsOnNonFunction& e)
    {
        static const char* cases[] = {"None", "MetatableCall", "Intersection"};
        field("interestingEdgeCase", cases[size_t(e.interestingEdgeCase)]);
    }

    void operator()(const TypeInstantiationCountMismatch& e)
    {
        field("functionName", e.functionName);
        field("functionType", e.functionType);
        field("providedTypes", e.providedTypes);
        field("maximumTypes", e.maximumTypes);
        field("providedTypePacks", e.providedTypePacks);
        field("maximumTypePacks", e.maximumTypePacks);
    }

    void operator()(const AmbiguousFunctionCall& e)
    {
        field("function", e.function);
        field("arguments", e.arguments);
    }

    void operator()(const UninitializedFieldAccess& e)
    {
        field("fieldName", e.fieldName);
    }

    void operator()(const TypeAnnotationRequired& e)
    {
        field("inferredTy", e.inferredTy);
    }

    template<typename T>
    void operator()(const T&)
    {
        static_assert(std::is_empty_v<T>, "this error kind has fields that are not reported");
    }
};

template<typename T>
Luau::FValue<T>* findFlag(const std::string& name)
{
    for (auto flag = Luau::FValue<T>::list; flag; flag = flag->next)
        if (name == flag->name)
            return flag;
    return nullptr;
}

struct Baseline
{
    std::map<std::string, bool> booleans;
    std::map<std::string, int> integers;

    Baseline()
    {
        for (auto flag = Luau::FValue<bool>::list; flag; flag = flag->next)
        {
            const std::string name = flag->name;
            if (name.compare(0, 4, "Test") != 0 && name.compare(0, 5, "Debug") != 0)
                flag->value = true;
            booleans[name] = flag->value;
        }
        for (auto flag = Luau::FValue<int>::list; flag; flag = flag->next)
            integers[flag->name] = flag->value;
    }
};

const Baseline& baseline()
{
    static const Baseline value;
    return value;
}

size_t index(const std::string& text)
{
    if (text.empty() || text.size() > 9 || text.find_first_not_of("0123456789") != std::string::npos)
        throw RequestError("not a number: " + text);
    return size_t(std::stoul(text));
}

int limitOf(const std::string& text)
{
    int value = 0;
    const char* end = text.data() + text.size();
    const auto [stopped, problem] = std::from_chars(text.data(), end, value);
    if (problem != std::errc() || stopped != end)
        throw RequestError("not a limit: " + text);
    return value;
}

template<typename T>
std::optional<Value> at(const std::vector<T>& values, const std::string& position)
{
    size_t i = index(position);
    if (i >= values.size())
        return std::nullopt;
    return Value{values[i]};
}

std::optional<Value> present(const std::optional<TypeId>& type)
{
    if (!type || !*type)
        return std::nullopt;
    return Value{*type};
}

Mode modeOf(const std::string& mode)
{
    if (mode == "strict")
        return Mode::Strict;
    if (mode == "nonstrict")
        return Mode::Nonstrict;
    if (mode == "nocheck")
        return Mode::NoCheck;
    throw RequestError("unknown mode " + mode);
}

} // namespace

std::string quote(const std::string& text)
{
    static const char hex[] = "0123456789abcdef";
    std::string result = "\"";
    for (unsigned char c : text)
    {
        if (c == '"' || c == '\\')
        {
            result += '\\';
            result += char(c);
        }
        else if (c < 32)
        {
            result += "\\u00";
            result += hex[c >> 4];
            result += hex[c & 15];
        }
        else
            result += char(c);
    }
    return result + "\"";
}

std::string changedFlags()
{
    std::vector<std::string> changed;
    for (auto flag = Luau::FValue<bool>::list; flag; flag = flag->next)
        if (baseline().booleans.at(flag->name) != flag->value)
            changed.push_back(flag->name);
    for (auto flag = Luau::FValue<int>::list; flag; flag = flag->next)
        if (baseline().integers.at(flag->name) != flag->value)
            changed.push_back(flag->name);
    return array(changed, quote);
}

Overrides::~Overrides()
{
    for (auto i = integers.rbegin(); i != integers.rend(); ++i)
        i->first->value = i->second;
    for (auto i = booleans.rbegin(); i != booleans.rend(); ++i)
        i->first->value = i->second;
}

void Overrides::set(const std::string& name, const std::string& value)
{
    if (value == "true" || value == "false")
    {
        auto flag = findFlag<bool>(name);
        if (!flag)
            throw RequestError("Luau has no flag " + name);
        booleans.emplace_back(flag, flag->value);
        flag->value = value == "true";
        return;
    }
    auto limit = findFlag<int>(name);
    if (!limit)
        throw RequestError("Luau has no limit " + name);
    const int wanted = limitOf(value);
    integers.emplace_back(limit, limit->value);
    limit->value = wanted;
}

Session::Session(const std::string& fixtureName, bool frontendFirst, const Request& flags)
    : name(fixtureName)
{
    baseline();
    holder = makeFixture(fixtureName);
    if (!holder)
        throw RequestError("unknown fixture " + fixtureName);
    if (frontendFirst)
        fixture().getFrontend();
    overrides.emplace();
    for (size_t i = 0; i + 1 < flags.size(); i += 2)
        overrides->set(flags[i], flags[i + 1]);
}

Fixture& Session::fixture()
{
    return holder->fixture();
}

Frontend& Session::frontend()
{
    if (!holder->frontend())
        fixture().getFrontend();
    return *holder->frontend();
}

ModulePtr Session::checkedModule(const std::string& moduleName)
{
    if (!checked)
        throw RequestError("nothing has been checked since the last change");
    ModulePtr found = frontend().moduleResolver.getModule(moduleName.empty() ? checked->entry : moduleName);
    if (!found)
        throw RequestError("no checked module " + moduleName);
    return found;
}

SourceModule& Session::sourceModule(const std::string& moduleName)
{
    SourceModule* found = frontend().getSourceModule(moduleName.empty() ? checked->entry : moduleName);
    if (!found || !found->root)
        throw RequestError("no source module " + moduleName);
    return *found;
}

void Session::requireNewSolver()
{
    if (frontend().getLuauSolverMode() != SolverMode::New)
        throw RequestError("this session would run Luau's old solver");
}

void Session::forgetResults()
{
    checked.reset();
    for (auto i = handles.begin(); i != handles.end();)
        i = i->second.lasting ? std::next(i) : handles.erase(i);
    queryArenas.clear();
    definitions.reset();
}

void Session::recheckModules()
{
    forgetResults();
    if (holder->frontend())
        for (const auto& [moduleName, _] : fixture().fileResolver.source)
            frontend().markDirty(moduleName);
}

uint64_t Session::keep(Value kept, bool lasting)
{
    static uint64_t last = 0;
    if (std::visit(
            [](auto id)
            {
                return id == nullptr;
            },
            kept
        ))
        throw RequestError("Luau answered with no type");
    const std::string arena = arenaOf(kept);
    handles[++last] = Handle{kept, lasting && (arena == "global" || arena == "builtin")};
    return last;
}

Value Session::value(uint64_t handle) const
{
    auto found = handles.find(handle);
    if (found == handles.end())
        throw RequestError("stale type handle " + std::to_string(handle));
    return found->second.value;
}

TypeId Session::type(uint64_t handle) const
{
    const Value found = value(handle);
    if (auto id = std::get_if<TypeId>(&found))
        return *id;
    throw RequestError("a type is needed here, not a type pack");
}

std::string Session::arenaOf(Value of)
{
    const TypeArena* arena = std::visit(
        [](auto id) -> const TypeArena*
        {
            return id->owningArena;
        },
        of
    );
    Frontend& current = frontend();
    if (!arena)
        return "none";
    if (arena == &current.globals.globalTypes)
        return "global";
    if (arena == current.builtinTypes->numberType->owningArena)
        return "builtin";
    for (const auto& [moduleName, _] : fixture().fileResolver.source)
        if (ModulePtr module = current.moduleResolver.getModule(moduleName))
        {
            if (arena == &module->interfaceTypes)
                return "interface " + moduleName;
            if (arena == module->internalTypes.get())
                return "internal " + moduleName;
        }
    return "other";
}

std::string Session::error(const TypeError& error, std::map<std::string, uint64_t>* kept)
{
    ErrorFields fields{*this, {}, {}};
    Luau::visit(fields, error.data);
    if (kept)
        *kept = fields.handles;
    Object types;
    for (const auto& [field, handle] : fields.handles)
        types.add(field, std::to_string(handle));
    return Object{}
        .add("module", quote(error.moduleName))
        .add("line", number(error.location.begin.line))
        .add("column", number(error.location.begin.column))
        .add("endLine", number(error.location.end.line))
        .add("endColumn", number(error.location.end.column))
        .add("message", quote(toString(error)))
        .add("code", quote(SparkdownAnalysis::errorKind(error)))
        .add("data", fields.data.done())
        .add("types", types.done())
        .done();
}

std::string Session::source(const std::string& moduleName, const std::string& text, const std::string& type)
{
    static const std::map<std::string, SourceCode::Type> types = {
        {"none", SourceCode::None},
        {"module", SourceCode::Module},
        {"script", SourceCode::Script},
    };
    auto& resolver = fixture().fileResolver;
    std::optional<SourceCode::Type> wantedType;
    if (!type.empty())
    {
        auto found = types.find(type);
        if (found == types.end())
            throw RequestError("unknown source type " + type);
        wantedType = found->second;
    }
    auto existing = resolver.source.find(moduleName);
    auto existingType = resolver.sourceTypes.find(moduleName);
    const bool sameType = existingType == resolver.sourceTypes.end() ? !wantedType : wantedType == existingType->second;
    if (existing != resolver.source.end() && existing->second == text && sameType)
        return "false";
    if (existing == resolver.source.end())
        recheckModules();
    forgetResults();
    resolver.source[moduleName] = text;
    if (wantedType)
        resolver.sourceTypes[moduleName] = *wantedType;
    else
        resolver.sourceTypes.erase(moduleName);
    if (holder->frontend())
        frontend().markDirty(moduleName);
    return "true";
}

std::string Session::define(const std::string& text)
{
    recheckModules();
    GlobalTypes& globals = fixture().getFrontend().globals;
    unfreeze(globals.globalTypes);
    LoadDefinitionFileResult result = fixture().getFrontend().loadDefinitionFile(globals, globals.globalScope, text, "@test", false, false);
    freeze(globals.globalTypes);
    definitions = result.module;

    const std::vector<TypeError> none;
    return Object{}
        .add("success", boolean(result.success))
        .add(
            "parseErrors",
            array(
                result.parseResult.errors,
                [](const ParseError& e)
                {
                    return Object{}.add("message", quote(e.getMessage())).add("location", tupleJson(e.getLocation())).done();
                }
            )
        )
        .add("checked", boolean(result.module != nullptr))
        .add(
            "errors",
            array(
                result.module ? result.module->errors : none,
                [&](const TypeError& e)
                {
                    return error(e);
                }
            )
        )
        .add("sourceModuleName", quote(result.sourceModule.name))
        .add("sourceHumanReadableName", quote(result.sourceModule.humanReadableName))
        .add("moduleName", result.module ? quote(result.module->name) : "null")
        .done();
}

std::string Session::check(const std::string& moduleName, const std::string& mode)
{
    auto& resolver = fixture().fileResolver;
    auto text = resolver.source.find(moduleName);
    if (text == resolver.source.end())
        throw RequestError("no source for module " + moduleName);
    const bool nonStrict = name == "NonStrictTypeCheckerFixture";
    const Mode wantedMode = mode.empty() ? (nonStrict && moduleName == kMainModule ? Mode::Nonstrict : Mode::Strict) : modeOf(mode);
    if (Mode& current = fixture().configResolver.defaultConfig.mode; current != wantedMode)
    {
        current = wantedMode;
        recheckModules();
    }
    forgetResults();
    requireNewSolver();
    if (nonStrict && !fixture().loadDefinition(NonStrictTypeCheckerFixture::definitions).success)
        throw RequestError("the fixture's definitions did not load");
    if (!frontend().options.moduleTimeLimitSec)
        frontend().options.moduleTimeLimitSec = kModuleTimeLimitSeconds;

    Checked next;
    next.entry = moduleName;
    printCalls = 0;
    setPrintLine(countPrintCall);
    internalErrorCalls = 0;
    frontend().iceHandler.onInternalError = [this](const char*)
    {
        if (internalErrorCalls)
            ++*internalErrorCalls;
    };
    if (moduleName == kMainModule)
        next.result = fixture().check(wantedMode, std::string(text->second));
    else
        next.result = fixture().getFrontend().check(moduleName);
    next.printCalls = printCalls;
    requireNewSolver();
    if (!next.result.timeoutHits.empty())
        throw TimeLimitError(next.result.timeoutHits.front());
    checked = std::move(next);
    return Object{}
        .add(
            "errors",
            array(
                checked->result.errors,
                [&](const TypeError& e)
                {
                    return error(e);
                }
            )
        )
        .done();
}

std::optional<Value> Session::step(const Value& from, const std::string& stepName, const std::string& argument, const TypeFun* alias)
{
    if (auto pack = std::get_if<TypePackId>(&from))
    {
        if (stepName == "result" || stepName == "argument")
            return at(flatten(*pack).first, argument);
        if (stepName == "follow")
            return Value{follow(*pack)};
        if (stepName == "tail")
        {
            auto tail = flatten(*pack).second;
            return tail ? std::optional<Value>{*tail} : std::nullopt;
        }
        throw RequestError("a type pack has no step " + stepName);
    }

    if (stepName == "typeParameter" || stepName == "typePackParameter")
    {
        if (!alias)
            return std::nullopt;
        if (stepName == "typeParameter")
            return index(argument) < alias->typeParams.size() ? std::optional<Value>{alias->typeParams[index(argument)].ty} : std::nullopt;
        return index(argument) < alias->typePackParams.size() ? std::optional<Value>{alias->typePackParams[index(argument)].tp} : std::nullopt;
    }

    const TypeId ty = follow(std::get<TypeId>(from));
    if (stepName == "follow")
        return Value{ty};

    const TableType* table = get<TableType>(ty);
    const ExternType* external = get<ExternType>(ty);
    if (stepName == "property" || stepName == "writeProperty")
    {
        const Property* found = nullptr;
        if (table)
        {
            auto i = table->props.find(argument);
            found = i == table->props.end() ? nullptr : &i->second;
        }
        else if (external)
            found = lookupExternTypeProp(external, argument);
        if (!found)
            return std::nullopt;
        return present(stepName == "property" ? found->readTy : found->writeTy);
    }
    if (stepName == "indexer")
    {
        const auto& indexer = table ? table->indexer : external ? external->indexer : std::nullopt;
        if (!indexer)
            return std::nullopt;
        if (argument != "key" && argument != "result")
            throw RequestError("unknown indexer step " + argument);
        return Value{argument == "key" ? indexer->indexType : indexer->indexResultType};
    }
    if (stepName == "instantiatedTypeParameter")
        return table ? at(table->instantiatedTypeParams, argument) : std::nullopt;
    if (stepName == "instantiatedTypePackParameter")
        return table ? at(table->instantiatedTypePackParams, argument) : std::nullopt;
    if (stepName == "parent")
        return external ? present(external->parent) : std::nullopt;
    if (stepName == "metatable")
    {
        if (external)
            return present(external->metatable);
        if (auto meta = get<MetatableType>(ty))
            return Value{meta->metatable};
        if (auto primitive = get<PrimitiveType>(ty))
            return present(primitive->metatable);
        return std::nullopt;
    }
    if (stepName == "table")
    {
        auto meta = get<MetatableType>(ty);
        return meta ? std::optional<Value>{meta->table} : std::nullopt;
    }
    if (stepName == "option")
    {
        if (auto unionTy = get<UnionType>(ty))
            return at(unionTy->options, argument);
        if (auto intersection = get<IntersectionType>(ty))
            return at(intersection->parts, argument);
        return std::nullopt;
    }
    if (stepName == "negated")
    {
        auto negation = get<NegationType>(ty);
        return negation ? std::optional<Value>{negation->ty} : std::nullopt;
    }

    const FunctionType* function = get<FunctionType>(ty);
    if (stepName == "generic")
        return function ? at(function->generics, argument) : std::nullopt;
    if (stepName == "genericPack")
        return function ? at(function->genericPacks, argument) : std::nullopt;
    if (stepName == "argument")
        return function ? at(flatten(function->argTypes).first, argument) : std::nullopt;
    if (stepName == "result")
        return function ? at(flatten(function->retTypes).first, argument) : std::nullopt;
    if (stepName == "arguments")
        return function ? std::optional<Value>{function->argTypes} : std::nullopt;
    if (stepName == "results")
        return function ? std::optional<Value>{function->retTypes} : std::nullopt;
    throw RequestError("unknown path step " + stepName);
}

std::string Session::select(const Request& request)
{
    const std::string& moduleName = request.at(1);
    const bool normalized = request.at(2) == "normalized";
    const std::string& subject = request.at(3);
    const size_t count = index(request.at(4));
    const Request arguments(request.begin() + 5, request.begin() + 5 + count);

    std::optional<Value> selected;
    std::optional<TypeFun> alias;
    std::optional<Binding> binding;
    auto moduleScope = [&]() -> ScopePtr
    {
        ModulePtr module = checkedModule(moduleName);
        if (!module->hasModuleScope())
            throw RequestError("the module's scopes were discarded");
        return module->getModuleScope();
    };
    auto position = [&]
    {
        return Position{unsigned(index(arguments.at(0))), unsigned(index(arguments.at(1)))};
    };

    if (subject == "type")
        binding = moduleScope()->linearSearchForBinding(arguments.at(0));
    else if (subject == "global")
        binding = frontend().globals.globalScope->linearSearchForBinding(arguments.at(0));
    else if (subject == "globalAlias")
        alias = frontend().globals.globalScope->lookupType(arguments.at(0));
    else if (subject == "alias")
        alias = moduleScope()->lookupType(arguments.at(0));
    else if (subject == "exportedAlias")
    {
        ModulePtr module = checkedModule(moduleName);
        auto found = module->exportedTypeBindings.find(arguments.at(0));
        if (found != module->exportedTypeBindings.end())
            alias = found->second;
    }
    else if (subject == "importedAlias")
        alias = moduleScope()->lookupImportedType(arguments.at(0), arguments.at(1));
    else if (subject == "builtin")
    {
        const BuiltinTypes& builtins = *frontend().builtinTypes;
        const std::map<std::string, TypeId> named = {
            {"error", builtins.errorType},
            {"number", builtins.numberType},
            {"string", builtins.stringType},
            {"boolean", builtins.booleanType},
            {"nil", builtins.nilType},
            {"any", builtins.anyType},
            {"unknown", builtins.unknownType},
            {"never", builtins.neverType},
            {"function", builtins.functionType},
            {"table", builtins.tableType},
            {"extern", builtins.externType},
            {"class", builtins.classType},
        };
        auto found = named.find(arguments.at(0));
        if (found == named.end())
            throw RequestError("unknown builtin type " + arguments.at(0));
        selected = found->second;
    }
    else if (subject == "moduleReturn")
        selected = checkedModule(moduleName)->returnType;
    else if (subject == "typeAt")
    {
        ModulePtr module = checkedModule(moduleName);
        selected = present(findTypeAtPosition(*module, sourceModule(moduleName), position()));
    }
    else if (subject == "expectedTypeAt")
    {
        ModulePtr module = checkedModule(moduleName);
        selected = present(findExpectedTypeAtPosition(*module, sourceModule(moduleName), position()));
    }
    else if (subject == "argumentAnnotationAt")
    {
        ModulePtr module = checkedModule(moduleName);
        AstNode* node = findNodeAtPosition(sourceModule(moduleName), position());
        AstExprFunction* function = node ? node->as<AstExprFunction>() : nullptr;
        if (!function)
            throw RequestError("the node at this position is not a function");
        if (function->args.size != 1)
            throw RequestError("the function at this position has " + number(function->args.size) + " arguments, not one");
        AstType* annotation = (*function->args.begin())->annotation;
        if (!annotation)
            throw RequestError("the function's argument has no annotation");
        const TypeId* found = module->astResolvedTypes.find(annotation);
        if (!found)
            throw RequestError("Luau recorded no type for the annotation");
        selected = *found;
    }
    else if (subject == "overloadAt")
    {
        ModulePtr module = checkedModule(moduleName);
        auto ancestry = findAstAncestryOfPosition(sourceModule(moduleName), position());
        for (auto node = ancestry.rbegin(); node != ancestry.rend() && !selected; ++node)
            if (AstExpr* expr = (*node)->asExpr(); expr && expr->is<AstExprCall>())
            {
                if (auto found = module->astOverloadResolvedTypes.find(expr))
                    selected = *found;
                break;
            }
    }
    else if (subject == "diagnosticType")
    {
        ModulePtr module = checkedModule(moduleName);
        const auto& errors = moduleName.empty() ? checked->result.errors : module->errors;
        const size_t i = index(arguments.at(0));
        if (i < errors.size())
        {
            std::map<std::string, uint64_t> kept;
            error(errors[i], &kept);
            if (auto found = kept.find(arguments.at(1)); found != kept.end())
                selected = value(found->second);
        }
    }
    else
        throw RequestError("unknown selector " + subject);

    if (binding)
        selected = binding->typeId;
    if (alias)
        selected = alias->type;

    bool stepped = false;
    for (size_t i = 5 + count; i + 1 < request.size() && selected; i += 2)
    {
        selected = step(*selected, request[i], request[i + 1], alias && !stepped ? &*alias : nullptr);
        stepped = true;
    }
    if (!selected)
        return "null";
    if (normalized)
    {
        auto type = std::get_if<TypeId>(&*selected);
        if (!type)
            throw RequestError("normalization needs a type, not a type pack");
        auto arena = std::make_unique<TypeArena>();
        UnifierSharedState state{NotNull{&frontend().iceHandler}};
        Normalizer normalizer{arena.get(), frontend().builtinTypes, NotNull{&state}, SolverMode::New};
        auto normal = normalizer.normalize(*type);
        if (!normal)
            throw RequestError("normalization hit a limit");
        selected = normalizer.typeFromNormal(*normal);
        queryArenas.push_back(std::move(arena));
    }
    const bool lasting = subject == "global" || subject == "globalAlias" || subject == "builtin";
    return describe(keep(*selected, lasting), alias && !stepped ? &*alias : nullptr, binding && !stepped ? &*binding : nullptr);
}

std::string Session::describe(uint64_t handle, const TypeFun* alias, const Binding* binding)
{
    const Value found = value(handle);
    Object facts;
    facts.add("handle", std::to_string(handle)).add("arena", quote(arenaOf(found)));
    if (alias)
    {
        facts.add("typeParameterCount", number(alias->typeParams.size())).add("typePackParameterCount", number(alias->typePackParams.size()));
        if (alias->definitionLocation)
            facts.add("definitionLocation", tupleJson(*alias->definitionLocation));
    }
    if (binding && binding->documentationSymbol)
        facts.add("bindingDocumentation", quote(*binding->documentationSymbol));

    if (auto pack = std::get_if<TypePackId>(&found))
    {
        const TypePackId followed = follow(*pack);
        return facts.add("pack", "true")
            .add("rawKind", quote(kindOf(*pack)))
            .add("kind", quote(kindOf(followed)))
            .add("persistent", boolean(followed->persistent))
            .add("returns", directFacts(followed))
            .add("flattenedReturns", flattenedFacts(followed))
            .done();
    }

    const TypeId raw = std::get<TypeId>(found);
    const TypeId ty = follow(raw);
    facts.add("pack", "false").add("rawKind", quote(kindOf(raw))).add("kind", quote(kindOf(ty))).add("persistent", boolean(ty->persistent));
    if (ty->documentationSymbol)
        facts.add("documentation", quote(*ty->documentationSymbol));
    if (auto generic = get<GenericType>(ty))
    {
        const char* polarity = "Unknown";
        switch (generic->polarity)
        {
        case Polarity::None:
            polarity = "None";
            break;
        case Polarity::Positive:
            polarity = "Positive";
            break;
        case Polarity::Negative:
            polarity = "Negative";
            break;
        case Polarity::Mixed:
            polarity = "Mixed";
            break;
        case Polarity::Unknown:
            break;
        }
        facts.add("polarity", quote(polarity));
    }
    if (auto function = get<FunctionType>(ty))
    {
        facts.add("arguments", directFacts(function->argTypes))
            .add("returns", directFacts(function->retTypes))
            .add("flattenedArguments", flattenedFacts(function->argTypes))
            .add("flattenedReturns", flattenedFacts(function->retTypes))
            .add("hasSelf", boolean(function->hasSelf))
            .add("isChecked", boolean(function->isCheckedFunction))
            .add("genericCount", number(function->generics.size()))
            .add("genericPackCount", number(function->genericPacks.size()))
            .add("level", levelJson(function->level));
        if (function->definition)
        {
            const FunctionDefinition& definition = *function->definition;
            Object where;
            if (definition.definitionModuleName)
                where.add("module", quote(*definition.definitionModuleName));
            where.add("location", tupleJson(definition.definitionLocation)).add("nameLocation", tupleJson(definition.originalNameLocation));
            if (definition.varargLocation)
                where.add("varargLocation", tupleJson(*definition.varargLocation));
            facts.add("definition", where.done());
        }
    }
    if (auto unionTy = get<UnionType>(ty))
        facts.add("optionCount", number(unionTy->options.size()));
    if (auto intersection = get<IntersectionType>(ty))
        facts.add("optionCount", number(intersection->parts.size()));

    const TableType* table = get<TableType>(ty);
    const ExternType* external = get<ExternType>(ty);
    if (table)
    {
        static const char* states[] = {"Sealed", "Unsealed", "Free", "Generic"};
        facts.add("tableState", quote(states[size_t(table->state)]))
            .add("level", levelJson(table->level))
            .add("instantiatedTypeParameterCount", number(table->instantiatedTypeParams.size()))
            .add("instantiatedTypePackParameterCount", number(table->instantiatedTypePackParams.size()))
            .add("definitionModule", quote(table->definitionModuleName));
        if (table->name)
            facts.add("name", quote(*table->name));
        if (table->syntheticName)
            facts.add("syntheticName", quote(*table->syntheticName));
    }
    if (external)
        facts.add("name", quote(external->name)).add("definitionModule", quote(external->definitionModuleName));
    if (table || external)
    {
        const auto& indexer = table ? table->indexer : external->indexer;
        if (indexer)
            facts.add("indexerIsReadOnly", boolean(indexer->isReadOnly));
        const auto& props = table ? table->props : external->props;
        Object locations;
        Object directions;
        Object documentation;
        for (const auto& [propName, prop] : props)
        {
            locations.add(
                propName,
                Object{}
                    .add("location", prop.location ? tupleJson(*prop.location) : "null")
                    .add("typeLocation", prop.typeLocation ? tupleJson(*prop.typeLocation) : "null")
                    .done()
            );
            directions.add(propName, quote(prop.isShared() ? "shared" : prop.isReadOnly() ? "read" : prop.isWriteOnly() ? "write" : "separate"));
            if (prop.documentationSymbol)
                documentation.add(propName, quote(*prop.documentationSymbol));
        }
        facts.add("propertyCount", number(props.size()))
            .add(
                "propertyNames",
                array(
                    props,
                    [](const auto& prop)
                    {
                        return quote(prop.first);
                    }
                )
            )
            .add("propertyLocations", locations.done())
            .add("propertyDirections", directions.done())
            .add("propertyDocumentation", documentation.done());
    }
    return facts.done();
}

std::string Session::print(uint64_t handle, const Request& request)
{
    ToStringOptions options;
    const std::map<std::string, bool*> switches = {
        {"exhaustive", &options.exhaustive},
        {"useLineBreaks", &options.useLineBreaks},
        {"functionTypeArguments", &options.functionTypeArguments},
        {"hideTableKind", &options.hideTableKind},
        {"hideNamedFunctionTypeParameters", &options.hideNamedFunctionTypeParameters},
        {"hideFunctionSelfArgument", &options.hideFunctionSelfArgument},
        {"hideTableAliasExpansions", &options.hideTableAliasExpansions},
        {"useQuestionMarks", &options.useQuestionMarks},
        {"ignoreSyntheticName", &options.ignoreSyntheticName},
    };
    for (size_t i = 2; i + 1 < request.size(); i += 2)
    {
        if (request[i] == "maxTableLength")
            options.maxTableLength = index(request[i + 1]);
        else if (request[i] == "maxTypeLength")
            options.maxTypeLength = index(request[i + 1]);
        else if (auto found = switches.find(request[i]); found != switches.end())
            *found->second = request[i + 1] == "true";
        else
            throw RequestError("unknown printing option " + request[i]);
    }
    return std::visit(
        [&](auto id)
        {
            return quote(toString(id, options));
        },
        value(handle)
    );
}

std::string Session::results(uint64_t handle)
{
    const Value found = value(handle);
    const bool lasting = handles.at(handle).lasting;
    std::vector<TypeId> head;
    if (auto pack = std::get_if<TypePackId>(&found))
        head = flatten(*pack).first;
    else if (auto function = get<FunctionType>(follow(std::get<TypeId>(found))))
        head = flatten(function->retTypes).first;
    else
        return "null";
    return array(
        head,
        [&](TypeId type)
        {
            return describe(keep(type, lasting));
        }
    );
}

std::string Session::decorated(const std::string& moduleName)
{
    ModulePtr module = checkedModule(moduleName);
    auto [found, added] = checked->decorated.try_emplace(module->name);
    if (added)
    {
        SourceModule& source = sourceModule(moduleName);
        attachTypeData(source, *module);
        found->second = prettyPrintWithTypes(*source.root);
    }
    return quote(found->second);
}

std::string Session::scopes(const std::string& moduleName)
{
    return array(
        checkedModule(moduleName)->scopes,
        [](const auto& entry)
        {
            Object aliases;
            for (const auto& [name, location] : entry.second->typeAliasNameLocations)
                aliases.add(name, tupleJson(location));
            Object imports;
            for (const auto& [name, module] : entry.second->importedModules)
                imports.add(name, quote(module));
            return Object{}
                .add("location", tupleJson(entry.first))
                .add("aliases", aliases.done())
                .add("imports", imports.done())
                .done();
        }
    );
}

std::string Session::module(const std::string& moduleName)
{
    ModulePtr module = checkedModule(moduleName);
    return Object{}
        .add("name", quote(module->name))
        .add("humanReadableName", quote(module->humanReadableName))
        .add("internalTypes", number(module->internalTypes->types.size()))
        .add("interfaceTypes", number(module->interfaceTypes.types.size()))
        .add("checkedInNewSolver", boolean(module->checkedInNewSolver))
        .add("timeout", boolean(module->timeout))
        .add(
            "errors",
            array(
                module->errors,
                [&](const TypeError& e)
                {
                    return error(e);
                }
            )
        )
        .done();
}

bool Session::subtype(uint64_t left, uint64_t right)
{
    const Value sub = value(left);
    const Value super = value(right);
    if (sub.index() != super.index())
        throw RequestError("a type and a type pack cannot be compared");
    ModulePtr module = checkedModule("");
    if (!module->hasModuleScope())
        throw RequestError("the module's scopes were discarded");
    NotNull<Scope> scope{module->getModuleScope().get()};
    InternalErrorReporter ice;
    UnifierSharedState sharedState{&ice};
    NotNull<BuiltinTypes> builtins{frontend().builtinTypes};
    TypeArena normalizerArena;
    Normalizer normalizer{&normalizerArena, builtins, NotNull{&sharedState}, SolverMode::New};
    TypeArena arena;
    TypeCheckLimits limits;
    TypeFunctionRuntime typeFunctionRuntime{NotNull{&ice}, NotNull{&limits}};
    Subtyping subtyping{builtins, NotNull{&arena}, NotNull{&normalizer}, NotNull{&typeFunctionRuntime}, NotNull{&ice}};
    SubtypingResult result = std::holds_alternative<TypeId>(sub)
                                 ? subtyping.isSubtype(std::get<TypeId>(sub), std::get<TypeId>(super), scope)
                                 : subtyping.isSubtype(std::get<TypePackId>(sub), std::get<TypePackId>(super), scope, {});
    if (result.normalizationTooComplex)
        throw RequestError("subtyping hit a normalization limit");
    return result.isSubtype;
}

bool Session::mismatchEquals(size_t position, uint64_t wanted, uint64_t given)
{
    if (!checked || position >= checked->result.errors.size())
        throw RequestError("no diagnostic " + number(position));
    return TypeErrorData(TypeMismatch{type(wanted), type(given)}) == checked->result.errors[position].data;
}

size_t Session::upperBoundContributors(uint64_t handle, const std::string& moduleName)
{
    ModulePtr module = checkedModule(moduleName);
    const auto* found = module->upperBoundContributors.find(type(handle));
    if (!found)
        throw RequestError("Luau recorded no upper bound contributors for this type");
    return found->size();
}

std::string Session::run(const Request& request)
{
    internalErrorCalls.reset();
    const std::string& operation = request.at(0);
    auto handle = [&](size_t i) -> uint64_t
    {
        return index(request.at(i));
    };
    if (operation == "setup")
    {
        recheckModules();
        if (!runSetup(fixture(), request.at(1)))
            throw RequestError("unknown setup " + request.at(1));
        return "null";
    }
    if (operation == "clear")
    {
        forgetResults();
        fixture().fileResolver.source.clear();
        fixture().fileResolver.sourceTypes.clear();
        frontend().clear();
        return "null";
    }
    if (operation == "timeLimit")
    {
        frontend().options.moduleTimeLimitSec = double(index(request.at(1)));
        return "null";
    }
    if (operation == "retainGraphs")
    {
        const bool wanted = request.at(1) == "true";
        if (bool& current = frontend().options.retainFullTypeGraphs; current != wanted)
        {
            current = wanted;
            recheckModules();
        }
        return "null";
    }
    if (operation == "source")
        return source(request.at(1), request.at(2), request.at(3));
    if (operation == "define")
        return define(request.at(1));
    if (operation == "check")
        return check(request.at(1), request.at(2));
    if (operation == "select")
        return select(request);
    if (operation == "describe")
        return describe(handle(1));
    if (operation == "print")
        return print(handle(1), request);
    if (operation == "results")
        return results(handle(1));
    if (operation == "decorated")
        return decorated(request.at(1));
    if (operation == "scopes")
        return scopes(request.at(1));
    if (operation == "module")
        return module(request.at(1));
    if (operation == "same")
        return boolean(value(handle(1)) == value(handle(2)));
    if (operation == "sameFollowed")
        return boolean(
            std::visit(
                [](auto left, auto right)
                {
                    if constexpr (std::is_same_v<decltype(left), decltype(right)>)
                        return follow(left) == follow(right);
                    else
                        return false;
                },
                value(handle(1)),
                value(handle(2))
            )
        );
    if (operation == "subtype")
        return boolean(subtype(handle(1), handle(2)));
    if (operation == "mismatchEquals")
        return boolean(mismatchEquals(index(request.at(1)), handle(2), handle(3)));
    if (operation == "upperBoundContributors")
        return number(upperBoundContributors(handle(1), request.at(2)));
    if (operation == "printCalls")
    {
        if (!checked)
            throw RequestError("nothing has been checked since the last change");
        return number(checked->printCalls);
    }
    throw RequestError("unknown operation " + operation);
}

} // namespace LuauFixture
