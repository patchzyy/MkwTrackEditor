// Emscripten shim around Kinoko.
//
// Kinoko's own entry point (`source/host/main.cc`) is a command line replay/test harness. This
// file replaces it with a small re-entrant C API that the browser drives one frame at a time:
// provide the archives, load a course, push inputs, step, read state back.
//
// Everything here runs on the calling thread and is single-instance: one WASM module instance is
// one playtest session.

#include "kinoko_shim.h"

#include <egg/core/ExpHeap.hh>
#include <egg/core/SceneManager.hh>

#include <game/item/ItemDirector.hh>
#include <game/field/CollisionDirector.hh>
#include <game/field/ObjectDirector.hh>
#include <game/field/obj/EditorObjectPose.hh>
#include <game/field/obj/ObjectCarTGE.hh>
#include <game/field/obj/ObjectKinoko.hh>
#include <game/field/obj/ObjectKuribo.hh>
#include <game/field/obj/ObjectPoihana.hh>
#include <game/field/obj/ObjectPakkunF.hh>
#include <game/field/obj/ObjectPylon.hh>
#include <game/kart/KartBody.hh>
#include <game/kart/KartMove.hh>
#include <game/kart/KartObjectManager.hh>
#include <game/kart/KartParam.hh>
#include <game/kart/KartState.hh>
#include <game/kart/KartSuspensionPhysics.hh>
#include <game/render/KartCamera.hh>
#include <game/render/KartModel.hh>
#include <game/system/CourseMap.hh>
#include <game/system/EditorStart.hh>
#include <game/system/RetroRewind.hh>
#include <game/system/KPadDirector.hh>
#include <game/system/RaceConfig.hh>
#include <game/system/RaceManager.hh>
#include <game/system/map/MapdataStageInfo.hh>

#include <host/SceneCreatorDynamic.hh>

#include <algorithm>
#include <cstdlib>
#include <cstring>

using namespace Kinoko;

// Defined in kinoko_files.cc.
bool KinokoShimHasFile(const char *path);
size_t KinokoShimFileSize(const char *path);

