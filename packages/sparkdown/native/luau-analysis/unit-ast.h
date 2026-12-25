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

struct UnitAst {
    std::shared_ptr<Luau::SourceModule> source;
    std::vector<NewValue> newValues;
};

class ReadAsMade {
public:
    explicit ReadAsMade(const std::vector<NewValue>& values);
    ~ReadAsMade();
    ReadAsMade(const ReadAsMade&) = delete;
    ReadAsMade& operator=(const ReadAsMade&) = delete;

private:
    const std::vector<NewValue>& values;
};

UnitAst decodeUnitAst(const std::uint8_t* data, std::size_t size, const std::string& moduleName);

}
