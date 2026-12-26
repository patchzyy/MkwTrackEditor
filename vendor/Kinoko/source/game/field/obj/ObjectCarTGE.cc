#include "ObjectCarTGE.hh"

#include "game/field/ObjectCollisionCylinder.hh"
#include "game/field/ObjectDirector.hh"
#include "game/field/RailManager.hh"
#include "game/field/obj/ObjectHighwayManager.hh"

#include "game/kart/KartObject.hh"

#include <cmath>

namespace Kinoko::Field {

/// @addr{0x806D5EE4}
ObjectCarTGE::ObjectCarTGE(const System::MapdataGeoObj &params)
    : ObjectCollidable(params), StateManager(this, STATE_ENTRIES), m_auxCollision(nullptr),
      m_carName{}, m_mdlName{}, m_carType(CarType::Normal), m_dummyId(ObjectId::None),
      m_scaledTangentDir(EGG::Vector3f::zero), m_currSpeed(0.0f), m_up(EGG::Vector3f::zero),
      m_tangent(EGG::Vector3f::zero) {
    u32 carVariant = static_cast<u32>(params.setting(3));
    m_highwayVel = static_cast<f32>(params.setting(2));
    m_localVel = static_cast<f32>(params.setting(1));

    s16 pathId = params.pathId();

    // The base game returns before the StateManager sets its state entries.
    // Since we handle this in the template specialization's constructor in Kinoko,
    // we need to reset the StateManager parameters back to their default values before returning.
    if (pathId == -1) {
        m_nextStateId = -1;
        m_currentStateId = 0;
        m_currentFrame = 0;

        return;
    }

    // The base game preemptively calculates collision for all points along the rail.
    RailManager::Instance()->rail(pathId)->checkSphereFull();

    const auto *name = getName();

    if (strcmp(name, "car_body") == 0) {
        snprintf(m_carName, sizeof(m_carName), "%s", "K_car_body");
        m_carType = CarType::Normal;
    } else if (strcmp(name, "kart_truck") == 0) {
        snprintf(m_carName, sizeof(m_carName), "%s", "K_truck");
        m_carType = CarType::Truck;
    } else if (strcmp(name, "K_bomb_car") == 0 || strcmp(name, "K_bomb_car1") == 0) {
        snprintf(m_carName, sizeof(m_carName), "%s", name);
        snprintf(m_mdlName, sizeof(m_mdlName), "%s", name);
        m_carType = CarType::BombCar;
        m_dummyId = ObjectDirector::Instance()->flowTable().getIdFromName("K_bomb_car_dummy");
        return;
    }

    const auto *resourceName = getResources();

    switch (carVariant) {
    case 0: {
        if (strcmp(resourceName, "K_truck") == 0) {
            snprintf(m_mdlName, sizeof(m_mdlName), "%s_b", "K_truck");
        } else if (strcmp(resourceName, "K_car_body") == 0) {
            snprintf(m_mdlName, sizeof(m_mdlName), "%s_b", "K_car");
        }
    } break;
    case 1: {
        if (strcmp(resourceName, "K_truck") == 0) {
            snprintf(m_mdlName, sizeof(m_mdlName), "%s_o", "K_truck");
        } else if (strcmp(resourceName, "K_car_body") == 0) {
            snprintf(m_mdlName, sizeof(m_mdlName), "%s_r", "K_car");
        }
    } break;
    case 2: {
        if (strcmp(resourceName, "K_truck") == 0) {
            snprintf(m_mdlName, sizeof(m_mdlName), "%s_g", "K_truck");
        } else if (strcmp(resourceName, "K_car_body") == 0) {
            snprintf(m_mdlName, sizeof(m_mdlName), "%s_y", "K_car");
        }
    } break;
    default: {
        break;
    }
    }

    const char *dummy = m_carType == CarType::Truck ? "kart_truck_dummy" : "car_body_dummy";
    m_dummyId = ObjectDirector::Instance()->flowTable().getIdFromName(dummy);
}

/// @addr{0x806D691C}
ObjectCarTGE::~ObjectCarTGE() {
    EGG::egg_delete(m_auxCollision);
}

/// @addr{0x806D6B14}
void ObjectCarTGE::init() {
    constexpr f32 HIT_ANGLE_TRUCK = 20.0f;
    constexpr f32 HIT_ANGLE_NORMAL = 40.0f;

    ASSERT(m_mapObj);
    if (m_mapObj->pathId() == -1) {
        return;
    }

    auto *rail = RailManager::Instance()->rail(m_mapObj->pathId());

    // KINOKO-PATCH(mkw-track-editor): custom tracks set a start point past the end of the route.
    // Retail reads whatever follows the point array; wrap it onto the route instead of asserting.
    u16 idx = m_mapObj->setting(0);
    if (idx >= rail->pointCount() && rail->pointCount() > 0) {
        idx %= rail->pointCount();
    }
    m_railInterpolator->init(0.0f, idx);

    u16 speedSetting = rail->points()[idx].setting[1];
    if (speedSetting == 1) {
        m_railInterpolator->setCurrVel(m_highwayVel);
    } else if (speedSetting == 0) {
        m_railInterpolator->setCurrVel(m_localVel);
    }

    u16 curPointSpeedSetting = m_railInterpolator->curPoint().setting[1];
    u16 nextPointSpeedSetting = m_railInterpolator->nextPoint().setting[1];

    if (curPointSpeedSetting == 0 && nextPointSpeedSetting == 1) {
        m_nextStateId = 1;
    } else if (curPointSpeedSetting == 1 && nextPointSpeedSetting == 0) {
        m_nextStateId = 2;
    }

    m_squashed = false;
    setPos(m_railInterpolator->curPos());
    m_currSpeed = m_railInterpolator->speed();
    m_scaledTangentDir = m_railInterpolator->curTangentDir() * m_currSpeed;
    m_hitAngle = (m_carType == CarType::Truck) ? HIT_ANGLE_TRUCK : HIT_ANGLE_NORMAL;
}

/// @addr{0x806D6ECC}
void ObjectCarTGE::calc() {
    if (!m_railInterpolator) {
        return;
    }
    StateManager::calc();

    if (m_railInterpolator->calc() == RailInterpolator::Status::SegmentEnd) {
        u16 curPointSpeedSetting = m_railInterpolator->curPoint().setting[1];
        u16 nextPointSpeedSetting = m_railInterpolator->nextPoint().setting[1];

        if (curPointSpeedSetting == 0 && nextPointSpeedSetting == 1) {
            m_nextStateId = 1;
        } else if (curPointSpeedSetting == 1 && nextPointSpeedSetting == 0) {
            m_nextStateId = 2;
        }
    }

    if (m_bombFrame >= 0) {
        calcBomb();
    } else {
        calcPos();
    }

    m_hasAuxCollision = false;
}

/// @addr{0x806D7AF8}
void ObjectCarTGE::createCollision() {
    constexpr f32 TRUCK_RADIUS = 190.0f;
    constexpr f32 TRUCK_HEIGHT = 500.0f;
    constexpr f32 NORMAL_RADIUS = 150.0f;
    constexpr f32 NORMAL_HEIGHT = 200.0f;

    if (m_mapObj->pathId() == -1) {
        return;
    }

    bool isTruck = (m_carType == CarType::Truck);

    ObjectCollidable::createCollision();
    if (m_carType == CarType::BombCar) {
        m_bombRadius = m_collision->getBoundingRadius();
        return;
    }

    f32 radius = isTruck ? TRUCK_RADIUS : NORMAL_RADIUS;
    f32 height = isTruck ? TRUCK_HEIGHT : NORMAL_HEIGHT;

    m_auxCollision = EGG::egg_new<ObjectCollisionCylinder>(radius, height, collisionCenter());
}

/// @addr{0x806D7BF8}
void ObjectCarTGE::calcCollisionTransform() {
    auto *col = collision();

    if (!col) {
        return;
    }

    calcTransform();
    col->transform(transform(), scale(), m_scaledTangentDir);
    if (!m_auxCollision) {
        return;
    }
    calcTransform();
    EGG::Matrix34f mat;
    SetRotTangentHorizontal(mat, transform().base(2), EGG::Vector3f::ey);
    calcTransform();
    mat.setBase(3, transform().base(3));
    m_auxCollision->transform(mat, scale(), m_scaledTangentDir);
}

/// @addr{0x806D69C0}
f32 ObjectCarTGE::getCollisionRadius() const {
    constexpr f32 NORMAL_RADIUS = 600.0f;
    constexpr f32 TRUCK_RADIUS = 1100.0f;

    if (m_carType == CarType::BombCar) {
        return 400.0f;
    }
    return (m_carType == CarType::Truck) ? TRUCK_RADIUS : NORMAL_RADIUS;
}

/// @addr{0x806D7328}
Kart::Reaction ObjectCarTGE::onCollision(Kart::KartObject *kartObj, Kart::Reaction reactionOnKart,
        Kart::Reaction reactionOnObj, EGG::Vector3f &hitDepth) {
    constexpr u32 SQUASH_INVULNERABILITY = 200;

    if (m_carType == CarType::BombCar) {
        hitDepth.setZero();
        if (m_bombFrame > 32 && reactionOnKart == Kart::Reaction::ExplosionLoseItem) {
            reactionOnKart = Kart::Reaction::SpinSomeSpeed;
        }
    } else if (!m_hasAuxCollision) {
        EGG::Vector3f hitDepthNorm = hitDepth;
        hitDepthNorm.normalise2();

        if (hitDepthNorm.y > 0.9f) {
            return Kart::Reaction::UntrickableJumpPad;
        }
    }

    if (m_highwayMgr && m_highwayMgr->squashTimer() < SQUASH_INVULNERABILITY) {
        const auto &hitTable = ObjectDirector::Instance()->hitTableKart();
        reactionOnKart = hitTable.reaction(hitTable.slot(static_cast<ObjectId>(m_dummyId)));
    }

    if (m_carType == CarType::BombCar) {
        if (reactionOnObj == Kart::Reaction::UNK_3 || reactionOnObj == Kart::Reaction::UNK_5) {
            if (reactionOnKart != Kart::Reaction::None) {
                m_squashed = true;
            }
            if (m_bombFrame < 0) {
                explode();
            }
        }
        return reactionOnKart;
    }

    if (reactionOnKart != Kart::Reaction::None && reactionOnKart != Kart::Reaction::WallAllSpeed) {
        m_squashed = true;
        calcTransform();
        EGG::Vector3f v2 = transform().base(2);
        v2.y = 0.0f;
        v2.normalise2();
        EGG::Vector3f posDelta = kartObj->pos() - pos();
        posDelta.y = 0.0f;
        posDelta.normalise2();

        if (v2.dot(posDelta) < EGG::Mathf::CosFIdx(0.7111111f * m_hitAngle) && !m_hasAuxCollision) {
            reactionOnKart = Kart::Reaction::LaunchSpin;
        }

        hitDepth.setZero();
    }

    return reactionOnKart;
}

/// @addr{0x806DA660}
bool ObjectCarTGE::checkCollision(ObjectCollisionBase *lhs, EGG::Vector3f &dist) {
    dist = EGG::Vector3f::zero;
    bool hasCol = lhs->check(*m_collision, dist);

    if (!hasCol && m_auxCollision) {
        hasCol = lhs->check(*m_auxCollision, dist);
        m_hasAuxCollision = hasCol;
    }

    return hasCol;
}

/// @addr{0x806D7CF8}
const EGG::Vector3f &ObjectCarTGE::collisionCenter() const {
    static constexpr EGG::Vector3f CENTER_TRUCK = EGG::Vector3f(0.0f, 300.0f, 0.0f);
    static constexpr EGG::Vector3f CENTER_NORMAL = EGG::Vector3f(0.0f, 100.0f, 0.0f);
    static constexpr EGG::Vector3f CENTER_DEFAULT = EGG::Vector3f(0.0f, 0.0f, 0.0f);

    switch (m_carType) {
    case CarType::Truck:
        return CENTER_TRUCK;
    case CarType::Normal:
        return CENTER_NORMAL;
    default:
        return CENTER_DEFAULT;
    }
}

void ObjectCarTGE::enterStateStub() {}

void ObjectCarTGE::calcStateStub() {}

/// @addr{0x806D7D70}
/// @brief The state when cars are speeding up.
/// @details On Moonview Highway, the speed cap m_highwayVel is 70, which means this state is only
/// executed for 1 frame when cars get on the highway.
void ObjectCarTGE::calcState1() {
    m_currSpeed += TOLL_BOOTH_ACCEL;

    if (m_currSpeed > m_highwayVel) {
        m_currSpeed = m_highwayVel;
        m_nextStateId = 0;
    }

    m_railInterpolator->setCurrVel(m_currSpeed);
    m_scaledTangentDir = m_railInterpolator->curTangentDir() * m_currSpeed;
}

/// @addr{0x806D7E0C}
/// @brief The state when cars are slowing down.
/// @details On Moonview Highway, the speed floor m_localVel is 40, which means this state is only
/// executed for 1 frame when cars get off the highway.
void ObjectCarTGE::calcState2() {
    m_currSpeed -= TOLL_BOOTH_ACCEL;

    if (m_currSpeed < m_localVel) {
        m_currSpeed = m_localVel;
        m_nextStateId = 0;
    }

    m_railInterpolator->setCurrVel(m_currSpeed);
    m_scaledTangentDir = m_railInterpolator->curTangentDir() * m_currSpeed;
}

/// @addr{0x806D7F58}
void ObjectCarTGE::explode() {
    m_bombFrame = 0;
    m_recoveredFrame = 0;
    const f32 length = m_railInterpolator->railLength();
    m_railInterpolator->getPathLocation(BLAST_RADIUS, m_blastStart.point, m_blastStart.t);
    m_railInterpolator->getPathLocation(std::max(0.0f, length - BLAST_RADIUS),
            m_blastEnd.point, m_blastEnd.t);
    setScale(BLAST_RADIUS / m_bombRadius);
    resize(BLAST_RADIUS, 0.0f);
}

// pal 806d345c and 806ed428: a blast occupies its original span while the rail keeps moving.
void ObjectCarTGE::hitByBlast(const ObjectCarTGE &source) {
    if (m_bombFrame >= 0 || m_tumbleFrame >= 0 ||
            !m_railInterpolator || !source.m_railInterpolator) {
        return;
    }

    const auto *rail = m_railInterpolator;
    const auto *origin = source.m_railInterpolator;
    PathLocation start = source.m_blastStart;
    PathLocation end = source.m_blastEnd;
    if (rail->railIdx() != origin->railIdx()) {
        if ((pos() - source.pos()).squaredLength() > 1.4f * BLAST_RADIUS * BLAST_RADIUS) {
            return;
        }
        // pal 806d30bc and 806d5700: match the opposite lane in reverse point order.
        const auto *other = RailManager::Instance()->rail(rail->railIdx());
        const s32 count = other->pointCount();
        if (count < 2) {
            return;
        }
        const s32 span = std::max(origin->pointCount(), rail->pointCount());
        auto nearest = [&](s32 index, const EGG::Vector3f &position) {
            f32 best = 1.0e8f;
            s32 result = -1;
            for (s32 i = span - index - 20; i < span - index + 20; ++i) {
                const s32 candidate = (i % count + count) % count;
                f32 distance = (other->pointPos(candidate) - position).squaredLength();
                if (distance <= best) {
                    result = candidate;
                    best = distance;
                }
            }
            return result;
        };
        const s32 a = nearest(origin->curPointIdx(), origin->curPoint().pos);
        const s32 b = nearest(origin->nextPointIdx(), origin->nextPoint().pos);
        if (a < 0 || b < 0) {
            return;
        }
        start = {static_cast<s16>((a + count - 2) % count), 0.0f};
        end = {static_cast<s16>((b + 2) % count), 0.0f};
    }
    const s16 idx = rail->curPointIdx();
    const bool after = idx > start.point || (idx == start.point && rail->segmentT() >= start.t);
    const bool before = idx < end.point || (idx == end.point && rail->segmentT() <= end.t);
    const bool wrapped = start.point > end.point || (start.point == end.point && start.t > end.t);
    if (!(wrapped ? after || before : after && before)) {
        return;
    }
    if (m_carType == CarType::BombCar) {
        explode();
    } else {
        startTumble();
    }
}

void ObjectCarTGE::onItemHit(EGG::Vector3f &, bool blast) {
    if (m_carType == CarType::BombCar) {
        if (m_bombFrame < 0) {
            explode();
        }
    } else if (blast && m_tumbleFrame < 0) {
        startTumble();
    }
}

void ObjectCarTGE::startTumble() {
    m_tumbleFrame = 0;
    m_bounceFrame = 0;
    m_launchHeight = pos().y;
    disableCollision();
}

/// @addr{0x806D8B5C}
void ObjectCarTGE::calcBomb() {
    constexpr s32 REVIVE_FRAME = 300;
    const s32 frame = m_bombFrame++;
    if (frame < BLAST_FRAMES) {
        return;
    }

    const f32 initialScale = m_mapObj->scale().x;
    if (frame == BLAST_FRAMES) {
        disableCollision();
        setScale(initialScale);
        resize(m_bombRadius, 0.0f);
    }

    // CalcScale (0x806D8DE8) stretches vertically before settling at the placed size.
    if (frame >= REVIVE_FRAME && !m_recoveredFrame) {
        const s32 t = frame - REVIVE_FRAME;
        const f32 height = 2.5f * EGG::Mathf::SinFIdx(t * 256.0f / 40.0f);
        if (t <= 10 || height > initialScale) {
            const f32 width = std::min(initialScale, (t + 1) * 0.1f);
            setScale(EGG::Vector3f(width, height, width));
        } else {
            setScale(initialScale);
            m_recoveredFrame = frame;
        }
    }
    if (m_recoveredFrame && frame > m_recoveredFrame + 5) {
        enableCollision();
        m_bombFrame = -1;
    }
    calcPos();
}

/// @addr{0x806D9000}
void ObjectCarTGE::calcPos() {
    constexpr f32 NORMAL_SPEED = 1500.0f;
    constexpr f32 TRUCK_SPEED = 1600.0f;

    if (m_carType == CarType::BombCar) {
        const auto *rail = m_railInterpolator;
        auto floor = Interpolate(rail->segmentT(), rail->floorNrm(rail->curPointIdx()),
                rail->floorNrm(rail->nextPointIdx()));
        if (floor.squaredLength() <= std::numeric_limits<f32>::epsilon()) {
            floor = EGG::Vector3f::ey;
        }
        floor.normalise2();
        m_up = Interpolate(0.1f, m_up, floor);
        m_up.normalise2();
        m_tangent = Interpolate(0.1f, m_tangent, rail->curTangentDir());
        m_tangent.normalise2();
        setPos(rail->curPos());
        setMatrixTangentTo(m_up, m_tangent);
        return;
    }

    f32 speed = (m_carType == CarType::Truck) ? TRUCK_SPEED : NORMAL_SPEED;
    f32 t = speed * scale().z * 0.5f;

    EGG::Vector3f curDir;
    EGG::Vector3f curTangentDir;
    m_railInterpolator->evalCubicBezierOnPath(t, curDir, curTangentDir);

    const EGG::Vector3f curPos = m_railInterpolator->curPos();
    EGG::Vector3f posDelta = curPos - curDir;
    posDelta.normalise2();
    m_tangent += 0.1f * (posDelta - m_tangent);
    m_tangent.y = posDelta.y;
    m_tangent.normalise2();

    if (m_tangent.y > -0.05f) {
        setPos(curPos - m_tangent * t * 0.5f);
    } else {
        setPos(curPos - m_tangent * t * 0.5f - EGG::Vector3f::ey * 5.0f);
    }

    m_up = OrthonormalBasis(m_tangent).base(1);
    if (m_tumbleFrame >= 0) {
        calcTumble();
    }
    setMatrixTangentTo(m_up, m_tangent);
}

// pal 806d827c: roll about the route tangent, bounce once, then rejoin traffic.
void ObjectCarTGE::calcTumble() {
    constexpr f32 FLIGHT = 200.0f / 3.0f;
    const s32 frame = m_tumbleFrame++;
    const f32 t = static_cast<f32>(frame - m_bounceFrame);
    const f32 speed = m_bounceFrame ? 30.0f : 100.0f;
    const f32 height = m_launchHeight + t * (speed - 1.5f * t);
    const f32 slope = m_tangent.y > 0.05f ? 20.0f : m_tangent.y < -0.05f ? 33.0f : 24.0f;
    const f32 roll = m_bounceFrame ? m_bounceFrame * (390.0f / FLIGHT) -
                    t * m_rollSign * slope / (m_bounceFrame * 0.3f) :
                                    t * (390.0f / FLIGHT);
    const f32 edge = transform().base(0).y * 350.0f;
    if (frame >= 6 && t > 5.0f && height - std::abs(edge) < pos().y) {
        if (m_bounceFrame) {
            m_tumbleFrame = -1;
            enableCollision();
        } else {
            m_bounceFrame = frame;
            m_rollSign = edge > 0.0f ? 1.0f : -1.0f;
            m_launchHeight = pos().y + std::abs(edge);
            setPos(EGG::Vector3f(pos().x, m_launchHeight, pos().z));
            m_up = transform().base(1);
        }
        return;
    }
    EGG::Matrix34f rotation;
    rotation.setAxisRotation(roll * DEG2RAD, m_tangent);
    m_up = rotation.multVector33(m_up);
    m_up.normalise2();
    setPos(EGG::Vector3f(pos().x, height, pos().z));
}

} // namespace Kinoko::Field
