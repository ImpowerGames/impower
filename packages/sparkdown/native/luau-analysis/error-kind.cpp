#include "error-kind.h"

namespace SparkdownAnalysis {

namespace {

struct KindName {
#define KIND(Name) \
    const char* operator()(const Luau::Name&) const { return #Name; }
    KIND(TypeMismatch) KIND(UnknownSymbol) KIND(UnknownProperty) KIND(NotATable) KIND(CannotExtendTable) KIND(CannotCompareUnrelatedTypes)
    KIND(OnlyTablesCanHaveMethods) KIND(DuplicateTypeDefinition) KIND(CountMismatch) KIND(FunctionDoesNotTakeSelf)
    KIND(FunctionRequiresSelf) KIND(OccursCheckFailed) KIND(UnknownRequire) KIND(IncorrectGenericParameterCount) KIND(SyntaxError)
    KIND(CodeTooComplex) KIND(UnificationTooComplex) KIND(UnknownPropButFoundLikeProp) KIND(GenericError) KIND(InternalError)
    KIND(ConstraintSolvingIncompleteError) KIND(CannotCallNonFunction) KIND(ExtraInformation) KIND(DeprecatedApiUsed)
    KIND(ModuleHasCyclicDependency) KIND(CyclicModuleTopLevelAccess) KIND(IllegalRequire) KIND(FunctionExitsWithoutReturning)
    KIND(DuplicateGenericParameter) KIND(CannotAssignToNever) KIND(CannotInferBinaryOperation) KIND(MissingProperties)
    KIND(SwappedGenericTypeParameter) KIND(OptionalValueAccess) KIND(MissingUnionProperty) KIND(TypesAreUnrelated)
    KIND(NormalizationTooComplex) KIND(TypePackMismatch) KIND(DynamicPropertyLookupOnExternTypesUnsafe) KIND(UninhabitedTypeFunction)
    KIND(UninhabitedTypePackFunction) KIND(WhereClauseNeeded) KIND(PackWhereClauseNeeded) KIND(CheckedFunctionCallError)
    KIND(NonStrictFunctionDefinitionError) KIND(PropertyAccessViolation) KIND(CheckedFunctionIncorrectArgs) KIND(UnexpectedTypeInSubtyping)
    KIND(UnexpectedTypePackInSubtyping) KIND(ExplicitFunctionAnnotationRecommended) KIND(UserDefinedTypeFunctionError)
    KIND(BuiltInTypeFunctionError) KIND(ReservedIdentifier) KIND(UnexpectedArrayLikeTableItem) KIND(CannotCheckDynamicStringFormatCalls)
    KIND(GenericTypeCountMismatch) KIND(GenericTypePackCountMismatch) KIND(MultipleNonviableOverloads) KIND(RecursiveRestraintViolation)
    KIND(GenericBoundsMismatch) KIND(UnappliedTypeFunction) KIND(InstantiateGenericsOnNonFunction) KIND(TypeInstantiationCountMismatch)
    KIND(AmbiguousFunctionCall) KIND(UninitializedFieldAccess) KIND(TypeAnnotationRequired) KIND(ConstructorsShouldNotReturnAnything)
#undef KIND
};

}

const char* errorKind(const Luau::TypeError& error) { return Luau::visit(KindName{}, error.data); }

}
