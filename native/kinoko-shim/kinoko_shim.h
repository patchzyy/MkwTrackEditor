// C API exported from the Kinoko WASM build.
//
// This header documents the ABI that `src/lib/playtest/kinokoRuntime.ts` talks to. It is not
// compiled into the TypeScript build; it exists so the shim's two translation units agree and
// so the layouts have one authoritative definition.
//
// Buffer layouts (all indices are element indices, not byte offsets):
//
//   kinoko_read_kart_state(float out[KINOKO_KART_STATE_FLOATS])
//     [0..2]   position x, y, z                (game units)
//     [3..6]   fullRot quaternion x, y, z, w
//     [7..10]  mainRot quaternion x, y, z, w
//     [11]     speed                           (units per frame)
//     [12..14] velocity x, y, z
//     [15]     wheel count (2 for bikes, 4 for karts)
//     [16..27] wheel positions, 4 * (x, y, z); entries past the wheel count are zero
//     [28]     airborne  (0 or 1)
//     [29]     drifting  (0 or 1)
//     [30]     boosting  (0 or 1)
//     [31]     mini-turbo kind: 0 none, 1 stand-still charging, 2 stand-still charged,
//              3 drift MT charging, 4 drift MT charged (blue), 5 drift SMT charged (orange)
//     [32]     mini-turbo charge, 0..1 (progress towards the next level; 1 when charged)
//     [33]     mushrooms left in the item slot (time trials start with 3; 0 when empty)
//     [34..36] local up vector
//     [37..40] held item, count, active item, remaining frames
//     [41]     number of live item hazards (0..16)
//     [42..]   id, position xyz, velocity xyz, lifetime, explosion flag per hazard
//
//   kinoko_read_race_state(int32_t outInts[KINOKO_RACE_STATE_INTS],
//                          float outFloats[KINOKO_RACE_STATE_FLOATS])
//     ints  [0] stage, using Kinoko's RaceManager::Stage numbering
//               (0 Intro, 1 Countdown, 2 Race, 3 FinishLocal, 4 FinishGlobal)
//           [1] frames stepped since load/restart
//           [2] current lap, 1-based and clamped to >= 1
//           [3] lap count from the KMP STGI section, or 0 when the course has no STGI
//           [4] current checkpoint index
//           [5] respawn (JGPT) index the player would be sent to
//           [6] number of valid lap splits in floats[2..10]
//           [7] reserved
//     floats[0] race timer in milliseconds
//           [1] lap completion, 0..1
//           [2..10] lap splits in milliseconds
//           [11] race completion
//
//   kinoko_read_camera_state(float out[KINOKO_CAMERA_STATE_FLOATS])
//     [0..2] camera position x, y, z
//     [3..5] camera target x, y, z
//     [6]    vertical FOV in degrees
//     [7..9] camera up vector
//
//   kinoko_read_kart_visual_state(float out[KINOKO_KART_VISUAL_FLOATS])
//     Presentation-only values for the animated kart/driver model. Nothing here feeds physics.
//     [0]  smoothed steering, -1..1, + is right (Render::KartModel's steering envelope, the value
//          the game scrubs the driver's drive/drift clips with)
//     [1]  hop stick X: +1 drift to the left, -1 to the right, 0 neutral (KartMove::hopStickX)
//     [2]  drift state: 0 none, 1 charging MT, 2 MT charged (blue), 3 SMT charged (orange)
//     [3]  status bits, KINOKO_VIS_* below (all < 2^24, so exact in a float)
//     [4]  tire count (2 bikes, 3 Blue Falcon, 4 karts)
//     [5]  kart scale, y component (KartMove::scale; 1 unless shrunk/crushed)
//     [6]  start boost charge, 0..1 (KartState::startBoostCharge)
//     [7]  kart scale, x component
//     [8]  kart scale, z component
//     [9]  more status bits, KINOKO_VIS2_* below
//     [10] speed ratio, capped to 0..1 (KartMove::speedRatioCapped)
//     [11] frames airborne (KartState::airtime)
//     [12] mini-turbo charge (KartMove::mtCharge, raw frames)
//     [13] super mini-turbo charge (KartMove::smtCharge, raw frames)
//     [14..15] reserved
//     [16 + 20*i ...] tire i (i < 4; zero past the tire count):
//          [0..11]  KartBody::wheelMatrix(i), row-major 3x4 (rotation | translation). For karts
//                   this is the body pose; for bikes the front one includes the handlebar turn.
//          [12..14] tire centre after suspension travel (WheelPhysics::pos)
//          [15]     effective radius (shrinks when sinking into offroad)
//          [16]     BSP rest radius of that wheel
//          [17]     BSP wheel index (0 front)
//          [18]     model slot: bikes 0 front / 1 rear; karts 0 front-left, 1 front-right,
//                   2 rear-left, 3 rear-right (odd slots are the X-mirrored side)
//          [19]     suspension travel
//     [96 + i] floor under tire i: KCL attribute type | variant << 5 (the closest floor flag the
//          tire's hitbox touched this frame), or -1 when the tire touches no floor

