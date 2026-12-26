#pragma once

#include "game/field/obj/ObjectCollidable.hh"

namespace Kinoko::Field {

class ObjectItemboxPress;

/// @brief Object which represents a line of itemboxes, a brick block which may be pressed into an
/// itembox, and a stomper. The stomper is held and managed by @ref ObjectItemboxPress.
class ObjectItemboxLine final : public ObjectCollidable {
public:
    ObjectItemboxLine(const System::MapdataGeoObj &params);
    ~ObjectItemboxLine() override;

    void init() override;
    void calc() override;

    [[nodiscard]] const ObjectBase *editorPart(u32 index) const override {
        return index == 0 ? m_stomper : nullptr;
    }

    /// @addr{0x8076E9BC}
    [[nodiscard]] u32 loadFlags() const override {
        return 1;
    }

private:
    const ObjectBase *m_stomper;
    owning_span<ObjectItemboxPress *> m_press;
    u32 m_stompCooldown; ///< Number of frames in between stomps
    u32 m_curPressIdx;
};

} // namespace Kinoko::Field
