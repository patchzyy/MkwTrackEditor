#include "KartItem.hh"

#include "game/kart/KartMove.hh"
#include "game/kart/KartScale.hh"
#include "game/kart/KartState.hh"

#include "game/system/RaceManager.hh"

namespace Kinoko::Item {

/// @addr{0x8079754C}
KartItem::KartItem() {
    m_flags.makeAllZero();
}

/// @addr{0x8079951C}
KartItem::~KartItem() = default;

/// @addr{0x807976E0}
void KartItem::init(size_t playerIdx) {
    apply(playerIdx);
}

/// @brief Calculates item activation based on the controller input state
/// @addr{0x80797928}
void KartItem::calc() {
    bool prevButton = m_flags.onBit(eFlags::ItemButtonHold);
    m_flags.resetBit(eFlags::ItemButtonHold, eFlags::ItemButtonActivation);

    const auto &currentInputs = inputs()->currentState();
    if (currentInputs.item()) {
        m_flags.setBit(eFlags::ItemButtonHold).changeBit(!prevButton, eFlags::ItemButtonActivation);
    }

    auto &status = KartObjectProxy::status();
    const auto *raceMgr = System::RaceManager::Instance();
    if (raceMgr->stage() != System::RaceManager::Stage::Race) return;
    calcHazards();
    calcEffect();

    if (m_flags.onBit(eFlags::Lockout)) {
        if (status.offBit(Kart::eStatus::InRespawn, Kart::eStatus::BeforeRespawn, Kart::eStatus::InAction,
                    Kart::eStatus::TriggerRespawn, Kart::eStatus::CannonStart,
                    Kart::eStatus::InCannon, Kart::eStatus::AfterCannon)) {
            m_flags.resetBit(eFlags::Lockout);
        }
    } else {
        if (status.onBit(Kart::eStatus::BeforeRespawn, Kart::eStatus::InRespawn, Kart::eStatus::InAction,
                    Kart::eStatus::TriggerRespawn, Kart::eStatus::CannonStart,
                    Kart::eStatus::InCannon)) {
            m_flags.setBit(eFlags::Lockout);
        } else {
            bool canUse = m_flags.onBit(eFlags::ItemButtonActivation);
            canUse = canUse && status.offBit(Kart::eStatus::InAction, Kart::eStatus::Burnout);
            canUse = canUse && (m_inventory.id() != ItemId::NONE);

            if (canUse) {
                useItem();
            }
        }
    }
}

/// @addr{0x80798848}
void KartItem::clear() {
    for (auto &hazard : m_hazards) {
        if (hazard.orbit >= 0) hazard = {};
    }
    if (status().onBit(Kart::eStatus::InRespawn, Kart::eStatus::TriggerRespawn)) {
        endEffect();
    }
    if (m_inventory.id() != ItemId::NONE) {
        m_inventory.clear();
    }
}

void KartItem::collectBox(int setting) {
    if (m_inventory.id() != ItemId::NONE) return;
    auto &rng = System::RaceManager::Instance()->random();
    ItemId reward;
    switch (setting) {
    case 1: reward = ItemId::BANANA; break;
    case 3: reward = ItemId::TRIPLE_MUSHROOM; break;
    case 4: reward = ItemId::STAR; break;
    case 5: reward = ItemId::TRIPLE_GREEN_SHELL; break;
    case 6: reward = rng.getU32(2) == 0 ? ItemId::BANANA : ItemId::MUSHROOM; break;
    case 7: reward = ItemId::GREEN_SHELL; break;
    case 8: reward = ItemId::BOBOMB; break;
    case 9: reward = ItemId::RED_SHELL; break;
    case 10: reward = ItemId::MEGA_MUSHROOM; break;
    case 11: reward = ItemId::THUNDER_CLOUD; break;
    case 12: reward = rng.getU32(100) < 95 ? ItemId::STAR : ItemId::MUSHROOM; break;
    case 0: case 2: case 13: case 14: case 15: case 16: case 0x255:
        reward = ItemId::MUSHROOM;
        break;
    default: return;
    }
    m_inventory.setItem(reward);
    if (reward == ItemId::THUNDER_CLOUD) activate(reward);
}

void KartItem::activate(ItemId id) {
    m_inventory.clear();
    if (id == ItemId::STAR) {
        m_starFrames = 450;
    } else if (id == ItemId::MEGA_MUSHROOM) {
        if (status().onBit(Kart::eStatus::Shocked)) move()->deactivateShock(true);
        if (!m_megaFrames) move()->kartScale()->startShrink(1);
        m_megaFrames = 450;
    } else {
        m_cloudFrames = 600;
    }
    if (invincible() && status().onBit(Kart::eStatus::Crushed)) {
        status().resetBit(Kart::eStatus::Crushed);
        move()->kartScale()->endCrush();
    }
    boostEffect();
}

void KartItem::endEffect() {
    if (m_megaFrames) move()->kartScale()->endShrink(1);
    m_starFrames = m_megaFrames = m_cloudFrames = 0;
}

void KartItem::calcEffect() {
    if (!activeFrames()) return;
    if (status().onBit(Kart::eStatus::InRespawn, Kart::eStatus::TriggerRespawn)) {
        endEffect();
        return;
    }
    if (m_starFrames) --m_starFrames;
    if (m_megaFrames && --m_megaFrames == 0) move()->kartScale()->endShrink(1);
    if (m_cloudFrames && --m_cloudFrames == 0 && !m_starFrames &&
            status().offBit(Kart::eStatus::CannonStart, Kart::eStatus::InCannon)) {
        if (m_megaFrames) {
            m_megaFrames = 0;
            move()->kartScale()->endShrink(1);
        } else {
            move()->applyShrink(0x264);
        }
    }
    boostEffect();
}

void KartItem::boostEffect() {
    if (!activeFrames() || status().onBit(Kart::eStatus::InAction, Kart::eStatus::InCannon)) return;
    move()->setOffroadInvincibility(2);
    move()->activateBoost(m_starFrames ? Kart::KartBoost::Type::Star :
            Kart::KartBoost::Type::MegaOrCloud, 1);
}

void KartItem::useItem() {
    const auto id = m_inventory.id();
    switch (id) {
    case ItemId::NONE: return;
    case ItemId::MUSHROOM:
    case ItemId::TRIPLE_MUSHROOM:
        useMushroom();
        return;
    case ItemId::STAR:
    case ItemId::MEGA_MUSHROOM:
    case ItemId::THUNDER_CLOUD:
        activate(id);
        return;
    case ItemId::TRIPLE_GREEN_SHELL:
        for (auto &hazard : m_hazards) {
            if (hazard.orbit >= 0) {
                launch(hazard, ItemId::GREEN_SHELL);
                m_inventory.useItem(1);
                return;
            }
        }
        for (int i = 0; i < m_inventory.currentCount(); ++i) {
            auto &hazard = allocateHazard();
            hazard.id = ItemId::GREEN_SHELL;
            hazard.orbit = i;
            hazard.position = pos();
        }
        return;
    default:
        launch(allocateHazard(), id);
        m_inventory.useItem(1);
        return;
    }
}

/// @addr{0x8079864C}
void KartItem::activateMushroom() {
    move()->activateMushroom();
}

/// @addr{0x807A9D3C}
void KartItem::useMushroom() {
    activateMushroom();
    m_inventory.useItem(1);
}

} // namespace Kinoko::Item
