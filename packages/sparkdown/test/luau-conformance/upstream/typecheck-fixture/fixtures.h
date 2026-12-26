// This file is part of the Luau programming language and is licensed under MIT License; see LICENSE.txt for details
#pragma once

#include "ClassFixture.h"
#include "Fixture.h"

#include <memory>
#include <string>

namespace LuauFixture
{

struct NonStrictTypeCheckerFixture : Luau::Fixture
{
    Luau::Frontend& getFrontend() override;

    static const std::string definitions;
};

struct ClassesFixture : Luau::Fixture
{
    ClassesFixture();
    Luau::Frontend& getFrontend() override;

    ScopedFastFlag sff_DebugLuauUserDefinedClasses;
    ScopedFastFlag sff_LuauAllowGlobalDeclarationToBeCalledClass;
};

struct NegationFixture : Luau::Fixture
{
    NegationFixture();
};

struct RefinementExternTypeFixture : Luau::BuiltinsFixture
{
    Luau::Frontend& getFrontend() override;
};

struct TypeStateFixture : Luau::BuiltinsFixture
{
    TypeStateFixture();

    ScopedFastFlag dcr;
};

struct Holder
{
    virtual ~Holder() = default;
    virtual Luau::Fixture& fixture() = 0;
    virtual Luau::Frontend* frontend() = 0;
};

std::unique_ptr<Holder> makeFixture(const std::string& name);

bool runSetup(Luau::Fixture& fixture, const std::string& name);

} // namespace LuauFixture
