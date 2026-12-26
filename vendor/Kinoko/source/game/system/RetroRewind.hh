#pragma once

#include "game/system/map/MapdataCheckPoint.hh"

#include <egg/math/Quat.hh>
#include <span>

namespace Kinoko::System {
class CourseMap;
namespace RetroRewind {

void SetEnabled(bool enabled);
bool Enabled();
void Init(const CourseMap &map, std::span<const u8> ckpt);
void InitGates(const CourseMap &map, std::span<const u8> ckpt);
bool HasGates();
const EGG::Vector3f *GateNormal(u16 index);
f32 GateDistance(u16 index, const EGG::Vector3f &position);
MapdataCheckPoint::SectorOccupancy CheckSector(const MapdataCheckPoint &cp,
        const EGG::Vector3f &pos, f32 &ratio);

void Update(const EGG::Vector3f &pos, const EGG::Quatf &rotation, bool grounded, bool respawning);
const EGG::Vector3f &Up();
const EGG::Vector3f &CameraUp();
f32 Strength();
bool Tracking();
bool Custom();
bool FellOut();
bool Realigning();
bool SampleUp(const EGG::Vector3f &pos, EGG::Vector3f &up);
EGG::Vector3f Turn(const EGG::Vector3f &from, const EGG::Vector3f &to, f32 progress,
        const EGG::Vector3f &guide, const EGG::Vector3f &right);

inline f32 Height(const EGG::Vector3f &v) {
    return Custom() ? v.dot(Up()) : v.y;
}

inline void SetHeight(EGG::Vector3f &v, f32 height) {
    if (Custom()) {
        v += Up() * (height - v.dot(Up()));
    } else {
        v.y = height;
    }
}

}
}