#ifndef KINOKO_SHIM_H
#define KINOKO_SHIM_H

#include <stddef.h>
#include <stdint.h>

#define KINOKO_KART_STATE_FLOATS (42 + 16 * 9)
#define KINOKO_RACE_STATE_INTS 8
#define KINOKO_RACE_STATE_FLOATS 12
#define KINOKO_CAMERA_STATE_FLOATS 10
#define KINOKO_KART_VISUAL_FLOATS 104

// Status bits in kinoko_read_kart_visual_state()[3].
#define KINOKO_VIS_ACCELERATE (1u << 0)
#define KINOKO_VIS_BRAKE (1u << 1)
#define KINOKO_VIS_GROUND (1u << 2)       // TouchingGround
#define KINOKO_VIS_DRIFT (1u << 3)        // DriftManual | DriftAuto
#define KINOKO_VIS_HOP (1u << 4)
#define KINOKO_VIS_BOOST (1u << 5)        // Boost (mini-turbo, trick, start boost)
#define KINOKO_VIS_MUSHROOM (1u << 6)     // MushroomBoost
#define KINOKO_VIS_TRICK (1u << 7)        // InATrick | ZipperTrick
#define KINOKO_VIS_OVER_ZIPPER (1u << 8)
#define KINOKO_VIS_WHEELIE (1u << 9)
#define KINOKO_VIS_ACTION (1u << 10)      // InAction (spin-outs, hits)
#define KINOKO_VIS_BURNOUT (1u << 11)
#define KINOKO_VIS_SSMT (1u << 12)        // ChargingSSMT
#define KINOKO_VIS_START_CHARGE (1u << 13) // ChargeStartBoost
#define KINOKO_VIS_WALL (1u << 14)        // WallCollision | Wall3Collision
#define KINOKO_VIS_CANNON (1u << 15)      // InCannon
#define KINOKO_VIS_RESPAWN (1u << 16)     // InRespawn | AfterRespawn
#define KINOKO_VIS_BIKE (1u << 17)
#define KINOKO_VIS_INSIDE_DRIFT (1u << 18)
#define KINOKO_VIS_HANDLE_RELATIVE (1u << 19) // Body::Handle_Relative_Bike
#define KINOKO_VIS_ZIPPER_BOOST (1u << 20) // RampBoost | ZipperBoost

// Status bits in kinoko_read_kart_visual_state()[9].
#define KINOKO_VIS2_STICK_LEFT (1u << 0)
#define KINOKO_VIS2_STICK_RIGHT (1u << 1)
#define KINOKO_VIS2_GROUND_START (1u << 2)   // first frame back on the ground
#define KINOKO_VIS2_AIRTIME_20 (1u << 3)     // AirtimeOver20
#define KINOKO_VIS2_OFFROAD (1u << 4)        // CollidingOffroad
#define KINOKO_VIS2_JUMP_PAD (1u << 5)
#define KINOKO_VIS2_BEFORE_RESPAWN (1u << 6)
#define KINOKO_VIS2_ALL_WHEELS (1u << 7)     // AllWheelsCollision

