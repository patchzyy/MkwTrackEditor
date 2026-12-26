#pragma once

#include "game/field/obj/ObjectCollidable.hh"
#include "game/field/obj/ObjectFireball.hh"

namespace Kinoko::Field {

class ObjectFirebar : public ObjectCollidable {
public:
    ObjectFirebar(const System::MapdataGeoObj &params);
    ~ObjectFirebar() override;

    void init() override;
    void calc() override;

    [[nodiscard]] const ObjectBase *editorPart(u32 index) const override {
        return index < m_fireballs.size() ? m_fireballs[index] : nullptr;
    }

    /// @addr{0x807687D8}
    [[nodiscard]] u32 loadFlags() const override {
        return 1;
    }

    /// @addr{0x808CE358}
    [[nodiscard]] const char *getKclName() const override {
        return id() == ObjectId::WLFirebarGC ? "WLfirebarGC" : "koopaFirebar";
    }

private:
    owning_span<ObjectFireball *> m_fireballs;
    u32 m_spokes; // The number of fireball "segments"
    f32 m_angSpeed;
    f32 m_degAngle;
    EGG::Vector3f m_axis;
    EGG::Vector3f m_initDir;
};

} // namespace Kinoko::Field