namespace {

/// Course slot we load every archive into.
///
/// `ObjectDirector::createObjects`, `KartSub`, `KartModel` and a handful of objects branch on the
/// course id, so the slot has to be one nothing special-cases. Luigi Circuit ("beginner_course")
/// is referenced nowhere outside `COURSE_NAMES`, which makes it the neutral choice.
constexpr Course NEUTRAL_COURSE = Course::Luigi_Circuit;

constexpr const char *COMMON_PATH = "Race/Common.szs";
constexpr const char *COURSE_PATH = "Race/Course/beginner_course.szs";

/// Kinoko's `MEMORY_SPACE_SIZE` is 16 MiB, which is enough for the retail courses it replays but
/// not for large custom tracks: the course archive is decompressed into this heap and then the
/// KCL, KMP and object models are allocated out of it too. We size from the archives instead.
constexpr size_t HEAP_BASE = 48u * 1024u * 1024u;
constexpr size_t HEAP_MAX = 512u * 1024u * 1024u;

void *s_memorySpace = nullptr;
size_t s_memorySpaceSize = 0;
EGG::Heap *s_rootHeap = nullptr;
EGG::SceneManager *s_sceneMgr = nullptr;
Host::SceneCreatorDynamic *s_sceneCreator = nullptr;

bool s_loaded = false;
int32_t s_frame = 0;

Character s_character = Character::Mario;
Vehicle s_vehicle = Vehicle::Standard_Kart_M;
bool s_driftIsAuto = false;
/// Refill the time-trial mushrooms after every frame, so the item button never runs dry.
bool s_infiniteItems = false;
constexpr u16 REFILL_BUTTON = 0x10;

u16 s_buttons = 0;
u8 s_stickXRaw = 7;
u8 s_stickYRaw = 7;
System::Trick s_trick = System::Trick::None;

void OnRaceConfigInit(System::RaceConfig *config, void * /* arg */) {
    auto &scenario = config->raceScenario();
    scenario.course = NEUTRAL_COURSE;

    auto &player = scenario.players[0];
    player.character = s_character;
    player.vehicle = s_vehicle;
    player.driftIsAuto = s_driftIsAuto;
    player.type = System::RaceConfig::Player::Type::Local;
}

Item::KartItem *PlayerKartItem() {
    auto *director = Item::ItemDirector::Instance();
    return director ? &director->kartItem(0) : nullptr;
}

void RefillItems() {
    if (auto *item = PlayerKartItem()) {
        auto &inventory = item->inventory();
        if (inventory.id() == Item::ItemId::NONE || inventory.id() == Item::ItemId::MUSHROOM ||
                (inventory.id() == Item::ItemId::TRIPLE_MUSHROOM && inventory.currentCount() < 3)) {
            inventory.setItem(Item::ItemId::TRIPLE_MUSHROOM);
        }
    }
}

void PushInputs() {
    auto *director = System::KPadDirector::Instance();
    if (!director) {
        return;
    }

    auto *controller = director->hostController();
    if (!controller) {
        return;
    }

    controller->setInputsRawStick(s_buttons & 0xf, s_stickXRaw, s_stickYRaw, s_trick);
}

void WriteVec(float *out, const EGG::Vector3f &v) {
    out[0] = v.x;
    out[1] = v.y;
    out[2] = v.z;
}

void WriteQuat(float *out, const EGG::Quatf &q) {
    out[0] = q.v.x;
    out[1] = q.v.y;
    out[2] = q.v.z;
    out[3] = q.w;
}

float TimerToMs(const System::Timer &timer) {
    if (!timer.valid) {
        return 0.0f;
    }

    return static_cast<float>(timer.min) * 60000.0f + static_cast<float>(timer.sec) * 1000.0f +
            static_cast<float>(timer.mil);
}

void TearDown() {
    if (s_sceneMgr) {
        while (auto *scene = s_sceneMgr->currentScene()) {
            // Scene heaps are locked once their engines are initialised; destruction frees
            // through the handle, but the nested scene creation on the way out does not.
            scene->heap()->enableAllocation();
            s_sceneMgr->destroyCurrentSceneNoIncoming(true);
        }

        EGG::egg_delete(s_sceneMgr);
        s_sceneMgr = nullptr;
    }

    if (s_sceneCreator) {
        EGG::egg_delete(s_sceneCreator);
        s_sceneCreator = nullptr;
    }

    if (s_rootHeap) {
        s_rootHeap->destroy();
        s_rootHeap = nullptr;
    }

    EGG::SceneManager::SetRootHeap(nullptr);

    if (s_memorySpace) {
        free(s_memorySpace);
        s_memorySpace = nullptr;
        s_memorySpaceSize = 0;
    }

    s_loaded = false;
    s_frame = 0;
}

} // namespace

