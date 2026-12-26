#pragma once

#include "game/field/obj/ObjectCollidable.hh"

namespace Kinoko::Field {

/// @brief Holder class for one of various Thwomp "modes".
class ObjectDossunc final : public ObjectCollidable {
public:
    ObjectDossunc(const System::MapdataGeoObj &params);
    ~ObjectDossunc() override;

    /// @addr{0x80764A38}
    void load() override;

    [[nodiscard]] const ObjectBase *editorPart(u32 index) const override {
        if (m_mapObj->setting(1) == 2 && m_body) {
            return m_body->editorPart(index);
        }
        return index == 0 ? m_body : nullptr;
    }

private:
    ObjectBase *m_body = nullptr;
};

} // namespace Kinoko::Field
