#include "ItemRoute.hh"

#include "game/system/CourseMap.hh"
#include "game/system/RaceManager.hh"
#include "game/system/ResourceManager.hh"
#include "game/system/RetroRewind.hh"

#include <algorithm>
#include <egg/util/Stream.hh>

namespace Kinoko::Item {
namespace {
using Vec = EGG::Vector3f;

struct Point {
    Vec position;
    int group = -1;
};

struct Group {
    int start, end;
    std::array<u8, 6> next;
    u16 rule;
};

std::array<Point, 256> points;
std::array<Group, 256> groups;
int pointCount, groupCount;
bool conditional;

int recordCount(std::span<const u8> data, size_t stride) {
    if (data.size() < 8) return 0;
    EGG::RamStream stream(data.data(), data.size());
    stream.skip(4);
    const auto count = stream.read_u16();
    return count <= 256 && data.size() >= 8 + count * stride ? count : 0;
}

bool disabled(int group) {
    if (!conditional || group < 0) return false;
    const auto rule = groups[group].rule;
    if (!(rule & 0x1fe)) return false;
    const auto *stage = System::CourseMap::Instance()->getStageInfo();
    const int laps = stage ? std::min<int>(stage->lapCount(), 8) : 0;
    int lap = std::max(0, System::RaceManager::Instance()->player().currentLap() - 1);
    lap = laps ? lap % laps : std::min(7, lap);
    const bool set = (rule & (2 << lap)) != 0;
    return (rule & 0x200) ? !set : set;
}

int nextPoint(int point, const Vec &forward) {
    const auto &p = points[point];
    if (p.group < 0) return point + 1 < pointCount ? point + 1 : -1;
    const auto &g = groups[p.group];
    if (point + 1 < g.end) return point + 1;
    int best = -1, fallback = -1;
    f32 alignment = -2.0f;
    for (const int index : g.next) {
        if (index == 255 || index >= groupCount) continue;
        const auto &candidate = groups[index];
        if (candidate.start >= candidate.end) continue;
        if (fallback < 0) fallback = candidate.start;
        if (disabled(index)) continue;
        Vec dir = points[candidate.start].position - p.position;
        dir.normalise();
        if (dir.dot(forward) > alignment) {
            best = candidate.start;
            alignment = dir.dot(forward);
        }
    }
    // keep the first link if every branch was filtered out.
    return best >= 0 ? best : fallback;
}
}

void InitItemRoutes(std::span<const u8> itpt, std::span<const u8> itph) {
    pointCount = recordCount(itpt, 20);
    groupCount = recordCount(itph, 16);
    if (!pointCount) return;

    conditional = System::RetroRewind::Enabled() && System::ResourceManager::Instance()->getFile(
            "enable.rgrp", nullptr, System::ArchiveId::Course);
    EGG::RamStream pt(itpt.data(), itpt.size());
    for (int i = 0; i < pointCount; ++i) {
        pt.jump(8 + i * 20);
        points[i].position.read(pt);
        points[i].group = -1;
    }

    EGG::RamStream ph(itph.data(), itph.size());
    for (int i = 0; i < groupCount; ++i) {
        ph.jump(8 + i * 16);
        auto &g = groups[i];
        g.start = ph.read_u8();
        g.end = std::min(pointCount, g.start + ph.read_u8());
        ph.skip(6);
        for (auto &link : g.next) link = ph.read_u8();
        g.rule = ph.read_u16();
        for (int j = g.start; j < g.end; ++j) points[j].group = i;
    }
}

void SteerShell(int &target, const Vec &position, const Vec &up, Vec &forward) {
    if (!pointCount) return;
    if (target < 0) {
        f32 best = 12000.0f * 12000.0f;
        for (int i = 0; i < pointCount; ++i) {
            const auto delta = points[i].position - position;
            const auto distance = delta.squaredLength();
            if (distance < best && delta.dot(forward) > 0 && !disabled(points[i].group)) {
                target = i;
                best = distance;
            }
        }
    }
    for (int i = 0; target >= 0 && i < pointCount; ++i) {
        Vec dir = (points[target].position - position).rej(up);
        if (dir.normalise() > 350 && dir.dot(forward) > -0.75f) {
            forward += (dir - forward) * 0.18f;
            forward.normalise();
            return;
        }
        target = nextPoint(target, forward);
    }
}

}
