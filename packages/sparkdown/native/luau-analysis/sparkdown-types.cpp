#include "sparkdown-types.h"
#include "Luau/Ast.h"
#include "Luau/BuiltinDefinitions.h"
#include "Luau/ConstraintSolver.h"
#include "Luau/TypeArena.h"
#include "Luau/TypeChecker2.h"
#include "Luau/TypePack.h"
#include <algorithm>

namespace SparkdownAnalysis {

using namespace Luau;

namespace {

struct JoinTypes {
    TypeId storyText;
    TypeId storyTextOrString;
    TypeId piece;
    TypeId separator;
    TypeId bound;
    TypeId index;
};

struct Join {
    std::vector<TypeId> head;
    std::optional<TypeId> element;
    TypeId result;
};

struct MagicStoryTextConcat final : MagicFunction {
    JoinTypes types;
    explicit MagicStoryTextConcat(JoinTypes types)
        : types(types) {}

    bool isStoryText(std::optional<TypeId> ty) const {
        if (!ty) return false;
        auto options = get<UnionType>(follow(*ty));
        if (!options) return follow(*ty) == types.storyText;
        return begin(options) != end(options) && std::all_of(begin(options), end(options), [&](TypeId option) { return follow(option) == types.storyText; });
    }
    bool mayHoldStoryText(std::optional<TypeId> ty) const {
        if (!ty) return false;
        auto options = get<UnionType>(follow(*ty));
        return options && std::any_of(begin(options), end(options), [&](TypeId option) { return follow(option) == types.storyText; });
    }

    std::optional<Join> join(const AstExprCall& call, TypePackId arguments) const {
        auto [head, tail] = flatten(arguments);
        if (tail || head.size() != call.args.size || head.empty() || head.size() > 4) return std::nullopt;
        std::optional<TypeId> element;
        TypeId list = follow(head[0]);
        if (!get<AnyType>(list)) {
            auto table = get<TableType>(list);
            if (!table) return std::nullopt;
            if (!table->indexer) {
                if (!table->props.empty()) return std::nullopt;
            } else {
                if (follow(table->indexer->indexType) != types.index) return std::nullopt;
                TypeId value = follow(table->indexer->indexResultType);
                if (!get<AnyType>(value) && !get<UnknownType>(value)) element = value;
            }
        }
        std::optional<TypeId> separator = head.size() > 1 ? std::optional<TypeId>(head[1]) : std::nullopt;
        if (isStoryText(separator) || isStoryText(element)) return Join{std::move(head), element, types.storyText};
        if (mayHoldStoryText(separator) || mayHoldStoryText(element)) return Join{std::move(head), element, types.storyTextOrString};
        return std::nullopt;
    }

    std::optional<WithPredicate<TypePackId>> handleOldSolver(
        TypeChecker&, const ScopePtr&, const AstExprCall&, WithPredicate<TypePackId>) override {
        return std::nullopt;
    }
    bool infer(const MagicFunctionCallContext& context) override {
        auto joined = join(*context.callSite, context.arguments);
        if (!joined) return false;
        asMutable(context.result)->ty.emplace<BoundTypePack>(context.solver->arena->addTypePack({joined->result}));
        return true;
    }
    bool typeCheck(const MagicFunctionTypeCheckContext& context) override {
        auto& call = *context.callSite;
        auto joined = join(call, context.arguments);
        if (!joined) return false;
        if (joined->element) context.typechecker->testIsSubtype(*joined->element, types.piece, call.args.data[0]->location);
        for (size_t i = 1; i < joined->head.size(); ++i)
            context.typechecker->testIsSubtype(follow(joined->head[i]), i == 1 ? types.separator : types.bound, call.args.data[i]->location);
        return true;
    }
};

void registerStringMethods(GlobalTypes& globals) {
    TypeArena& arena = globals.globalTypes;
    auto builtins = globals.builtinTypes;
    TypeId string = builtins->stringType;
    TypeId number = builtins->numberType;
    TypeId optionalString = makeOption(builtins, arena, string);
    auto method = [&](std::initializer_list<TypeId> parameters, TypeId result) {
        TypeId function = makeFunction(arena, std::nullopt, parameters, {result});
        persist(function);
        return Property{function};
    };
    TypeId library = follow(getGlobalBinding(globals, "string"));
    auto& functions = getMutable<TableType>(library)->props;
    for (const char* name : {"trim", "trimstart", "trimend"}) functions[name] = method({string}, string);
    for (const char* name : {"contains", "startswith", "endswith"}) functions[name] = method({string, string}, builtins->booleanType);

    TableType methods = *get<TableType>(library);
    for (const char* name : {"padstart", "padend"}) methods.props[name] = method({string, number, optionalString}, string);
    methods.props["at"] = method({string, number}, optionalString);
    TypeId index = arena.addType(std::move(methods));
    persist(index);
    getMutable<TableType>(follow(*getMetatable(string, builtins)))->props["__index"] = Property{index};
}

}

SparkdownTypes registerSparkdownTypes(GlobalTypes& globals) {
    TypeArena& arena = globals.globalTypes;
    auto builtins = globals.builtinTypes;
    TypeId storyText = arena.addType(ExternType{"StoryText", {}, std::nullopt, std::nullopt, {}, {}, "@sparkdown", std::nullopt});
    TypeId metatable = arena.addType(TableType{{}, std::nullopt, TypeLevel{}, TableState::Sealed});
    getMutable<ExternType>(storyText)->metatable = metatable;
    TypeId piece = makeUnion(arena, {storyText, builtins->stringType, builtins->numberType});
    auto& props = getMutable<TableType>(metatable)->props;
    props["__concat"] = {makeFunction(arena, storyText, {piece}, {storyText})};
    props["__len"] = {makeFunction(arena, storyText, {}, {builtins->numberType})};
    props["__eq"] = {makeFunction(arena, storyText, {storyText}, {builtins->booleanType})};
    persist(storyText);
    persist(metatable);

    JoinTypes types;
    types.storyText = storyText;
    types.storyTextOrString = makeUnion(arena, {storyText, builtins->stringType});
    types.piece = piece;
    types.separator = makeOption(builtins, arena, piece);
    types.bound = makeOption(builtins, arena, builtins->numberType);
    types.index = builtins->numberType;
    for (TypeId type : {types.storyTextOrString, types.separator, types.bound}) persist(type);
    if (auto table = getMutable<TableType>(getGlobalBinding(globals, "table")))
        attachMagicFunction(*table->props["concat"].readTy, std::make_shared<MagicStoryTextConcat>(types));
    registerStringMethods(globals);
    auto makes = [&](TypeId type) {
        TypeId function = arena.addType(FunctionType{builtins->anyTypePack, arena.addTypePack({type})});
        persist(function);
        return function;
    };
    return {storyText, makes(builtins->stringType), makes(storyText)};
}

}