extern "C" int kinoko_load_course(int character, int vehicle, int driftIsAuto, int retroRewind,
        int customStart, float x, float y, float z, float yaw) {
    if (s_loaded) {
        TearDown();
    }

    if (character < 0 || character >= static_cast<int>(Character::Max)) {
        return KINOKO_ERR_BAD_ARGUMENT;
    }

    if (vehicle < 0 || vehicle >= static_cast<int>(Vehicle::Max)) {
        return KINOKO_ERR_BAD_ARGUMENT;
    }

    if (!KinokoShimHasFile(COMMON_PATH) || !KinokoShimHasFile(COURSE_PATH)) {
        return KINOKO_ERR_MISSING_FILE;
    }

    s_character = static_cast<Character>(character);
    s_vehicle = static_cast<Vehicle>(vehicle);
    s_driftIsAuto = driftIsAuto != 0;
    System::RetroRewind::SetEnabled(retroRewind != 0);
    System::EditorStart::enabled = customStart != 0;
    System::EditorStart::position = EGG::Vector3f(x, y, z);
    System::EditorStart::yaw = yaw;

    // Both archives are decompressed into the engine heap and then parsed out of it, so budget a
    // multiple of the compressed sizes on top of the fixed base.
    size_t archiveBytes = KinokoShimFileSize(COMMON_PATH) + KinokoShimFileSize(COURSE_PATH);
    size_t size = HEAP_BASE + archiveBytes * 12;
    if (size > HEAP_MAX) {
        size = HEAP_MAX;
    }

    s_memorySpace = malloc(size);
    if (!s_memorySpace) {
        return KINOKO_ERR_OUT_OF_MEMORY;
    }
    s_memorySpaceSize = size;

    s_rootHeap = EGG::ExpHeap::create(s_memorySpace, size, DEFAULT_OPT);
    if (!s_rootHeap) {
        free(s_memorySpace);
        s_memorySpace = nullptr;
        s_memorySpaceSize = 0;
        return KINOKO_ERR_OUT_OF_MEMORY;
    }

    s_rootHeap->setName("EGGRoot");
    s_rootHeap->becomeCurrentHeap();
    EGG::SceneManager::SetRootHeap(s_rootHeap);

    s_sceneCreator = EGG::egg_new<Host::SceneCreatorDynamic>();
    s_sceneMgr = EGG::egg_new<EGG::SceneManager>(s_sceneCreator);

    System::RaceConfig::RegisterInitCallback(OnRaceConfigInit, nullptr);

    s_sceneMgr->changeScene(static_cast<int>(Host::SceneId::Root));

    s_loaded = true;
    s_frame = 0;
    s_buttons = 0;
    s_stickXRaw = 7;
    s_stickYRaw = 7;
    s_trick = System::Trick::None;
    PushInputs();

    return KINOKO_OK;
}

extern "C" void kinoko_set_inputs(uint16_t buttons, uint8_t stickXRaw, uint8_t stickYRaw,
        int trick) {
    s_buttons = buttons;
    s_stickXRaw = stickXRaw > 14 ? 14 : stickXRaw;
    s_stickYRaw = stickYRaw > 14 ? 14 : stickYRaw;
    s_trick = (trick >= 0 && trick <= 4) ? static_cast<System::Trick>(trick) : System::Trick::None;

    if (s_loaded) {
        PushInputs();
    }
}

extern "C" void kinoko_step(void) {
    if (!s_loaded || !s_sceneMgr) {
        return;
    }

    if (s_buttons & REFILL_BUTTON) {
        RefillItems();
        s_buttons &= ~REFILL_BUTTON;
    }
    PushInputs();
    s_sceneMgr->calc();
    if (s_infiniteItems) RefillItems();
    ++s_frame;
}

extern "C" void kinoko_collect_item_box(int setting) {
    if (!s_loaded) {
        return;
    }
    if (auto *item = PlayerKartItem()) {
        item->collectBox(setting);
    }
}

extern "C" void kinoko_set_infinite_items(int enabled) {
    s_infiniteItems = enabled != 0;
    if (s_loaded && s_infiniteItems) {
        RefillItems();
    }
}

extern "C" int32_t kinoko_frame(void) {
    return s_frame;
}

