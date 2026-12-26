#pragma once

#include "game/field/obj/ObjectBase.hh"
#include "game/field/obj/ObjectPress.hh"
#include "game/system/RaceManager.hh"

namespace Kinoko::Field {

inline const ObjectBase *EditorObjectPart(const ObjectBase &object, u32 index) {
    return object.editorPart(index);
}

inline bool ReadEditorObjectPose(const ObjectBase &object, f32 &state, f32 &frame) {
    switch (object.id()) {
    case ObjectId::Aurora:
        state = 0.0f;
        frame = static_cast<f32>(System::RaceManager::Instance()->timer());
        return true;
    case ObjectId::Press:
        state = object.editorVisible() ? 0.0f : 1.0f;
        frame = static_cast<const ObjectPress &>(object).editorFrame();
        return true;
    case ObjectId::WLFirebarGC:
    case ObjectId::KoopaFirebar:
    case ObjectId::WLFireRingGC:
    case ObjectId::FireSnake:
    case ObjectId::FireSnakeV:
    case ObjectId::SunDS:
    case ObjectId::CarA1:
    case ObjectId::CarA2:
    case ObjectId::CarA3:
    case ObjectId::Woodbox:
    case ObjectId::W_Woodbox:
    case ObjectId::Crab:
    case ObjectId::PenguinS:
    case ObjectId::PenguinM:
    case ObjectId::Sanbo:
    case ObjectId::DKShip64:
    case ObjectId::Heyho:
    case ObjectId::Cow:
    case ObjectId::Seagull:
    case ObjectId::Hanachan:
    case ObjectId::BossHanachanHead:
    case ObjectId::TruckWagon:
    case ObjectId::Basabasa:
    case ObjectId::BasabasaDummy:
    case ObjectId::DKRockGC:
    case ObjectId::Hwanwan:
    case ObjectId::Wanwan:
    case ObjectId::Dossunc:
    case ObjectId::Choropu:
    case ObjectId::Choropu2:
    case ObjectId::HeyhoShipGBA:
    case ObjectId::ObakeBlockSFCc:
    case ObjectId::ObakeBlock2SFCc:
    case ObjectId::ObakeBlock3SFCc:
    case ObjectId::Crane:
    case ObjectId::BulldozerL:
    case ObjectId::BulldozerR:
    case ObjectId::VolcanoPiece:
    case ObjectId::VolcanoRock:
    case ObjectId::TownBridge:
    case ObjectId::TwistedWay:
    case ObjectId::DCPillar:
    case ObjectId::Sandcone:
        state = static_cast<f32>(object.editorState());
        frame = 0.0f;
        return true;
    default:
        return false;
    }
}

} // namespace Kinoko::Field
