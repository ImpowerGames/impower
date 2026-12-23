#pragma once
#include "Luau/GlobalTypes.h"
#include "Luau/Type.h"

namespace SparkdownAnalysis {

struct SparkdownTypes {
    Luau::TypeId storyText;
    Luau::TypeId makeString;
    Luau::TypeId makeStoryText;
};

SparkdownTypes registerSparkdownTypes(Luau::GlobalTypes& globals);

}
