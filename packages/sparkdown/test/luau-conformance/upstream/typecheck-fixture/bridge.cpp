#include "session.h"

#include "Luau/TypeCheckLimits.h"

#include <emscripten/emscripten.h>
#include <unistd.h>

#include <cstdio>
#include <exception>
#include <memory>
#include <new>

#ifndef LUAU_ASSERTENABLED
#error the fixture needs Luau's internal assertions
#endif

namespace
{

using namespace LuauFixture;

std::unique_ptr<Session> session;
std::string response;
char assertionText[4096];
bool catchAssertions = false;
size_t caughtAssertions = 0;

struct AssertionFailure : std::exception
{
    const char* what() const noexcept override
    {
        return assertionText;
    }
};

int onAssertion(const char* expression, const char* file, int line, const char* function)
{
    snprintf(assertionText, sizeof(assertionText), "%s (%s:%d, %s)", expression, file, line, function);
    if (catchAssertions)
    {
        ++caughtAssertions;
        return 0;
    }
    throw AssertionFailure();
}

Request decode(const char* bytes, size_t length)
{
    Request request;
    size_t at = 0;
    while (at < length)
    {
        size_t size = 0;
        while (at < length && bytes[at] != ':')
            size = size * 10 + size_t(bytes[at++] - '0');
        ++at;
        if (at + size > length)
            throw RequestError("truncated request");
        request.emplace_back(bytes + at, size);
        at += size;
    }
    if (request.empty())
        throw RequestError("empty request");
    return request;
}

std::string run(const Request& request)
{
    const std::string& operation = request[0];
    if (operation == "create")
    {
        if (session)
            throw RequestError("the previous session is still open");
        session = std::make_unique<Session>(request.at(1), request.at(2) == "frontendFirst", Request(request.begin() + 3, request.end()));
        return "null";
    }
    if (operation == "dispose")
    {
        session.reset();
        catchAssertions = false;
        caughtAssertions = 0;
        return "null";
    }
    if (operation == "changedFlags")
        return changedFlags();
    if (operation == "catchAssertions")
    {
        catchAssertions = true;
        return "null";
    }
    if (operation == "caughtAssertions")
        return std::to_string(caughtAssertions);
    if (operation == "failAssertion")
    {
        LUAU_ASSERT(!"requested by the test");
        return "null";
    }
    if (!session)
        throw RequestError("no open session");
    return session->run(request);
}

std::string failure(const char* kind, const std::string& message)
{
    return "{\"failure\":" + quote(kind) + ",\"message\":" + quote(message) + "}";
}

} // namespace

extern "C"
{

int __real_munmap(void* address, size_t length);

int __wrap_munmap(void* address, size_t length)
{
    const size_t page = size_t(sysconf(_SC_PAGESIZE));
    return __real_munmap(address, (length + page - 1) & ~(page - 1));
}

EMSCRIPTEN_KEEPALIVE const char* fixture_call(const char* bytes, int length)
{
    Luau::assertHandler() = onAssertion;
    try
    {
        response = "{\"value\":" + run(decode(bytes, size_t(length))) + "}";
    }
    catch (const AssertionFailure& e)
    {
        response = failure("assertion", e.what());
    }
    catch (const RequestError& e)
    {
        response = failure("request", e.what());
    }
    catch (const Luau::TimeLimitError& e)
    {
        response = failure("time-limit", e.what());
    }
    catch (const Luau::InternalCompilerError& e)
    {
        response = failure("internal-error", e.what());
    }
    catch (const std::bad_alloc&)
    {
        response = failure("memory", "out of memory");
    }
    catch (const std::exception& e)
    {
        response = failure("exception", e.what());
    }
    return response.c_str();
}

EMSCRIPTEN_KEEPALIVE const char* fixture_assertion()
{
    return assertionText;
}
}
