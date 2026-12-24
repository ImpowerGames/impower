// This file is part of the Luau programming language and is licensed under MIT License; see LICENSE.txt for details
#include "fixtures.h"

#include "Luau/BuiltinDefinitions.h"
#include "Luau/Normalize.h"
#include "Luau/Scope.h"
#include "Luau/Type.h"
#include "Luau/TypeInfer.h"

#include <map>

using namespace Luau;

LUAU_FASTFLAG(DebugLuauForceOldSolver)
LUAU_FASTFLAG(DebugLuauUserDefinedClasses)
LUAU_FASTFLAG(LuauAllowGlobalDeclarationToBeCalledClass)

std::optional<unsigned> randomSeed;

namespace LuauFixture
{

namespace
{

struct MagicInstanceIsA final : MagicFunction
{
    std::optional<WithPredicate<TypePackId>> handleOldSolver(
        TypeChecker& typeChecker,
        const ScopePtr& scope,
        const AstExprCall& expr,
        WithPredicate<TypePackId> withPredicate
    ) override
    {
        if (expr.args.size != 1)
            return std::nullopt;

        auto index = expr.func->as<Luau::AstExprIndexName>();
        auto str = expr.args.data[0]->as<Luau::AstExprConstantString>();
        if (!index || !str)
            return std::nullopt;

        std::optional<LValue> lvalue = tryGetLValue(*index->expr);
        std::optional<TypeFun> tfun = scope->lookupType(std::string(str->value.data, str->value.size));
        if (!lvalue || !tfun)
            return std::nullopt;

        ModulePtr module = typeChecker.currentModule;
        TypePackId booleanPack = module->internalTypes->addTypePack({typeChecker.booleanType});
        return WithPredicate<TypePackId>{booleanPack, {IsAPredicate{std::move(*lvalue), expr.location, tfun->type}}};
    }

    bool infer(const MagicFunctionCallContext&) override
    {
        return false;
    }

    void refine(const MagicRefinementContext& ctx) override
    {
        if (ctx.callSite->args.size != 1 || ctx.discriminantTypes.empty())
            return;

        auto index = ctx.callSite->func->as<Luau::AstExprIndexName>();
        auto str = ctx.callSite->args.data[0]->as<Luau::AstExprConstantString>();
        if (!index || !str)
            return;

        std::optional<TypeId> discriminantTy = ctx.discriminantTypes[0];
        if (!discriminantTy)
            return;

        std::optional<TypeFun> tfun = ctx.scope->lookupType(std::string(str->value.data, str->value.size));
        if (!tfun)
            return;

        LUAU_ASSERT(get<BlockedType>(*discriminantTy));
        asMutable(*discriminantTy)->ty.emplace<BoundType>(tfun->type);
    }
};

template<typename T>
struct HolderOf final : Holder
{
    struct Open final : T
    {
        Frontend* current()
        {
            return this->frontend ? &*this->frontend : nullptr;
        }
    };

    Fixture& fixture() override
    {
        return value;
    }

    Frontend* frontend() override
    {
        return value.current();
    }

