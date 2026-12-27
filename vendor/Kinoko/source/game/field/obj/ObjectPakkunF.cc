#include "ObjectPakkunF.hh"

#include "game/kart/KartObjectManager.hh"
#include "game/system/RaceConfig.hh"

#include <egg/math/Math.hh>

namespace Kinoko::Field {

/// @addr{0x807743A4}
ObjectPakkunF::ObjectPakkunF(const System::MapdataGeoObj &params)
    : ObjectCollidable(params), m_attackFrames(0), m_currAttackFrame(0),
      m_waitDuration(static_cast<s16>(m_mapObj->setting(0))) {}

/// @addr{0x807754FC}
ObjectPakkunF::~ObjectPakkunF() = default;

/// @addr{0x807743E4}
void ObjectPakkunF::init() {
    m_state = State::Wait;
    m_waitFrames = m_waitDuration;
    const auto &player = System::RaceConfig::Instance()->raceScenario().players[0];
    m_race = player.type == System::RaceConfig::Player::Type::Local;
    m_attackYaw = 0.0f;
    m_currAttackFrame = 0;
    m_animationFrame = 0;

    calcTransform();
}

/// @addr{0x80774754}
void ObjectPakkunF::calc() {
    ++m_animationFrame;
    switch (m_state) {
    case State::Wait:
        calcWait();
        break;
    case State::Attack:
        calcAttack();
        break;
    default:
        break;
    }

    calcCollisionTransform();
}

/// @addr{0x80775464}
void ObjectPakkunF::loadAnims() {
    if (m_resFile) {
        if (const void *clip = m_resFile->findAnmChr("attack")) {
            const auto length = Abstract::g3d::ResAnmChr(clip).frameCount();
            if (length > 0) {
                m_attackLength = length;
            }
        }
    }
}

/// @addr{0x80775108}
void ObjectPakkunF::calcCollisionTransform() {
    constexpr EGG::Vector3f INIT_POS = EGG::Vector3f(0.0f, 620.0f, 70.0f);
    constexpr EGG::Vector3f FINAL_POS = EGG::Vector3f(0.0f, 160.0f, 550.0f);

    if (!m_collision) {
        return;
    }

    EGG::Vector3f posOffset;

    if (m_state == State::Attack) {
        if (m_currAttackFrame <= 10) {
            posOffset = INIT_POS * scale().x;
        } else if (m_currAttackFrame <= 20) {
            f32 fVar1 = 0.1f * static_cast<f32>(m_currAttackFrame - 10);
            posOffset = FINAL_POS * scale().x * fVar1 + INIT_POS * scale().x * (1.0f - fVar1);
        } else if (m_currAttackFrame <= 30) {
            f32 fVar1 = 0.1f * static_cast<f32>(m_currAttackFrame - 20);
            posOffset = INIT_POS * scale().x * fVar1 + FINAL_POS * scale().x * (1.0f - fVar1);
        } else {
            posOffset = INIT_POS * scale().x;
        }
    } else {
        posOffset = INIT_POS * scale().x;
    }

    EGG::Matrix34f rotMat;
    rotMat.makeR(rot());

    EGG::Matrix34f aim = EGG::Matrix34f::ident;
    aim.setAxisRotation(m_attackYaw, EGG::Vector3f::ey);

    EGG::Matrix34f transformMat;
    transformMat.makeT(pos() + rotMat.multiplyTo(aim).ps_multVector(posOffset));

    m_collision->transform(transformMat, scale());
}

/// @addr{0x80774A00}
void ObjectPakkunF::calcWait() {
    if (m_race) {
        const auto &kart = *Kart::KartObjectManager::Instance()->object(0);
        if ((kart.pos() - pos()).length() >= 2000.0f) {
            return;
        }
        const auto target = kart.pos() + kart.velocity() * 20.0f;
        auto delta = target - pos();
        delta.y = 0.0f;
        delta.normalise2();
        const auto forward = transform().base(2);
        m_attackYaw = EGG::Mathf::abs(EGG::Mathf::atan2(delta.cross(forward).length(),
                delta.dot(forward)));
        if (CheckPointAgainstLineSegment(target, pos(), pos() + forward) > 0.0f) {
            m_attackYaw = -m_attackYaw;
        }
        enterAttack();
    } else if (m_waitFrames > 0 && --m_waitFrames == 0) {
        enterAttack();
    }
}

/// @addr{0x80774A84}
void ObjectPakkunF::calcAttack() {
    ++m_currAttackFrame;

    if (--m_attackFrames == 60) {
        m_animationFrame = 0;
    } else if (m_attackFrames == 0) {
        m_state = State::Wait;
        m_waitFrames = m_waitDuration;
    }
}

/// @addr{0x80774CB0}
void ObjectPakkunF::enterAttack() {
    constexpr s32 LINGERING_FRAMES = 60; ///< Additional frames before switching back to idle state

    m_state = State::Attack;
    m_animationFrame = 0;
    m_currAttackFrame = 0;
    m_attackFrames = m_attackLength + LINGERING_FRAMES;
}

EGG::Matrix34f ObjectPakkunF::drawTransform() const {
    auto mat = editorTransform();
    if (m_state == State::Attack && m_currAttackFrame < 40) {
        const u32 t = m_currAttackFrame;
        const f32 weight = static_cast<f32>(t < 5 ? t : t <= 35 ? 4 : 40 - t) * 0.2f;
        EGG::Matrix34f aim = EGG::Matrix34f::ident;
        aim.setAxisRotation(m_attackYaw * weight, EGG::Vector3f::ey);
        mat = mat.multiplyTo(aim);
    }
    return mat;
}

} // namespace Kinoko::Field
