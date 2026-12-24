#pragma once
#include "Luau/Module.h"
#include <cstdint>
#include <memory>
#include <string>

namespace SparkdownAnalysis {

extern const char* const kAnyValueName;
extern const char* const kStringValueName;
extern const char* const kStoryTextValueName;

std::shared_ptr<Luau::SourceModule> decodeUnitAst(const std::uint8_t* data, std::size_t size, const std::string& moduleName);

}