    Open value;
};

template<typename T>
std::unique_ptr<Holder> make()
{
    return std::make_unique<HolderOf<T>>();
}

void createCyclicUnion(Fixture& fixture)
{
    TypeArena& arena = fixture.getFrontend().globals.globalTypes;
    unfreeze(arena);

    TypeId badCyclicUnionTy = arena.freshType(fixture.getBuiltins(), fixture.getFrontend().globals.globalScope.get());
    UnionType u;

    u.options.push_back(badCyclicUnionTy);
    u.options.push_back(arena.addType(
        TableType{
            {},
            TableIndexer{fixture.getBuiltins()->numberType, fixture.getBuiltins()->numberType},
            TypeLevel{},
            fixture.getFrontend().globals.globalScope.get(),
            TableState::Sealed
        }
    ));

    asMutable(badCyclicUnionTy)->ty.emplace<UnionType>(std::move(u));

    fixture.getFrontend().globals.globalScope->exportedTypeBindings["BadCyclicUnion"] = TypeFun{{}, badCyclicUnionTy};

    freeze(arena);
}

void createReadWriteExternTypes(Fixture& fixture)
{
    TypeArena& arena = fixture.getFrontend().globals.globalTypes;

    unfreeze(arena);

    TypeId instanceType = arena.addType(ExternType{"Instance", {}, std::nullopt, std::nullopt, {}, {}, "Test", {}});
    getMutable<ExternType>(instanceType)->props = {{"Parent", Property::rw(instanceType)}};

    TypeId workspaceType = arena.addType(ExternType{"Workspace", {}, std::nullopt, std::nullopt, {}, {}, "Test", {}});

    TypeId scriptType = arena.addType(
        ExternType{"Script", {{"Parent", Property::rw(workspaceType, instanceType)}}, instanceType, std::nullopt, {}, {}, "Test", {}}
    );

    TypeId partType = arena.addType(
        ExternType{
            "Part",
            {{"BrickColor", Property::rw(fixture.getBuiltins()->stringType)}, {"Parent", Property::rw(workspaceType, instanceType)}},
            instanceType,
            std::nullopt,
            {},
            {},
            "Test",
            {}
        }
    );

    getMutable<ExternType>(workspaceType)->props = {{"Script", Property::readonly(scriptType)}, {"Part", Property::readonly(partType)}};

    fixture.getFrontend().globals.globalScope->bindings[fixture.getFrontend().globals.globalNames.names->getOrAdd("script")] = Binding{scriptType};

    freeze(arena);
}

void createGlobalTableAlias(Fixture& fixture)
{
    GlobalTypes& globals = fixture.getFrontend().globals;
    TypeArena& arena = globals.globalTypes;

    unfreeze(arena);

    globals.globalScope->exportedTypeBindings["GlobalTable"] = TypeFun{{}, arena.addType(TableType{TableState::Sealed, TypeLevel{}})};

    freeze(arena);
}

void createVariadicFunctions(Fixture& fixture)
{
    TypeArena& arena = fixture.getFrontend().globals.globalTypes;

    unfreeze(arena);

    TypePackId listOfNumbers = arena.addTypePack(TypePackVar{VariadicTypePack{fixture.getBuiltins()->numberType}});
    TypePackId listOfStrings = arena.addTypePack(TypePackVar{VariadicTypePack{fixture.getBuiltins()->stringType}});

    addGlobalBinding(
        fixture.getFrontend().globals,
        "foo",
        arena.addType(FunctionType{listOfNumbers, arena.addTypePack({fixture.getBuiltins()->numberType})}),
        "@test"
    );
    addGlobalBinding(
        fixture.getFrontend().globals,
        "bar",
        arena.addType(
            FunctionType{
                arena.addTypePack({{fixture.getBuiltins()->numberType}, listOfStrings}), arena.addTypePack({fixture.getBuiltins()->numberType})
            }
        ),
        "@test"
    );

    freeze(arena);
}

void registerNonStrictBuiltins(Fixture& fixture)
{
    Luau::unfreeze(fixture.getFrontend().globals.globalTypes);
    Luau::unfreeze(fixture.getFrontend().globalsForAutocomplete.globalTypes);

    registerBuiltinGlobals(fixture.getFrontend(), fixture.getFrontend().globals);
    fixture.registerTestTypes();

    Luau::freeze(fixture.getFrontend().globals.globalTypes);
    Luau::freeze(fixture.getFrontend().globalsForAutocomplete.globalTypes);
}

} // namespace

const std::string NonStrictTypeCheckerFixture::definitions = R"BUILTIN_SRC(
@checked declare function abs(n: number): number
@checked declare function lower(s: string): string
declare function cond() : boolean
@checked declare function contrived(n : Not<number>) : number

-- interesting types of things that we would like to mark as checked
@checked declare function onlyNums(...: number) : number
@checked declare function mixedArgs(x: string, ...: number) : number
@checked declare function optionalArg(x: string?) : number
declare foo: {
    bar: @checked (number) -> number,
}

@checked declare function optionalArgsAtTheEnd1(x: string, y: number?, z: number?) : number
@checked declare function optionalArgsAtTheEnd2(x: string, y: number?, z: string) : number

type DateTypeArg = {
    year: number,
    month: number,
    day: number,
    hour: number?,
    min: number?,
    sec: number?,
    isdst: boolean?,
}

declare os : {
    time: @checked (time: DateTypeArg?) -> number
}

@checked declare function require(target : any) : any
@checked declare function getAllTheArgsWrong(one: string, two: number, three: boolean) : any
)BUILTIN_SRC";

