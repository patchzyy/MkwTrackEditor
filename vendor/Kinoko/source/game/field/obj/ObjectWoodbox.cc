#include "ObjectWoodbox.hh"

#include "game/kart/KartCollide.hh"
#include "game/system/RaceConfig.hh"

namespace Kinoko::Field {

/// @addr{0x8077E5E4}
ObjectWoodbox::ObjectWoodbox(const System::MapdataGeoObj &params) : ObjectBreakable(params) {}

/// @addr{0x8077E620}
ObjectWoodbox::~ObjectWoodbox() = default;

const char *ObjectWoodbox::getKclName() const {
    const auto &player = System::RaceConfig::Instance()->raceScenario().players[0];
    return player.type == System::RaceConfig::Player::Type::Local ? "woodbox" : "ironbox";
}

void ObjectWoodbox::init() {
    ObjectBreakable::init();
    enableCollision();
    m_respawn = 0;
}

void ObjectWoodbox::calc() {
    if (m_respawn && --m_respawn == 0) {
        enableCollision();
    }
}

Kart::Reaction ObjectWoodbox::onCollision(Kart::KartObject *, Kart::Reaction reactionOnKart,
        Kart::Reaction, EGG::Vector3f &depth) {
    const auto &player = System::RaceConfig::Instance()->raceScenario().players[0];
    if (player.type != System::RaceConfig::Player::Type::Local) {
        return reactionOnKart;
    }
    onItemHit(depth, false);
    return Kart::Reaction::None;
}

void ObjectWoodbox::onItemHit(EGG::Vector3f &, bool) {
    if (m_state) {
        m_broken = true;
        m_state = 0;
        disableCollision();
        m_respawn = m_mapObj->setting(3) ? 0 : 300;
    }
}

/// @addr{0x8077EBB8}
void ObjectWoodbox::calcCollisionTransform() {
    constexpr f32 HALF_SIZE = 100.0f;
    constexpr EGG::Vector3f POS_OFFSET = EGG::Vector3f(0.0f, HALF_SIZE, 0.0f);

    if (!m_collision) {
        return;
    }

    calcTransform();
    EGG::Matrix34f mat = transform();
    mat.setBase(3, pos() + POS_OFFSET);
    m_collision->transform(mat, scale(), getCollisionTranslation());
}

} // namespace Kinoko::Field
