#include "ObjectPoihana.hh"

#include "game/field/CollisionDirector.hh"

#include "game/kart/KartCollide.hh"
#include "game/kart/KartMove.hh"
#include "game/kart/KartObjectManager.hh"

#include "game/system/RaceConfig.hh"
#include "game/system/RaceManager.hh"

namespace Kinoko::Field {

/// @addr{0x80747198}
ObjectPoihanaBase::ObjectPoihanaBase(const System::MapdataGeoObj &params)
    : StateManager(this, {}), ObjectCollidable(params), m_walkState(WalkState::NeedTarget),
      m_heightOffset(0.0f), m_radius(150.0f), m_targetPos(EGG::Vector3f::zero) {}

/// @addr{0x80747208}
ObjectPoihanaBase::~ObjectPoihanaBase() = default;

/// @addr{0x80747248}
void ObjectPoihanaBase::init() {
    m_workMat = EGG::Matrix34f::ident;
    m_accel.setZero();
    m_extVel.setZero();
    m_vel.setZero();
    m_curRot = EGG::Vector3f::ey;
    m_up = EGG::Vector3f::ez;
    m_floorNrm = EGG::Vector3f::ey;
    m_walkState = WalkState::NeedTarget;
    m_workMat.setBase(3, pos());
}

/// @addr{0x8074816C}
ObjectPoihana::ObjectPoihana(const System::MapdataGeoObj &params)
    : StateManager(this, STATE_ENTRIES), ObjectPoihanaBase(params) {}

/// @addr{0x807488BC}
ObjectPoihana::~ObjectPoihana() = default;

/// @addr{0x80748958}
void ObjectPoihana::init() {
    ObjectPoihanaBase::init();

    m_initPos = curPos();
    m_dir = EGG::Vector3f::ez;
    m_targetVel.setZero();
    m_accel = EGG::Vector3f(0.0f, -1.2f, 0.0f);
    m_radius = 100.0f;
    m_heightOffset = -160.0f;
    s16 range = static_cast<s16>(m_mapObj->setting(1));
    m_range = range > 0 ? static_cast<f32>(range) : 4000.0f;
    const auto &player = System::RaceConfig::Instance()->raceScenario().players[0];
    m_race = player.type == System::RaceConfig::Player::Type::Local;
    m_animationFrame = 0.0f;
    m_hit = false;
    m_chased = false;
    m_nextStateId = Walk;
}

/// @addr{0x80749378}
Kart::Reaction ObjectPoihana::onCollision(Kart::KartObject *kartObj, Kart::Reaction reactionOnKart,
        Kart::Reaction reactionOnObj, EGG::Vector3f & /*hitDepth*/) {
    constexpr auto THROW = static_cast<Kart::Reaction>(6);
    if (!m_hit && !isThrowing() &&
            (reactionOnObj == Kart::Reaction::UNK_4 || reactionOnObj == THROW)) {
        m_hit = true;
        m_hitPos = kartObj->pos();
    }

    return reactionOnKart;
}

/// @addr{0x80747F60}
bool ObjectPoihana::canChase(const Kart::KartObject &kart) const {
    EGG::Vector3f delta = curPos() - kart.pos();
    if (EGG::Mathf::abs(delta.x) > 7000.0f || EGG::Mathf::abs(delta.z) > 7000.0f) {
        return false;
    }

    if (EGG::Mathf::abs(kart.speed()) <= 30.0f) {
        return true;
    }

    EGG::Vector3f travel = kart.move()->vel1Dir() * (kart.speed() > 0.0f ? 1.0f : -1.0f);
    travel.normalise2();
    delta.normalise2();
    return delta.dot(travel) >= -0.3f;
}

bool ObjectPoihana::inRange() const {
    EGG::Vector3f delta = curPos() - m_initPos;
    delta.y = 0.0f;
    return delta.length() <= m_range;
}

/// @addr{0x80749924}
void ObjectPoihana::calcWalk() {
    bool nearby = m_race && canChase(*Kart::KartObjectManager::Instance()->object(0));
    calcStep();
    calcMovement();
    m_animationFrame += 1.0f;

    if (m_hit) {
        m_nextStateId = m_race ? Throw : MovingThrow;
    } else if (nearby && m_currentFrame + 1 >= (m_chased ? 240u : 30u) && inRange()) {
        m_nextStateId = Chase;
    }
}

/// @addr{0x80747CFC, 0x80749B00}
void ObjectPoihana::calcChase() {
    const auto &kart = *Kart::KartObjectManager::Instance()->object(0);
    bool nearby = canChase(kart);
    EGG::Vector3f front = kart.bodyFront() * (kart.speed() > 0.0f ? 1.0f : -1.0f);
    front.y = 0.0f;
    EGG::Vector3f delta = curPos() - kart.pos();
    m_targetPos = kart.pos();
    if (delta.dot(front) > 0.0f && front.squaredLength() > std::numeric_limits<f32>::epsilon()) {
        m_targetPos += Project(delta, front) * 0.7f;
    }

    m_targetVel = calcDir() * (m_currentFrame >= 19 ? 18.9f : 0.0f);
    if (m_currentFrame >= 18) {
        m_animationFrame += 2.7f;
    }

    calcCurRot(0.1f);
    calcUp(0.4f);
    m_vel = Interpolate(1.0f, m_vel, m_targetVel);
    calcMovement();
    if (m_hit) {
        m_nextStateId = Throw;
    } else if (!nearby || !inRange()) {
        m_nextStateId = Walk;
    }
}

/// @addr{0x80749F70, 0x8074A18C}
void ObjectPoihana::enterThrow() {
    m_hit = false;
    m_animationFrame = 0.0f;
    if (m_currentStateId == Throw) {
        m_vel.setZero();
        m_targetVel.setZero();
        m_targetPos = m_hitPos;
        calcDir();
        calcUp(1.0f);
    }
}

/// @addr{0x8074A104, 0x8074A1DC}
void ObjectPoihana::calcThrow() {
    if (m_currentStateId == MovingThrow) {
        calcStep();
        if (m_currentFrame >= 50) {
            m_nextStateId = ResumeWalk;
        }
    } else if (m_currentFrame >= 80) {
        m_nextStateId = Walk;
    }
    calcMovement();
    m_animationFrame = static_cast<f32>(m_currentFrame);
}

/// @addr{0x80747530}
void ObjectPoihana::calcCurRot(f32 t) {
    m_curRot = Interpolate(t, m_curRot, m_floorNrm);
    if (m_curRot.squaredLength() > std::numeric_limits<f32>::epsilon()) {
        m_curRot.normalise2();
    } else {
        m_curRot = EGG::Vector3f::ey;
    }
}

/// @addr{0x807475DC}
void ObjectPoihana::calcOrthonormalBasis() {
    EGG::Vector3f side = m_curRot.cross(m_up);
    side.normalise2();

    if (side.squaredLength() <= std::numeric_limits<f32>::epsilon()) {
        side = EGG::Vector3f::ex;
    }

    EGG::Vector3f up = side.cross(m_curRot);
    up.normalise2();

    m_workMat.setBase(0, side);
    m_workMat.setBase(1, m_curRot);
    m_workMat.setBase(2, up);
}

/// @addr{0x80747788}
void ObjectPoihana::calcCollision() {
    CollisionInfo info;
    EGG::Vector3f pos = collisionPos();

    bool hasCol = CollisionDirector::Instance()->checkSphereFull(m_radius, pos, EGG::Vector3f::inf,
            KCL_TYPE_64EBDFFF, &info, nullptr, 0);

    if (!hasCol) {
        return;
    }

    m_workMat.setBase(3, m_workMat.base(3) + info.tangentOff);

    if (info.wallDist > -std::numeric_limits<f32>::min()) {
        m_extVel += Project(m_extVel, info.wallNrm) * -2.0f;
    }

    if (info.floorDist > -std::numeric_limits<f32>::min()) {
        m_floorNrm = info.floorNrm;
        m_extVel.setZero();
    }
}

/// @addr{0x80748D98}
void ObjectPoihana::calcStep() {
    constexpr f32 COARSE_SCALAR = 0.1f;
    constexpr f32 FINE_SCALAR = 100.0f;
    constexpr f32 CLAMP = 0.5f;
    constexpr s32 MOD = 100;
    constexpr f32 INV_MOD = 1.0f / static_cast<f32>(MOD);
    constexpr f32 SPEED = 7.0f;
    constexpr f32 RAND_POS_MAX = 2000.0f;
    constexpr f32 RAND_POS_MIN = 1000.0f;
    constexpr f32 RAND_POS_RANGE = RAND_POS_MAX - RAND_POS_MIN;
    constexpr f32 TARGET_DIST_THRESHOLD = 200.0f;

    if (m_walkState == WalkState::NeedTarget) {
        f32 x, z, distance;
        if (m_race) {
            auto &random = System::RaceManager::Instance()->random();
            x = random.getF32();
            z = random.getF32();
            distance = random.getF32();
        } else {
            // Time trials derive the target from the current position.
            EGG::Vector3f pos = curPos();
            f32 sum = EGG::Mathf::abs(pos.x + pos.z);
            s32 tmp1 = static_cast<s32>(COARSE_SCALAR * sum);
            s32 tmp2 = static_cast<s32>(FINE_SCALAR * sum);
            s32 remSum = (tmp1 % MOD) + (tmp2 % MOD);
            x = INV_MOD * static_cast<f32>(remSum % MOD);
            z = INV_MOD * static_cast<f32>(remSum * 7 % MOD);
            distance = INV_MOD * static_cast<f32>(remSum * 3 % MOD);
        }

        EGG::Vector3f dir = EGG::Vector3f(x - CLAMP, 0.0f, z - CLAMP);
        dir.normalise2();

        f32 scalar = RAND_POS_RANGE * distance + RAND_POS_MIN;
        m_targetPos = m_initPos + dir * scalar;

        calcDir();

        m_walkState = WalkState::HasTarget;
    }

    if (m_walkState == WalkState::HasTarget) {
        EGG::Vector3f delta = m_targetPos - curPos();
        delta.y = 0.0f;

        f32 len = 0.0f;
        if (delta.squaredLength() > std::numeric_limits<f32>::epsilon()) {
            len = delta.normalise();
        }

        m_targetVel = delta * SPEED;

        if (len < TARGET_DIST_THRESHOLD) {
            m_walkState = WalkState::NeedTarget;
        }
    }

    calcCurRot(0.1f);
    calcUp(0.1f);

    m_vel = Interpolate(0.05f, m_vel, m_targetVel);
}

/// @addr{0x80749610}
EGG::Vector3f ObjectPoihana::calcDir() {
    EGG::Vector3f delta = m_targetPos - curPos();
    delta.y = 0.0f;
    if (delta.squaredLength() > std::numeric_limits<f32>::epsilon()) {
        delta.normalise2();
        m_dir = delta;
    }
    return delta;
}

/// @addr{0x807496C4}
void ObjectPoihana::calcUp(f32 t) {
    EGG::Vector3f up = Interpolate(t, m_workMat.base(2), m_dir);
    if (up.squaredLength() > std::numeric_limits<f32>::epsilon()) {
        up.normalise2();
    } else {
        up = EGG::Vector3f::ez;
    }

    m_up = up;
}

} // namespace Kinoko::Field