extern "C" void kinoko_read_kart_state(float *out) {
    if (!out) {
        return;
    }

    memset(out, 0, KINOKO_KART_STATE_FLOATS * sizeof(float));

    auto *manager = Kart::KartObjectManager::Instance();
    if (!s_loaded || !manager) {
        return;
    }

    const auto *kart = manager->object(0);

    WriteVec(&out[0], kart->pos());
    WriteQuat(&out[3], kart->fullRot());
    WriteQuat(&out[7], kart->mainRot());
    out[11] = kart->speed();
    WriteVec(&out[12], kart->velocity());

    u16 tireCount = kart->tireCount();
    if (tireCount > 4) {
        tireCount = 4;
    }
    out[15] = static_cast<float>(tireCount);
    for (u16 i = 0; i < tireCount; ++i) {
        WriteVec(&out[16 + i * 3], kart->wheelPos(i));
    }

    const auto &status = kart->status();
    out[28] = status.onBit(Kart::eStatus::TouchingGround) ? 0.0f : 1.0f;
    out[29] = status.onBit(Kart::eStatus::DriftManual, Kart::eStatus::DriftAuto,
                      Kart::eStatus::SlipdriftCharge, Kart::eStatus::Hop) ?
            1.0f :
            0.0f;
    out[30] = status.onBit(Kart::eStatus::Boost, Kart::eStatus::MushroomBoost,
                      Kart::eStatus::RampBoost, Kart::eStatus::ZipperBoost) ?
            1.0f :
            0.0f;

    if (const auto *item = PlayerKartItem()) {
        const auto &inventory = item->inventory();
        if (inventory.id() == Item::ItemId::TRIPLE_MUSHROOM || inventory.id() == Item::ItemId::MUSHROOM) {
            out[33] = static_cast<float>(inventory.currentCount());
        }
        out[37] = static_cast<float>(inventory.id());
        out[38] = static_cast<float>(inventory.currentCount());
        out[39] = static_cast<float>(item->activeItem());
        out[40] = static_cast<float>(item->activeFrames());
        size_t count = 0;
        for (const auto &hazard : item->hazards()) {
            if (hazard.id == Item::ItemId::NONE || count >= 16) continue;
            float *slot = &out[42 + count++ * 9];
            slot[0] = static_cast<float>(hazard.id);
            WriteVec(slot + 1, hazard.position);
            WriteVec(slot + 4, hazard.velocity);
            slot[7] = static_cast<float>(hazard.life);
            slot[8] = hazard.exploding ? 1.0f : 0.0f;
        }
        out[41] = static_cast<float>(count);
    }
    WriteVec(&out[34], System::RetroRewind::Up());

    // Mini-turbo charge for the HUD. Stand-still MT: hold accelerate + brake for 75 frames, then
    // release brake. Drift MT: 270 charge frames to blue, then (karts only) 300 more to orange.
    const auto *move = kart->move();
    if (move) {
        constexpr float SSMT_MAX = 75.0f;
        constexpr float MT_MAX = 270.0f;
        constexpr float SMT_MAX = 300.0f;
        if (status.onBit(Kart::eStatus::ChargingSSMT) || move->isSsmtCharged()) {
            bool charged = move->isSsmtCharged();
            out[31] = charged ? 2.0f : 1.0f;
            out[32] = charged ? 1.0f : std::min(1.0f, static_cast<float>(move->ssmtCharge()) / SSMT_MAX);
        } else {
            switch (move->driftState()) {
            case Kart::KartMove::DriftState::ChargingMt:
                out[31] = 3.0f;
                out[32] = std::min(1.0f, static_cast<float>(move->mtCharge()) / MT_MAX);
                break;
            case Kart::KartMove::DriftState::ChargedMt: // == ChargingSmt
                out[31] = 4.0f;
                out[32] = std::min(1.0f, static_cast<float>(move->smtCharge()) / SMT_MAX);
                break;
            case Kart::KartMove::DriftState::ChargedSmt:
                out[31] = 5.0f;
                out[32] = 1.0f;
                break;
            default:
                break;
            }
        }
    }
}

extern "C" void kinoko_read_race_state(int32_t *outInts, float *outFloats) {
    if (outInts) {
        memset(outInts, 0, KINOKO_RACE_STATE_INTS * sizeof(int32_t));
    }
    if (outFloats) {
        memset(outFloats, 0, KINOKO_RACE_STATE_FLOATS * sizeof(float));
    }

    auto *raceMgr = System::RaceManager::Instance();
    if (!s_loaded || !raceMgr || !outInts || !outFloats) {
        return;
    }

    const auto &player = raceMgr->player();

    outInts[0] = static_cast<int32_t>(raceMgr->stage());
    outInts[1] = s_frame;

    s16 lap = player.currentLap();
    outInts[2] = lap < 1 ? 1 : static_cast<int32_t>(lap);

    auto *courseMap = System::CourseMap::Instance();
    const auto *stageInfo = courseMap ? courseMap->getStageInfo() : nullptr;
    outInts[3] = stageInfo ? static_cast<int32_t>(stageInfo->lapCount()) : 0;

    outInts[4] = static_cast<int32_t>(player.checkpointId());
    outInts[5] = static_cast<int32_t>(player.jugemId());

    outFloats[0] = TimerToMs(raceMgr->timerManager().currentTimer());
    outFloats[1] = player.lapCompletion();
    outFloats[11] = player.raceCompletion();

    const auto &lapTimers = player.lapTimers();
    int32_t splitCount = 0;
    for (size_t i = 0; i < lapTimers.size(); ++i) {
        if (!lapTimers[i].valid) {
            break;
        }

        outFloats[2 + i] = TimerToMs(player.getLapSplit(i + 1));
        ++splitCount;
    }
    outInts[6] = splitCount;
}

