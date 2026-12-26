#pragma once

#include "game/field/StateManager.hh"
#include "game/field/obj/ObjectCollidable.hh"

namespace Kinoko::Field {

class ObjectKuribo : public ObjectCollidable, public StateManager {
public:
    ObjectKuribo(const System::MapdataGeoObj &params);
    ~ObjectKuribo() override;
    void onItemHit(EGG::Vector3f &depth, bool blast) override;

    void init() override;
    void calc() override;

    /// @addr{0x806DD2C8}
    [[nodiscard]] u32 loadFlags() const override {
        return 3;
    }

    void loadAnims() override;

    [[nodiscard]] f32 animationFrame() const {
        if (m_hitAge < 0) {
            return m_animTimer;
        }
        const s32 t = m_hitAge - m_squashFrames;
        if (m_reviveFrame < 0 && m_squashFrames && (t >= 71 ||
                    (t >= 51 && t % 3 == 0) || (t > 30 && t < 51 && t % 10 == 0))) {
            return -1.0f;
        }
        return m_hitAnimFrame;
    }
    [[nodiscard]] bool walkingRight() const {
        return m_walkingRight;
    }

private:
    void enterStateStub();
    void calcStateStub();
    void calcStateReroute();
    void calcStateWalk();

    void calcAnim();
    void calcDamage();
    void calcRot();
    void checkSphereFull();

    f32 m_speedStep;
    f32 m_animStep;
    EGG::Vector3f m_origin;
    f32 m_maxAnimTimer;
    u32 m_frameCount;
    f32 m_currSpeed;
    EGG::Vector3f m_rot;
    EGG::Vector3f m_floorNrm;
    f32 m_animTimer;
    bool m_walkingRight = false;
    s32 m_hitAge = -1;
    s32 m_squashFrames = 0;
    s32 m_reviveFrame = -1;
    f32 m_hitAnimFrame = 0.0f;
    EGG::Vector3f m_normalScale = EGG::Vector3f::unit;

    static constexpr std::array<StateManagerEntry, 4> STATE_ENTRIES = {{
            {StateEntry<ObjectKuribo, &ObjectKuribo::enterStateStub,
                    &ObjectKuribo::calcStateReroute>(0)},
            {StateEntry<ObjectKuribo, &ObjectKuribo::enterStateStub, &ObjectKuribo::calcStateWalk>(
                    1)},
            {StateEntry<ObjectKuribo, &ObjectKuribo::enterStateStub, &ObjectKuribo::calcStateStub>(
                    2)},
            {StateEntry<ObjectKuribo, &ObjectKuribo::enterStateStub, &ObjectKuribo::calcStateStub>(
                    3)},
    }};
};

} // namespace Kinoko::Field
