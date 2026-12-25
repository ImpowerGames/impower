#pragma once
#include "Luau/Module.h"
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

namespace SparkdownAnalysis {

extern const char* const kAnyValueName;
extern const char* const kStringValueName;
extern const char* const kStoryTextValueName;
extern const char* const kMakeName;

struct NewValue {
    Luau::AstExprGroup* value;
    Luau::AstExpr* any;
    Luau::AstExpr* made;
};

struct StoryBlock {
    Luau::AstStatBlock* block;
    Luau::AstArray<Luau::AstStat*> own;
    Luau::AstArray<Luau::AstStat*> withStory;
};

struct ReturnsAny {
    Luau::AstExprFunction* function;
    Luau::AstTypePack* any;
};

struct DefinitionReading {
    std::vector<NewValue> newValues;
    std::vector<StoryBlock> storyBlocks;
    std::vector<ReturnsAny> severalReturns;
};

struct UnitAst {
    std::shared_ptr<Luau::SourceModule> source;
    DefinitionReading reading;
};

class ReadForDefinitions {
public:
    explicit ReadForDefinitions(const DefinitionReading& reading);
    ~ReadForDefinitions();
    ReadForDefinitions(const ReadForDefinitions&) = delete;
    ReadForDefinitions& operator=(const ReadForDefinitions&) = delete;

private:
    const DefinitionReading& reading;
};

UnitAst decodeUnitAst(const std::uint8_t* data, std::size_t size, const std::string& moduleName);

}