// Status codes returned by kinoko_load_course / kinoko_restart.
#define KINOKO_OK 0
#define KINOKO_ERR_ALREADY_LOADED 1
#define KINOKO_ERR_MISSING_FILE 2
#define KINOKO_ERR_OUT_OF_MEMORY 3
#define KINOKO_ERR_NOT_LOADED 4
#define KINOKO_ERR_BAD_ARGUMENT 5

#ifdef __cplusplus
extern "C" {
#endif

/// Registers an in-memory file. `path` is matched the way Kinoko asks for it, with any leading
/// '/' ignored (so "Race/Common.szs" and "/Race/Common.szs" are the same key). The bytes are
/// copied, so the caller may free `data` afterwards. Re-registering a path replaces it.
/// Returns 0 on success.
int kinoko_provide_file(const char *path, const uint8_t *data, size_t size);

/// Drops every registered file. Does not touch a loaded race.
void kinoko_clear_files(void);

/// Boots the engine on the course registered as "Race/Course/beginner_course.szs" with a single
/// local player. Returns one of the KINOKO_* status codes. Traps (via Kinoko's PANIC) if the
/// archive is not a simulable course; the caller is expected to catch that.
int kinoko_load_course(int character, int vehicle, int driftIsAuto, int retroRewind,
        int customStart, float x, float y, float z, float yaw);
void kinoko_collect_item_box(int setting);

/// Replaces the controller state used by subsequent kinoko_step() calls.
/// bits 0..3 are held game buttons, bit 4 requests a refill on the next step only.
/// `stickXRaw` / `stickYRaw` are 7-centered raw stick values in 0..14.
/// `trick` is 0 none, 1 up, 2 down, 3 left, 4 right.
void kinoko_set_inputs(uint16_t buttons, uint8_t stickXRaw, uint8_t stickYRaw, int trick);

/// When non-zero, the player's item slot is topped back up to three mushrooms after every frame.
/// Survives kinoko_restart(); reset by nothing but another call.
void kinoko_set_infinite_items(int enabled);

/// Simulates one 60 Hz frame.
void kinoko_step(void);

/// Number of frames stepped since the last load/restart.
int32_t kinoko_frame(void);

void kinoko_read_kart_state(float *out);
void kinoko_read_race_state(int32_t *outInts, float *outFloats);
/// Returns 1 when the camera was readable, 0 otherwise (in which case `out` is left untouched).
int kinoko_read_camera_state(float *out);

/// Returns contact flags and writes the separation vector and floor normal to out[0..5].
uint32_t kinoko_probe_floor(float x, float y, float z, float radius, uint32_t mask, int cached, float *out);

/// Writes position, three basis columns, scale, animation state and frame to out[0..16].
int kinoko_read_object_pose(uint32_t index, uint32_t id, float *out);
int kinoko_object_active(uint32_t index);

/// Presentation state for the animated kart model (steering envelope, drift side, status bits,
/// per-tire frames). Zero-filled when nothing is loaded. See the layout at the top of this file.
void kinoko_read_kart_visual_state(float *out);

/// Restarts the race on the same course with the same player options.
int kinoko_restart(void);

/// Tears the race down and releases the engine's memory space. Registered files are kept, so a
/// later kinoko_load_course() works without re-providing them.
void kinoko_shutdown(void);

/// Total bytes of the engine memory space, or 0 when nothing is loaded. Diagnostics only.
size_t kinoko_heap_size(void);

#ifdef __cplusplus
}
#endif

#endif // KINOKO_SHIM_H
