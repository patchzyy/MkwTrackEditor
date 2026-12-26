#pragma once

#include <egg/math/Vector.hh>
#include <span>

namespace Kinoko::Item {

void InitItemRoutes(std::span<const u8> itpt, std::span<const u8> itph);
void SteerShell(int &target, const EGG::Vector3f &position, const EGG::Vector3f &up,
        EGG::Vector3f &forward);

}