extern "C" uint32_t kinoko_probe_floor(float x, float y, float z, float radius, uint32_t mask,
        int cached, float *out) {
    if (!s_loaded || !out || !mask || !(radius > 0.0f)) {
        return 0;
    }
    auto *director = Field::CollisionDirector::Instance();
    const EGG::Vector3f pos(x, y, z);
    Field::KCLTypeMask flags = KCL_NONE;
    if (cached) {
        Field::CollisionInfoPartial info;
        director->checkCourseColNarrScLocal(radius + 0.1f, pos, mask, 0);
        if (!director->checkSphereCachedPartial(radius, pos, EGG::Vector3f::inf, mask, &info, &flags, 0)) {
            return 0;
        }
        WriteVec(out, info.tangentOff);
        WriteVec(out + 3, EGG::Vector3f::ey);
    } else {
        Field::CollisionInfo info;
        if (!director->checkSphereFull(radius, pos, EGG::Vector3f::inf, mask, &info, &flags, 0)) {
            return 0;
        }
        WriteVec(out, info.tangentOff);
        WriteVec(out + 3, info.floorDist > 0.0f ? info.floorNrm : EGG::Vector3f::ey);
    }
    return flags;
}

extern "C" int kinoko_object_active(uint32_t index) {
    const auto *map = System::CourseMap::Instance();
    const auto *obj = s_loaded && map && index < map->getGeoObjCount() ? map->getGeoObj(index) : nullptr;
    return obj && (obj->presenceFlag() & 1) && obj->conditionActive();
}

extern "C" int kinoko_read_object_pose(uint32_t index, uint32_t id, float *out) {
    using namespace Kinoko::Field;
    auto *director = ObjectDirector::Instance();
    if (!s_loaded || !director || !out) {
        return 0;
    }
    const auto *obj = director->courseObject(index & 0xffff);
    if (!obj || static_cast<u32>(obj->id()) != id) {
        return 0;
    }
    if (index >> 16) {
        obj = EditorObjectPart(*obj, (index >> 16) - 1);
        if (!obj) {
            return 0;
        }
    }
    out[15] = out[16] = 0.0f;
    auto mat = obj->editorTransform();
    switch (obj->id()) {
    case ObjectId::PakkunF: {
        const auto *plant = static_cast<const ObjectPakkunF *>(obj);
        out[15] = plant->playingAttack() ? 1.0f : 0.0f;
        out[16] = plant->animationFrame();
        mat = plant->drawTransform();
        break;
    }
    case ObjectId::Poihana: {
        const auto *bird = static_cast<const ObjectPoihana *>(obj);
        out[15] = bird->isThrowing() ? 1.0f : 0.0f;
        out[16] = bird->animationFrame();
        break;
    }
    case ObjectId::KBombCar:
    case ObjectId::KBombCar1:
        out[16] = static_cast<float>(static_cast<const ObjectCarTGE *>(obj)->bombFrame());
        break;
    case ObjectId::KartTruck:
    case ObjectId::CarBody:
        break;
    case ObjectId::Kuribo: {
        const auto *goomba = static_cast<const ObjectKuribo *>(obj);
        out[15] = goomba->walkingRight() ? 1.0f : 0.0f;
        out[16] = goomba->animationFrame();
        break;
    }
    case ObjectId::KinokoUd:
    case ObjectId::KinokoBend:
        if (!static_cast<const ObjectKinoko *>(obj)->hasCollision()) {
            return 0;
        }
        break;
    case ObjectId::Pylon:
        out[15] = static_cast<float>(static_cast<const ObjectPylon *>(obj)->animationState());
        break;
    default:
        if (!ReadEditorObjectPose(*obj, out[15], out[16])) {
            return 0;
        }
        break;
    }
    WriteVec(out, obj->pos());
    for (size_t c = 0; c < 3; ++c) {
        for (size_t r = 0; r < 3; ++r) {
            out[3 + c * 3 + r] = mat[r, c];
        }
    }
    WriteVec(out + 12, obj->scale());
    return 1;
}

