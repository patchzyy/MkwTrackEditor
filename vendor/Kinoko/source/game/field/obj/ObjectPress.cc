#include "ObjectPress.hh"

#include "game/field/CollisionDirector.hh"
#include "game/field/ObjectDirector.hh"

#include "game/kart/KartObject.hh"

#include <algorithm>

namespace Kinoko::Field {

/// @addr{0x80777564}
ObjectPress::ObjectPress(const System::MapdataGeoObj &params)
    : ObjectCollidable(params), m_loweringVelocity(0.0f) {}

/// @addr{0x807775FC}
ObjectPress::~ObjectPress() = default;

/// @addr{0x8077763C}
void ObjectPress::init() {
    constexpr f32 FLOOR_CHECK_SPEED = 100.0f;
    constexpr f32 HEIGHT = 20.0f;
    constexpr EGG::Vector3f HITBOX_OFFSET = EGG::Vector3f(0.0f, HEIGHT, 0.0f);

    m_state = State::Raised;
    m_startingRise = false;
    m_anmDuration = 0;
    ASSERT(m_mapObj);
    m_raisedTimer = static_cast<u32>(m_mapObj->setting(1));
    m_windUpTimer = 0;
    m_raisedHeight = pos().y;

    bool hasCol = false;
    CollisionInfo info;
    auto *colDir = CollisionDirector::Instance();

    // keep the game's slope correction but stop on gaps in unfinished courses
    constexpr u32 MAX_PROBES = 2048;
    const auto origin = pos();
    for (u32 probe = 0; probe < MAX_PROBES && !hasCol; ++probe) {
        subPos(EGG::Vector3f(0.0f, FLOOR_CHECK_SPEED, 0.0f));

        hasCol = colDir->checkSphereFull(HEIGHT, pos() + HITBOX_OFFSET, EGG::Vector3f::inf,
                KCL_TYPE_FLOOR, &info, nullptr, 0);
    }

    m_hasFloor = hasCol;
    if (!hasCol) {
        setPos(origin);
        if (getUnit()) {
            disableCollision();
        }
        return;
    }

    EGG::Vector3f loweredPos = pos() + info.tangentOff;
    setPos(EGG::Vector3f(loweredPos.x, m_raisedHeight, loweredPos.z));
    m_loweredHeight = loweredPos.y;
    m_startedLowered = false;
}

/// @addr{0x8077788C}
void ObjectPress::calc() {
    if (!m_hasFloor) {
        return;
    }
    m_startedLowered = false;

    switch (m_state) {
    case State::Raised:
        calcRaised();
        break;
    case State::WindUp:
        calcWindUp();
        break;
    case State::Lowering:
        calcLowering();
        break;
    case State::Lowered:
        calcLowered();
        break;
    case State::Raising:
        calcRaising();
        break;
    }
}

/// @addr{0x807786E4}
void ObjectPress::loadAnims() {
    std::array<const char *, 1> names = {{
            "Press",
    }};

    std::array<Render::AnmType, 1> types = {{
            Render::AnmType::Chr,
    }};

    linkAnims(names, types);
}

/// @addr{0x8077840C}
void ObjectPress::createCollision() {
    constexpr f32 POINT_SCALE = 10.0f;
    constexpr std::array<EGG::Vector3f, 16> POINTS = {{
            EGG::Vector3f(37.5f, 0.0f, 43.5f) * POINT_SCALE,
            EGG::Vector3f(43.0f, 0.0f, 38.0f) * POINT_SCALE,
            EGG::Vector3f(37.5f, 0.0f, -43.5f) * POINT_SCALE,
            EGG::Vector3f(43.0f, 0.0f, 38.0f) * POINT_SCALE,
            EGG::Vector3f(-37.5f, 0.0f, -43.5f) * POINT_SCALE,
            EGG::Vector3f(-43.0f, 0.0f, -38.0f) * POINT_SCALE,
            EGG::Vector3f(-37.5f, 0.0f, 43.5f) * POINT_SCALE,
            EGG::Vector3f(-43.0f, 0.0f, 38.0f) * POINT_SCALE,
            EGG::Vector3f(40.0f, 143.8f, 46.0f) * POINT_SCALE,
            EGG::Vector3f(45.5f, 143.8f, 40.5f) * POINT_SCALE,
            EGG::Vector3f(40.0f, 143.8f, -46.0f) * POINT_SCALE,
            EGG::Vector3f(45.5f, 143.8f, -40.5f) * POINT_SCALE,
            EGG::Vector3f(-40.0f, 143.8f, -46.0f) * POINT_SCALE,
            EGG::Vector3f(-45.5f, 143.8f, -40.5f) * POINT_SCALE,
            EGG::Vector3f(-40.0f, 143.8f, 46.0f) * POINT_SCALE,
            EGG::Vector3f(-45.5f, 143.8f, 40.5f) * POINT_SCALE,
    }};

    m_collision = EGG::egg_new<ObjectCollisionConvexHull>(POINTS);
}

/// @addr{0x807782D4}
Kart::Reaction ObjectPress::onCollision(Kart::KartObject *kartObj, Kart::Reaction reactionOnKart,
        Kart::Reaction /*reactionOnObj*/, EGG::Vector3f & /*hitDepth*/) {
    constexpr f32 CRUSH_THRESHOLD = 430.0f;

    EGG::Vector3f diff = kartObj->pos() - pos();
    bool close =
            EGG::Mathf::abs(diff.x) < CRUSH_THRESHOLD && EGG::Mathf::abs(diff.z) < CRUSH_THRESHOLD;

    // ObjectId::Press corresponds to a WallAllSpeed reaction, so when the stomper is coming down,
    // the base game instead uses ObjectId::PressSoko to induce LongCrushLoseItem.
    if (close && (m_state == State::Lowering || m_startedLowered)) {
        const auto &hitTable = ObjectDirector::Instance()->hitTableKart();
        return hitTable.reaction(hitTable.slot(ObjectId::PressSoko));
    }

    return reactionOnKart;
}

/// @addr{0x80777A90}
void ObjectPress::calcRaised() {
    constexpr u32 WINDUP_FRAMES = 10;

    if (--m_raisedTimer == 0) {
        m_state = State::WindUp;
        m_windUpTimer = WINDUP_FRAMES;
    }
}

void ObjectPress::calcWindUp() {
    constexpr f32 SPEED = 10.0f;

    addPos(EGG::Vector3f(0.0f, SPEED, 0.0f));

    if (--m_windUpTimer == 0) {
        m_state = State::Lowering;
    }
}

/// @addr{0x80777B90}
void ObjectPress::calcLowering() {
    constexpr f32 ACCEL = 3.0f;

    m_loweringVelocity -= ACCEL;
    addPos(EGG::Vector3f(0.0f, m_loweringVelocity, 0.0f));
    checkCollisionLowering();
}

void ObjectPress::calcLowered() {
    if (--m_anmDuration > 0) {
        return;
    }

    if (m_startingRise) {
        m_state = State::Raising;
    } else {
        if (m_drawMdl) {
            m_drawMdl->anmMgr()->playAnim(m_animationLength, -ANM_RATE, 0);
        }
        m_startingRise = true;
        m_anmDuration = std::max<u32>(1, static_cast<u32>(m_animationLength / ANM_RATE));
    }
}

void ObjectPress::calcRaising() {
    constexpr f32 SPEED = 10.0f;

    f32 height = pos().y + SPEED;

    if (height < m_raisedHeight) {
        setPos(EGG::Vector3f(pos().x, height, pos().z));
    } else {
        setPos(EGG::Vector3f(pos().x, m_raisedHeight, pos().z));
        m_state = State::Raised;
        ASSERT(m_mapObj);
        m_raisedTimer = static_cast<u32>(m_mapObj->setting(2));
    }
}

/// @addr{0x80777D10}
void ObjectPress::checkCollisionLowering() {
    constexpr f32 RADIUS = 10.0f;
    constexpr EGG::Vector3f HITBOX_OFFSET = EGG::Vector3f(0.0f, RADIUS, 0.0f);

    CollisionInfo info;

    if (!CollisionDirector::Instance()->checkSphereFull(RADIUS, pos() + HITBOX_OFFSET,
                EGG::Vector3f::inf, KCL_TYPE_FLOOR, &info, nullptr, 0)) {
        if (pos().y > m_loweredHeight) {
            return;
        }
        setPos(EGG::Vector3f(pos().x, m_loweredHeight, pos().z));
    } else {
        addPos(info.tangentOff);
    }

    m_loweringVelocity = 0.0f;
    if (m_drawMdl) {
        auto *anmMgr = m_drawMdl->anmMgr();
        anmMgr->playAnim(0.0f, ANM_RATE, 0);
        m_animationLength = anmMgr->activeAnim(Render::AnmType::Chr)->frameCount();
    }

    m_state = State::Lowered;
    m_startingRise = false;
    m_anmDuration = std::max<u32>(1, static_cast<u32>(m_animationLength / ANM_RATE));
    m_startedLowered = true;
}

f32 ObjectPress::editorFrame() const {
    if (m_state != State::Lowered) {
        return 0.0f;
    }
    const u32 duration = std::max<u32>(1, static_cast<u32>(m_animationLength / ANM_RATE));
    const f32 elapsed = (duration - m_anmDuration) * ANM_RATE;
    return m_startingRise ? m_animationLength - elapsed : elapsed;
}

/// @addr{0x8076E7AC}
ObjectPressSenko::ObjectPressSenko(const System::MapdataGeoObj &params)
    : ObjectPress(params), m_startingWindup(false) {}

/// @addr{0x8076E818}
ObjectPressSenko::~ObjectPressSenko() = default;

/// @addr{0x8076E870}
void ObjectPressSenko::calcRaised() {
    if (m_startingWindup) {
        startWindup();
        m_startingWindup = false;
    }
}

/// @addr{0x8077808C}
void ObjectPressSenko::startWindup() {
    constexpr u32 WINDUP_DURATION = 10;

    m_state = State::WindUp;
    m_windUpTimer = WINDUP_DURATION;
}

} // namespace Kinoko::Field