Frontend& NonStrictTypeCheckerFixture::getFrontend()
{
    if (frontend)
        return *frontend;

    Frontend& f = Fixture::getFrontend();
    registerHiddenTypes(f);
    registerTestTypes();
    return *frontend;
}

ClassesFixture::ClassesFixture()
    : sff_DebugLuauUserDefinedClasses{FFlag::DebugLuauUserDefinedClasses, true}
    , sff_LuauAllowGlobalDeclarationToBeCalledClass{FFlag::LuauAllowGlobalDeclarationToBeCalledClass, true}
{
}

Frontend& ClassesFixture::getFrontend()
{
    if (frontend)
        return *frontend;

    const std::string definitions = R"LUAU_SRC(
@checked declare function require(target: any): any
declare function sqrt(n: number): number
declare function tostring<T>(value: T): string

declare class: {
    isinstance: @checked (o: unknown, c: class) -> boolean,
    classof: @checked (o: unknown) -> class?
}
)LUAU_SRC";

    Frontend& f = Fixture::getFrontend();
    Luau::unfreeze(f.globals.globalTypes);

    f.loadDefinitionFile(f.globals, f.globals.globalScope, definitions, "@test", false);
    AstName reqName = f.globals.globalNames.names->getOrAdd("require");
    auto it = f.globals.globalScope->bindings.find(reqName);
    LUAU_ASSERT(it != f.globals.globalScope->bindings.end());
    attachTag(it->second.typeId, kRequireTagName);
    attachMagicFunction(it->second.typeId, std::make_shared<MagicRequire>());
    registerTestTypes();
    Luau::freeze(f.globals.globalTypes);

    return *frontend;
}

NegationFixture::NegationFixture()
{
    registerHiddenTypes(getFrontend());
}

TypeStateFixture::TypeStateFixture()
    : dcr{FFlag::DebugLuauForceOldSolver, false}
{
}