extern "C" int kinoko_read_camera_state(float *out) {
    if (!out) {
        return 0;
    }

    auto *camera = Render::KartCamera::Instance();
    if (!s_loaded || !camera) {
        return 0;
    }

    memset(out, 0, KINOKO_CAMERA_STATE_FLOATS * sizeof(float));

    const auto &state = camera->forwardCamera();
    WriteVec(&out[0], state.pos());
    WriteVec(&out[3], state.targetPos());
    out[6] = camera->fov();
    WriteVec(&out[7], System::RetroRewind::CameraUp());

    return 1;
}

extern "C" void kinoko_read_kart_visual_state(float *out) {
    if (!out) {
        return;
    }

    memset(out, 0, KINOKO_KART_VISUAL_FLOATS * sizeof(float));
    for (size_t i = 96; i < 100; ++i) {
        out[i] = -1.0f;
    }

    auto *manager = Kart::KartObjectManager::Instance();
    if (!s_loaded || !manager) {
        return;
    }

    auto *kart = manager->object(0);
    const auto &status = kart->status();
    const auto *move = kart->move();
    const auto &stats = kart->param()->stats();
    const bool bike = kart->isBike();

    if (const auto *model = kart->model()) {
        out[0] = model->steering();
    }
    if (move) {
        out[1] = static_cast<float>(move->hopStickX());
        out[2] = static_cast<float>(static_cast<int>(move->driftState()));
        out[5] = move->scale().y;
        out[7] = move->scale().x;
        out[8] = move->scale().z;
    }

    uint32_t flags = 0;
    auto set = [&flags](bool on, uint32_t bit) {
        if (on) {
            flags |= bit;
        }
    };
    using S = Kart::eStatus;
    set(status.onBit(S::Accelerate), KINOKO_VIS_ACCELERATE);
    set(status.onBit(S::Brake), KINOKO_VIS_BRAKE);
    set(status.onBit(S::TouchingGround), KINOKO_VIS_GROUND);
    set(status.onBit(S::DriftManual, S::DriftAuto), KINOKO_VIS_DRIFT);
    set(status.onBit(S::Hop), KINOKO_VIS_HOP);
    set(status.onBit(S::Boost), KINOKO_VIS_BOOST);
    set(status.onBit(S::MushroomBoost), KINOKO_VIS_MUSHROOM);
    set(status.onBit(S::InATrick, S::ZipperTrick), KINOKO_VIS_TRICK);
    set(status.onBit(S::OverZipper), KINOKO_VIS_OVER_ZIPPER);
    set(status.onBit(S::Wheelie), KINOKO_VIS_WHEELIE);
    set(status.onBit(S::InAction), KINOKO_VIS_ACTION);
    set(status.onBit(S::Burnout), KINOKO_VIS_BURNOUT);
    set(status.onBit(S::ChargingSSMT), KINOKO_VIS_SSMT);
    set(status.onBit(S::ChargeStartBoost), KINOKO_VIS_START_CHARGE);
    set(status.onBit(S::WallCollision, S::Wall3Collision), KINOKO_VIS_WALL);
    set(status.onBit(S::InCannon), KINOKO_VIS_CANNON);
    set(status.onBit(S::InRespawn, S::AfterRespawn), KINOKO_VIS_RESPAWN);
    set(bike, KINOKO_VIS_BIKE);
    set(stats.driftType == Kart::KartParam::Stats::DriftType::Inside_Drift_Bike,
            KINOKO_VIS_INSIDE_DRIFT);
    set(stats.body == Kart::KartParam::Stats::Body::Handle_Relative_Bike,
            KINOKO_VIS_HANDLE_RELATIVE);
    set(status.onBit(S::RampBoost, S::ZipperBoost), KINOKO_VIS_ZIPPER_BOOST);
    out[3] = static_cast<float>(flags);

    uint32_t flags2 = 0;
    auto set2 = [&flags2](bool on, uint32_t bit) {
        if (on) {
            flags2 |= bit;
        }
    };
    set2(status.onBit(S::StickLeft), KINOKO_VIS2_STICK_LEFT);
    set2(status.onBit(S::StickRight), KINOKO_VIS2_STICK_RIGHT);
    set2(status.onBit(S::GroundStart), KINOKO_VIS2_GROUND_START);
    set2(status.onBit(S::AirtimeOver20), KINOKO_VIS2_AIRTIME_20);
    set2(status.onBit(S::CollidingOffroad), KINOKO_VIS2_OFFROAD);
    set2(status.onBit(S::JumpPad), KINOKO_VIS2_JUMP_PAD);
    set2(status.onBit(S::BeforeRespawn), KINOKO_VIS2_BEFORE_RESPAWN);
    set2(status.onBit(S::AllWheelsCollision), KINOKO_VIS2_ALL_WHEELS);
    out[9] = static_cast<float>(flags2);

    if (move) {
        out[10] = move->speedRatioCapped();
        out[12] = static_cast<float>(move->mtCharge());
        out[13] = static_cast<float>(move->smtCharge());
    }

    if (const auto *state = kart->state()) {
        out[6] = state->startBoostCharge();
        out[11] = static_cast<float>(state->airtime());
    }

    u16 tireCount = kart->tireCount();
    if (tireCount > 4) {
        tireCount = 4;
    }
    out[4] = static_cast<float>(tireCount);

    const auto &bsp = kart->bsp();
    const bool threeWheel = stats.body == Kart::KartParam::Stats::Body::Three_Wheel_Kart;
    for (u16 i = 0; i < tireCount; ++i) {
        float *t = &out[16 + i * 20];
        const EGG::Matrix34f mat = kart->body()->wheelMatrix(i);
        for (size_t r = 0; r < 3; ++r) {
            for (size_t c = 0; c < 4; ++c) {
                t[r * 4 + c] = mat[r, c];
            }
        }

        auto *wheel = kart->tirePhysics(i);
        if (!wheel) {
            continue;
        }
        WriteVec(&t[12], wheel->pos());
        t[15] = wheel->effectiveRadius();
        const u16 bspIdx = wheel->bspWheelIdx();
        t[16] = bspIdx < bsp.wheels.size() ? bsp.wheels[bspIdx].wheelRadius : 0.0f;
        t[17] = static_cast<float>(bspIdx);
        // KartObject::createTires skips slot 0 on the three-wheel chassis.
        t[18] = static_cast<float>(bike ? i : (threeWheel ? i + 1 : i));
        t[19] = wheel->suspTravel();

        const auto &col = kart->collisionData(i);
        if (col.bFloor && col.closestFloorFlags != 0) {
            const uint32_t type = static_cast<uint32_t>(__builtin_ctz(col.closestFloorFlags));
            out[96 + i] = static_cast<float>(type | ((col.closestFloorSettings & 0x7) << 5));
        }
    }
}

extern "C" int kinoko_restart(void) {
    if (!s_loaded || !s_sceneMgr) {
        return KINOKO_ERR_NOT_LOADED;
    }

    if (auto *scene = s_sceneMgr->currentScene()) {
        scene->heap()->enableAllocation();
    }

    // A full scene rebuild is the only reliable reset: `reinitCurrentScene()` keeps the root
    // scene's singletons alive but leaves the race heap in a state that has already been
    // allocation-locked, and re-running `configure()` on it panics.
    s_sceneMgr->changeScene(static_cast<int>(Host::SceneId::Root));

    s_frame = 0;
    PushInputs();
    return KINOKO_OK;
}

extern "C" void kinoko_shutdown(void) {
    TearDown();
}

extern "C" size_t kinoko_heap_size(void) {
    return s_memorySpaceSize;
}
