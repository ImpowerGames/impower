// Adapter for the official Luau compiler and VM (MIT, ../LICENSE.txt).
#include "lua.h"
#include "lualib.h"
#include "luacode.h"
#include "Luau/Common.h"
#include "Luau/ExperimentalFlags.h"
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

static void enableFlags()
{
    static bool enabled = false;
    if (enabled)
        return;
    for (Luau::FValue<bool>* flag = Luau::FValue<bool>::list; flag; flag = flag->next)
        if (strncmp(flag->name, "Luau", 4) == 0 && !Luau::isAnalysisFlagExperimental(flag->name))
            flag->value = true;
    enabled = true;
}

static std::string output;
static std::vector<size_t> printEnds;
static std::string returned;
static std::string failure;
static long long interrupts;
static long long interruptLimit;

static lua_CompileOptions compileOptions()
{
    lua_CompileOptions options = {};
    options.optimizationLevel = 1;
    options.debugLevel = 1;
    options.typeInfoLevel = 1;
    return options;
}

static void appendValues(lua_State* L, int first, int last, std::string& to)
{
    for (int i = first; i <= last; i++)
    {
        size_t l;
        const char* s = luaL_tolstring(L, i, &l);
        if (i > first)
            to.append("\t", 1);
        to.append(s, l);
        lua_pop(L, 1);
    }
}

static int capturePrint(lua_State* L)
{
    std::string line;
    appendValues(L, 1, lua_gettop(L), line);
    output.append(line);
    output.append("\n", 1);
    printEnds.push_back(output.size());
    return 0;
}

static int formatReturned(lua_State* L)
{
    appendValues(L, 1, lua_gettop(L), returned);
    return 0;
}

static int loadstring(lua_State* L)
{
    size_t l = 0;
    const char* s = luaL_checklstring(L, 1, &l);
    const char* chunkname = luaL_optstring(L, 2, s);
    lua_setsafeenv(L, LUA_ENVIRONINDEX, false);
    lua_CompileOptions options = compileOptions();
    size_t bytecodeSize = 0;
    char* bytecode = luau_compile(s, l, &options, &bytecodeSize);
    int result = luau_load(L, chunkname, bytecode, bytecodeSize, 0);
    free(bytecode);
    if (result == 0)
        return 1;
    lua_pushnil(L);
    lua_insert(L, -2);
    return 2;
}

static int collectgarbage(lua_State* L)
{
    const char* option = luaL_optstring(L, 1, "collect");
    if (strcmp(option, "collect") == 0)
    {
        lua_gc(L, LUA_GCCOLLECT, 0);
        return 0;
    }
    if (strcmp(option, "count") == 0)
    {
        lua_pushnumber(L, lua_gc(L, LUA_GCCOUNT, 0));
        return 1;
    }
    luaL_error(L, "collectgarbage must be called with 'count' or 'collect'");
}

static void interrupt(lua_State* L, int gc)
{
    if (gc >= 0 || interruptLimit <= 0)
        return;
    if (++interrupts > interruptLimit)
    {
        interrupts = 0;
        luaL_error(L, "oracle interrupt limit exceeded");
    }
}

static void setFailure(lua_State* L)
{
    if (lua_isstring(L, -1))
    {
        size_t l;
        const char* message = lua_tolstring(L, -1, &l);
        failure.assign(message, l);
    }
    else
        failure = std::string("(error object is a ") + luaL_typename(L, -1) + " value)";
}

static int finish(lua_State* L, int status)
{
    lua_close(L);
    return status;
}

extern "C" int run_snippet(const char* source, size_t length, const char* chunkname, double limit)
{
    enableFlags();
    output.clear();
    printEnds.clear();
    returned.clear();
    failure.clear();
    interrupts = 0;
    interruptLimit = (long long)limit;

    lua_State* L = luaL_newstate();
    luaL_openlibs(L);
    static const luaL_Reg funcs[] = {
        {"collectgarbage", collectgarbage},
        {"loadstring", loadstring},
        {"print", capturePrint},
        {NULL, NULL},
    };
    lua_pushvalue(L, LUA_GLOBALSINDEX);
    luaL_register(L, NULL, funcs);
    lua_pop(L, 1);
    luaL_sandbox(L);
    luaL_sandboxthread(L);
    lua_pushvalue(L, LUA_GLOBALSINDEX);
    lua_setfield(L, -1, "_G");
    lua_callbacks(L)->interrupt = interrupt;

    lua_CompileOptions options = compileOptions();
    size_t bytecodeSize = 0;
    char* bytecode = luau_compile(source, length, &options, &bytecodeSize);
    int result = luau_load(L, chunkname, bytecode, bytecodeSize, 0);
    free(bytecode);
    if (result != 0)
    {
        setFailure(L);
        return finish(L, 1);
    }
    int status = lua_resume(L, NULL, 0);
    if (status == LUA_OK)
    {
        int count = lua_gettop(L);
        lua_pushcfunction(L, formatReturned, "formatReturned");
        lua_insert(L, 1);
        if (lua_pcall(L, count, 0, 0) == LUA_OK)
            return finish(L, 0);
        returned.clear();
        setFailure(L);
        return finish(L, 2);
    }
    if (status == LUA_YIELD)
        failure = "thread yielded unexpectedly";
    else
        setFailure(L);
    return finish(L, 2);
}

extern "C" const char* output_data()
{
    return output.data();
}

extern "C" size_t output_size()
{
    return output.size();
}

extern "C" size_t print_count()
{
    return printEnds.size();
}

extern "C" size_t print_end(size_t index)
{
    return index < printEnds.size() ? printEnds[index] : 0;
}

extern "C" const char* returned_data()
{
    return returned.data();
}

extern "C" size_t returned_size()
{
    return returned.size();
}

extern "C" const char* failure_data()
{
    return failure.data();
}

extern "C" size_t failure_size()
{
    return failure.size();
}
