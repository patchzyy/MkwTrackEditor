#include "RetroRewind.hh"
#include "game/system/CourseMap.hh"

#include <egg/util/Stream.hh>

#include <algorithm>
#include <cmath>

namespace Kinoko::System::RetroRewind {

namespace {
using Vec = EGG::Vector3f;
using Occupancy = MapdataCheckPoint::SectorOccupancy;

struct Gate {
    Vec left, right, up, normal;
    f32 above, below;
    bool valid;

    Vec center() const {
        return (left + right) * 0.5f;
    }
};

std::array<Gate, 256> gates;
size_t count = 0;

Vec unit(Vec v, const Vec &fallback) {
    const auto a = v.abs();
    const f32 largest = std::max({a.x, a.y, a.z});
    if (largest > 0) {
        v /= largest;
        if (v.normalise() > 0) return v;
    }
    return fallback;
}

Vec mix(const Vec &a, const Vec &b, f32 t) {
    return a + (b - a) * t;
}

f32 limit(f32 a, f32 b, f32 t) {
    if (a > 0 && b > 0) return a * (1 - t) + b * t;
    return t < 0.5f ? a : b;
}

struct Link {
    const Gate &a;
    const Gate &b;
    const Vec &pos;

    f32 side(f32 t) const {
        const auto left = mix(a.left, b.left, t);
        const auto right = mix(a.right, b.right, t);
        return (pos - (left + right) * 0.5f).dot((right - left).cross(mix(a.up, b.up, t)));
    }

