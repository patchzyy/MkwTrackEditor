#pragma once

#include "game/field/StateManager.hh"
#include "game/field/obj/ObjectCollidable.hh"

namespace Kinoko::Field {

class ObjectPoihanaBase : public ObjectCollidable, virtual public StateManager {
public:
    ObjectPoihanaBase(const System::MapdataGeoObj &params);
    ~ObjectPoihanaBase() override;

    void init() override;

    /// @addr{0x807472F4}
    void calc() override {
        StateManager::calc();
    }

    /// @addr{0x8074815C}
    [[nodiscard]] u32 loadFlags() const override {
        return 1;
    }

protected:
    enum class WalkState {
        NeedTarget = 0,
        HasTarget = 1,
    };

    WalkState m_walkState;
    EGG::Vector3f m_curRot;
    EGG::Vector3f m_up;
    EGG::Matrix34f m_workMat;
    EGG::Vector3f m_accel;
    EGG::Vector3f m_extVel;
    EGG::Vector3f m_vel;
    EGG::Vector3f m_floorNrm;
    f32 m_heightOffset; ///< Accounts for cataquack leg height
    f32 m_radius;
    EGG::Vector3f m_targetPos;
    EGG::Vector3f m_dir;
    EGG::Vector3f m_initPos;
    EGG::Vector3f m_targetVel; ///< Derived from m_targetPos and current position
};

/// @brief Represents the cataquacks on GCN Peach Beach.
class ObjectPoihana final : public ObjectPoihanaBase {
public:
    ObjectPoihana(const System::MapdataGeoObj &params);
    ~ObjectPoihana() override;

    void init() override;

    Kart::Reaction onCollision(Kart::KartObject *kartObj, Kart::Reaction reactionOnKart,
            Kart::Reaction reactionOnObj, EGG::Vector3f &hitDepth) override;

    [[nodiscard]] bool isThrowing() const {
        return m_currentStateId == Throw || m_currentStateId == MovingThrow;
    }

    [[nodiscard]] f32 animationFrame() const {
        return m_animationFrame;
    }

private:
    enum State : u16 {
        Walk,
        ResumeWalk,
        Chase,
        Throw,
        MovingThrow,
    };

    /// @addr{0x807498AC}
    void enterWalk() {
        m_walkState = WalkState::NeedTarget;
        enterResumeWalk();
    }

    void enterResumeWalk() {
        m_animationFrame = 0.0f;
    }

    /// @addr{0x80749AE8}
    void enterChase() {
        m_chased = true;
    }

    void enterThrow();
    void calcWalk();
    void calcChase();
    void calcThrow();
    [[nodiscard]] bool canChase(const Kart::KartObject &kart) const;
    [[nodiscard]] bool inRange() const;

    /// @addr{0x80747308}
    [[nodiscard]] EGG::Vector3f curPos() const {
        return m_workMat.base(3);
    }

    void calcCurRot(f32 t);
    void calcOrthonormalBasis();
    void calcCollision();
    void calcStep();
    EGG::Vector3f calcDir();
    void calcUp(f32 t);

    void calcMovement() {
        calcPosAndCollision();
        calcOrthonormalBasis();
        setTransform(m_workMat);
    }

    /// @addr{0x80747324}
    [[nodiscard]] EGG::Vector3f collisionPos() const {
        return curPos() + m_floorNrm * m_heightOffset;
    }

    /// @addr{0x807476D8}
    void calcPosAndCollision() {
        m_extVel += m_accel;
        m_workMat.setBase(3, m_workMat.base(3) + (m_extVel + m_vel));
        calcCollision();
    }

    /// @addr{0x8074B0AC}
    [[nodiscard]] static EGG::Vector3f Project(const EGG::Vector3f &v0, const EGG::Vector3f &v1) {
        f32 scale = (v0.z * v1.z + (v0.x * v1.x + v0.y * v1.y)) /
                EGG::Mathf::fma(v1.z, v1.z, v1.x * v1.x + v1.y * v1.y);

        return v1 * scale;
    }

    EGG::Vector3f m_hitPos;
    f32 m_range;
    f32 m_animationFrame;
    bool m_race;
    bool m_hit;
    bool m_chased;

    static constexpr std::array<StateManagerEntry, 5> STATE_ENTRIES = {{
            StateEntry<ObjectPoihana, &ObjectPoihana::enterWalk, &ObjectPoihana::calcWalk>(Walk),
            StateEntry<ObjectPoihana, &ObjectPoihana::enterResumeWalk, &ObjectPoihana::calcWalk>(
                    ResumeWalk),
            StateEntry<ObjectPoihana, &ObjectPoihana::enterChase, &ObjectPoihana::calcChase>(Chase),
            StateEntry<ObjectPoihana, &ObjectPoihana::enterThrow, &ObjectPoihana::calcThrow>(Throw),
            StateEntry<ObjectPoihana, &ObjectPoihana::enterThrow, &ObjectPoihana::calcThrow>(
                    MovingThrow),
    }};
};

} // namespace Kinoko::Field
