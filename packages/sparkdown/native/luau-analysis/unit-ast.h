#pragma once
#include "Luau/Ast.h"
#include "Luau/Module.h"
#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <set>
#include <string>
#include <vector>

namespace SparkdownAnalysis {

extern const char* const kAnyValueName;
extern const char* const kStringValueName;
extern const char* const kStoryTextValueName;
extern const char* const kMakeName;
extern const char* const kValueName;
extern const char* const kNewName;
extern const char* const kDefaultsName;
extern const char* const kAnnotationMark;

struct NewValue {
    Luau::AstExprGroup* value;
    Luau::AstExpr* any;
    Luau::AstExpr* made;
    Luau::AstExpr* typed;
    Luau::AstExpr* definition;
    const char* kind;
};

struct UnfinishedMember {
    Luau::AstExprError* hole;
    Luau::AstExprIndexName* member;
};

struct StoryBlock {
    Luau::AstStatBlock* block;
    Luau::AstArray<Luau::AstStat*> own;
    Luau::AstArray<Luau::AstStat*> withStory;
    Luau::AstArray<Luau::AstStat*> withReads;
    std::vector<UnfinishedMember> unfinished;
};

struct ReturnsAny {
    Luau::AstExprFunction* function;
    Luau::AstTypePack* any;
};

struct DefinitionReading {
    std::vector<NewValue> newValues;
    std::vector<StoryBlock> storyBlocks;
    std::vector<ReturnsAny> unfollowed;
};

struct KnownValues : Luau::AstVisitor {
    std::map<Luau::AstLocal*, std::vector<Luau::AstExpr*>> stored;

    bool visit(Luau::AstStatLocal* node) override;
    bool visit(Luau::AstStatAssign* node) override;
    bool isKnown(Luau::AstExpr* expr) const;

protected:
    virtual bool isDefinition(Luau::AstExprIndexName* path) const;

private:
    void store(Luau::AstLocal* local, const Luau::AstArray<Luau::AstExpr*>& values, std::size_t at);
    bool isKnown(Luau::AstExpr* expr, std::set<Luau::AstLocal*>& seen) const;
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

class ReadForTypes {
public:
    ReadForTypes(const DefinitionReading& reading, const std::set<std::string>& kinds);
    ~ReadForTypes();
    ReadForTypes(const ReadForTypes&) = delete;
    ReadForTypes& operator=(const ReadForTypes&) = delete;

private:
    const DefinitionReading& reading;
};

bool isMadeName(const std::string& name);
void hideMadeNames(Luau::Module& module);
std::string withoutReasons(const std::string& reason, const std::function<bool(const std::string&)>& isDropped);

UnitAst decodeUnitAst(const std::uint8_t* data, std::size_t size, const std::string& moduleName);

}