    bool inside(f32 ratio) const {
        const f32 fallback = std::clamp(ratio, 0.0f, 1.0f);
        const auto up = unit(mix(a.up, b.up, fallback), a.up);
        if ((b.left - a.left).cross(up).dot(pos - a.left) < 0 ||
                (b.right - a.right).cross(up).dot(pos - a.right) > 0) {
            return false;
        }

        // a twisting road can cross the same point three times. split at the cubic's turns.
        const f32 f0 = side(0), f1 = side(1.0f / 3), f2 = side(2.0f / 3), f3 = side(1);
        const f32 d2 = f2 - 2 * f1 + f0;
        const f32 d3 = f3 - 3 * f2 + 3 * f1 - f0;
        const f32 qa = d3 / 2, qb = d2 - d3, qc = f1 - f0 - d2 / 2 + d3 / 3;
        std::array<f32, 4> cuts{0, 1};
        size_t n = 2;
        auto cut = [&](f32 s) {
            if (s > 0 && s < 3) cuts[n++] = s / 3;
        };
        if (qa != 0) {
            const f32 disc = qb * qb - 4 * qa * qc;
            if (disc >= 0) {
                const f32 root = std::sqrt(disc);
                cut((-qb - root) / (2 * qa));
                cut((-qb + root) / (2 * qa));
            }
        } else if (qb != 0) {
            cut(-qc / qb);
        }
        std::sort(cuts.begin(), cuts.begin() + n);
        f32 best = -1;
        bool accepted = false;
        auto consider = [&](f32 t) {
            const Vec roadUp = unit(mix(a.up, b.up, t), a.up);
            const Vec left = mix(a.left, b.left, t);
            const Vec across = mix(a.right, b.right, t) - left;
            const Vec flat = across.rej(roadUp);
            const f32 width = flat.squaredLength();
            const Vec d = pos - left;
            const f32 s = width > 0 ? std::clamp(d.rej(roadUp).dot(flat) / width, 0.0f, 1.0f) : 0.5f;
            const Vec offset = d - across * s;
            const f32 distance = offset.squaredLength();
            if (best >= 0 && distance >= best) return;
            best = distance;
            const f32 height = roadUp.dot(offset);
            const f32 above = limit(a.above, b.above, t);
            const f32 below = limit(a.below, b.below, t);
            accepted = (above <= 0 || height <= above) && (below <= 0 || height >= -below) &&
                    (!Tracking() || roadUp.dot(Up()) >= 0);
        };
        for (size_t i = 1; i < n; ++i) {
            f32 lo = cuts[i - 1], hi = cuts[i];
            const f32 l = side(lo), h = side(hi);
            if (l == 0) consider(lo);
            if (h == 0) consider(hi);
            if (l == 0 || h == 0 || (l < 0) == (h < 0)) continue;
            for (int j = 0; j < 16; ++j) {
                const f32 mid = (lo + hi) / 2;
                const f32 distance = side(mid);
                if (distance == 0) {
                    hi = lo = mid;
                    break;
                }
                if ((distance < 0) == (l < 0)) lo = mid;
                else hi = mid;
            }
            consider((lo + hi) / 2);
        }
        if (best < 0) consider(fallback);
        return accepted;
    }
};
}

void InitGates(const CourseMap &map, std::span<const u8> data) {
    count = 0;
    const u16 size = map.getCheckPointCount();
    if (!Enabled() || !size || size > gates.size() || data.size() < 8) return;
    EGG::RamStream stream(data.data(), data.size());
    stream.skip(4);
    if (stream.read_u16() != size || stream.read_u16() != 0x5252) return;
    const size_t trailer = (8 + 21 * size + 3) & ~3u;
    if (data.size() < trailer + 8 + size * 28) return;
    stream.jump(trailer);
    if (stream.read_u32() != 0x434b3344 || stream.read_u16() != 1 || stream.read_u16() != size) return;

    count = size;
    auto read = [&]() {
        const f32 v = stream.read_f32();
        return std::isfinite(v) ? v : 0.0f;
    };
    for (u16 i = 0; i < size; ++i) {
        auto &g = gates[i];
        stream.jump(8 + i * 20);
        g.left = Vec{read(), 0, read()};
        g.right = Vec{read(), 0, read()};
        stream.jump(trailer + 8 + i * 28);
        g.left.y = read();
        g.right.y = read();
        g.up.read(stream);
        g.up = unit(g.up, Vec::ey);
        g.above = std::max(0.0f, read());
        g.below = std::max(0.0f, read());
        const Vec across = g.right - g.left;
        g.normal = unit(g.up.cross(across), Vec::zero);
        if (g.normal.squaredLength() == 0) {
            g.up = Vec::ey;
            g.normal = unit(g.up.cross(across), Vec::zero);
        }
        g.valid = g.normal.squaredLength() > 0;
    }
    for (u16 i = 0; i < size; ++i) {
        auto &g = gates[i];
        const auto *cp = map.getCheckPoint(i);
        const auto *other = cp->nextCount() ? cp->nextPoint(0) :
                cp->prevCount() ? cp->prevPoint(0) : nullptr;
        if (!other || other->id() >= size) continue;
        const Vec delta = gates[other->id()].center() - g.center();
        if (g.normal.dot(cp->nextCount() ? delta : -delta) < 0) {
            std::swap(g.left, g.right);
            g.normal = -g.normal;
        }
    }
}

bool HasGates() {
    return count != 0;
}

const EGG::Vector3f *GateNormal(u16 index) {
    return index < count && gates[index].valid ? &gates[index].normal : nullptr;
}

f32 GateDistance(u16 index, const Vec &position) {
    const auto &g = gates[index];
    return (position - g.left).dot(g.normal);
}

Occupancy CheckSector(const MapdataCheckPoint &cp, const Vec &pos, f32 &ratio) {
    if (!GateNormal(cp.id())) return Occupancy::OutsideSector;
    const f32 start = GateDistance(cp.id(), pos);
    bool between = false;
    for (u16 i = 0; i < cp.nextCount(); ++i) {
        const auto *next = cp.nextPoint(i);
        if (!next || !GateNormal(next->id())) continue;
        const f32 end = GateDistance(next->id(), pos);
        f32 t = start == end ? 0.0f : start / (start - end);
        if (start < 0 && end < 0 && t >= 0) t = -1;
        if (start > 0 && end > 0 && t <= 1) t = 2;
        if (t >= 0 && t <= 1 && (start < 0 || end > 0)) continue;
        const Link link{gates[cp.id()], gates[next->id()], pos};
        if (!link.inside(t)) continue;
        ratio = t;
        if (t >= 0 && t <= 1) return Occupancy::InsideSector;
        between = true;
    }
    return between ? Occupancy::BetweenSides : Occupancy::OutsideSector;
}

}
