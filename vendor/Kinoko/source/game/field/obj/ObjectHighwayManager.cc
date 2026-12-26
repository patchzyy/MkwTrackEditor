#include "ObjectHighwayManager.hh"

#include "game/field/obj/ObjectCarTGE.hh"

namespace Kinoko::Field {

/// @addr{0x806D2908}
ObjectHighwayManager::ObjectHighwayManager(std::span<ObjectCarTGE *const> cars)
    : ObjectCollidable("HighwayManager", EGG::Vector3f::zero, EGG::Vector3f::ez,
              EGG::Vector3f::unit), m_cars(cars) {
    for (auto *car : m_cars) {
        car->setHighwayManager(this);
    }
}

/// @addr{0x806D2FE8}
ObjectHighwayManager::~ObjectHighwayManager() = default;

/// @addr{0x806D332C}
void ObjectHighwayManager::init() {
    m_squashTimer = SQUASH_MAX;
}

/// @addr{0x806D345C}
void ObjectHighwayManager::calc() {
    calcSquash();
    for (auto *bomb : m_cars) {
        if (bomb->conditionActive() && bomb->blasting()) {
            for (auto *target : m_cars) {
                if (target->conditionActive()) {
                    target->hitByBlast(*bomb);
                }
            }
        }
    }
}

/// @addr{0x806D50AC}
void ObjectHighwayManager::calcSquash() {
    constexpr u32 SQUASH_INVULNERABILITY = 200;

    bool vulnerable = m_squashTimer >= SQUASH_INVULNERABILITY;

    for (auto *&obj : m_cars) {
        if (obj->conditionActive() && obj->squashed() && vulnerable) {
            m_squashTimer = 0;
        }

        obj->reset();
    }

    m_squashTimer = std::min<u32>(m_squashTimer + 1, SQUASH_MAX);
}

} // namespace Kinoko::Field
