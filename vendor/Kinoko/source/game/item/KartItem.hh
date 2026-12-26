#pragma once

#include "game/item/ItemInventory.hh"

#include "game/kart/KartObjectProxy.hh"

#include <egg/core/BitFlag.hh>

namespace Kinoko::Item {

struct Hazard {
    ItemId id = ItemId::NONE;
    EGG::Vector3f position = EGG::Vector3f::zero;
    EGG::Vector3f velocity = EGG::Vector3f::zero;
    int life = 0;
    bool exploding = false;
    int age = 0;
    int bounces = 0;
    int orbit = -1;
    int target = -1;
    bool backward = false;
    bool hitKart = false;
};

/// @brief State management for item usage
/// @nosubgrouping
class KartItem : Kart::KartObjectProxy {
public:
    KartItem();
    ~KartItem();

    void init(size_t playerIdx);
    void calc();
    void clear();
    void collectBox(int setting);
    void dropMushroom(const EGG::Vector3f &position);

    [[nodiscard]] ItemId activeItem() const {
        if (m_cloudFrames) return ItemId::THUNDER_CLOUD;
        if (m_starFrames) return ItemId::STAR;
        if (m_megaFrames) return ItemId::MEGA_MUSHROOM;
        return ItemId::NONE;
    }

    [[nodiscard]] int activeFrames() const {
        return m_cloudFrames ? m_cloudFrames : m_starFrames ? m_starFrames : m_megaFrames;
    }

    [[nodiscard]] bool invincible() const {
        return m_starFrames || m_megaFrames;
    }

    [[nodiscard]] const std::array<Hazard, 16> &hazards() const {
        return m_hazards;
    }

    void activateMushroom();
    void useMushroom();

    /// @beginGetters
    [[nodiscard]] ItemInventory &inventory() {
        return m_inventory;
    }

    [[nodiscard]] const ItemInventory &inventory() const {
        return m_inventory;
    }
    /// @endGetters

private:
    enum class eFlags {
        Lockout = 10,
        ItemButtonHold = 12,
        ItemButtonActivation = 14,
    };
    typedef EGG::TBitFlag<u16, eFlags> Flags;

    Flags m_flags;
    ItemInventory m_inventory;
    int m_starFrames = 0;
    int m_megaFrames = 0;
    int m_cloudFrames = 0;
    std::array<Hazard, 16> m_hazards{};

    void useItem();
    void activate(ItemId id);
    void endEffect();
    void calcEffect();
    void boostEffect();
    void calcHazards();
    Hazard &allocateHazard();
    void launch(Hazard &hazard, ItemId id);
    void removeHazard(Hazard &hazard);
    void explode(Hazard &hazard);
    void impact(Hazard &hazard);
};

} // namespace Kinoko::Item
