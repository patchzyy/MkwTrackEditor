#pragma once

#include "game/field/obj/ObjectBreakable.hh"

namespace Kinoko::Field {

class ObjectWoodbox : public ObjectBreakable {
public:
    ObjectWoodbox(const System::MapdataGeoObj &params);
    ~ObjectWoodbox() override;
    void onItemHit(EGG::Vector3f &depth, bool blast) override;

    [[nodiscard]] bool editorVisible() const override {
        return m_state != 0;
    }

    [[nodiscard]] u32 editorState() const override {
        return m_broken ? 2 : ObjectBreakable::editorState();
    }

    void enableCollision() override {
        m_broken = false;
        ObjectBreakable::enableCollision();
    }

    /// @addr{0x8077ED7C}
    [[nodiscard]] const char *getKclName() const override;

    void calcCollisionTransform() override;
    void init() override;
    void calc() override;
    Kart::Reaction onCollision(Kart::KartObject *kartObj, Kart::Reaction reactionOnKart,
            Kart::Reaction reactionOnObj, EGG::Vector3f &hitDepth) override;

private:
    u32 m_respawn = 0;
    bool m_broken = false;
};

} // namespace Kinoko::Field