Frontend& RefinementExternTypeFixture::getFrontend()
{
    if (frontend)
        return *frontend;

    Frontend& f = BuiltinsFixture::getFrontend();
    TypeArena& arena = getFrontend().globals.globalTypes;

    std::optional<TypeId> rootSuper = std::make_optional(f.builtinTypes->externType);

    unfreeze(arena);
    TypeId vec3 = arena.addType(ExternType{"Vector3", {}, rootSuper, std::nullopt, {}, nullptr, "Test", {}});
    getMutable<ExternType>(vec3)->props = {
        {"X", Property{f.builtinTypes->numberType}},
        {"Y", Property{f.builtinTypes->numberType}},
        {"Z", Property{f.builtinTypes->numberType}},
    };

    TypeId inst = arena.addType(ExternType{"Instance", {}, rootSuper, std::nullopt, {}, nullptr, "Test", {}});

    TypePackId isAParams = arena.addTypePack({inst, f.builtinTypes->stringType});
    TypePackId isARets = arena.addTypePack({f.builtinTypes->booleanType});
    TypeId isA = arena.addType(FunctionType{isAParams, isARets});
    getMutable<FunctionType>(isA)->magic = std::make_shared<MagicInstanceIsA>();

    getMutable<ExternType>(inst)->props = {
        {"Name", Property{f.builtinTypes->stringType}},
        {"IsA", Property{isA}},
    };

    TypeId scriptConnection = arena.addType(ExternType("ExternScriptConnection", {}, inst, std::nullopt, {}, nullptr, "Test", {}));
    TypePackId disconnectArgs = arena.addTypePack({scriptConnection});
    TypeId disconnect = arena.addType(FunctionType{disconnectArgs, f.builtinTypes->emptyTypePack});
    getMutable<ExternType>(scriptConnection)->props = {
        {"Disconnect", Property{disconnect}},
    };

    TypeId folder = f.globals.globalTypes.addType(ExternType{"Folder", {}, inst, std::nullopt, {}, nullptr, "Test", {}});
    TypeId part = f.globals.globalTypes.addType(ExternType{"Part", {}, inst, std::nullopt, {}, nullptr, "Test", {}});
    getMutable<ExternType>(part)->props = {
        {"Position", Property{vec3}},
    };

    TypeId optionalPart = arena.addType(UnionType{{part, f.builtinTypes->nilType}});
    TypeId weldConstraint = getFrontend().globals.globalTypes.addType(ExternType{"WeldConstraint", {}, inst, std::nullopt, {}, nullptr, "Test", {}});
    getMutable<ExternType>(weldConstraint)->props = {
        {"Part0", Property{optionalPart}},
        {"Part1", Property{optionalPart}},
    };

    f.globals.globalScope->exportedTypeBindings["Vector3"] = TypeFun{{}, vec3};
    f.globals.globalScope->exportedTypeBindings["Instance"] = TypeFun{{}, inst};
    f.globals.globalScope->exportedTypeBindings["ExternScriptConnection"] = TypeFun{{}, scriptConnection};
    f.globals.globalScope->exportedTypeBindings["Folder"] = TypeFun{{}, folder};
    f.globals.globalScope->exportedTypeBindings["Part"] = TypeFun{{}, part};
    f.globals.globalScope->exportedTypeBindings["WeldConstraint"] = TypeFun{{}, weldConstraint};

    for (const auto& [name, ty] : f.globals.globalScope->exportedTypeBindings)
        persist(ty.type);
    f.setLuauSolverMode(!FFlag::DebugLuauForceOldSolver ? SolverMode::New : SolverMode::Old);

    freeze(getFrontend().globals.globalTypes);
    return *frontend;
}

std::unique_ptr<Holder> makeFixture(const std::string& name)
{
    static const std::map<std::string, std::unique_ptr<Holder> (*)()> fixtures = {
        {"Fixture", make<Fixture>},
        {"BuiltinsFixture", make<BuiltinsFixture>},
        {"IsSubtypeFixture", make<IsSubtypeFixture>},
        {"ExternTypeFixture", make<ExternTypeFixture>},
        {"ClassesFixture", make<ClassesFixture>},
        {"NegationFixture", make<NegationFixture>},
        {"TypeStateFixture", make<TypeStateFixture>},
        {"RefinementExternTypeFixture", make<RefinementExternTypeFixture>},
        {"NonStrictTypeCheckerFixture", make<NonStrictTypeCheckerFixture>},
    };
    auto found = fixtures.find(name);
    return found == fixtures.end() ? nullptr : found->second();
}

bool runSetup(Fixture& fixture, const std::string& name)
{
    if (name == "hiddenTypes")
        registerHiddenTypes(fixture.getFrontend());
    else if (name == "someExternTypes")
        createSomeExternTypes(fixture.getFrontend());
    else if (name == "cyclicUnion")
        createCyclicUnion(fixture);
    else if (name == "readWriteExternTypes")
        createReadWriteExternTypes(fixture);
    else if (name == "globalTableAlias")
        createGlobalTableAlias(fixture);
    else if (name == "variadicFunctions")
        createVariadicFunctions(fixture);
    else if (name == "nonStrictBuiltins")
        registerNonStrictBuiltins(fixture);
    else if (name == "secondBuiltinsFixture")
    {
        BuiltinsFixture second;
    }
    else if (name == "newSolver")
        fixture.getFrontend().setLuauSolverMode(SolverMode::New);
    else
        return false;
    return true;
}

} // namespace LuauFixture
