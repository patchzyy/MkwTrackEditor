#include "RetroRewind.hh"
#include "game/system/CourseMap.hh"

#include <algorithm>
#include <cmath>

namespace Kinoko::System::RetroRewind {
namespace {
using Vec = EGG::Vector3f;
using Quat = EGG::Quatf;

constexpr u8 AREA_TYPE = 71;
constexpr u8 PATH = 5;
constexpr u8 RESET_ON_EXIT = 1;
constexpr u8 CAMERA_WORLD_UP = 2;

struct Sample {
    Vec up = Vec::ey;
    f32 strength = 1;
    f32 distance = 0;
    bool inside = false;
};

struct Field {
    Vec pos, radius;
    Quat rotation;
    int id, next;
    u8 mode, shape, flags, priority;
    u16 duration;
    f32 strength;

    Vec forward() const {
        return rotation.rotateVector(Vec::ez);
    }

    Sample sample(const Vec &point) const {
        const auto up = rotation.rotateVector(Vec::ey);
        const auto delta = point - (pos + up * radius.y);
        const auto local = rotation.rotateVectorInv(delta);
        const f32 x = local.x / radius.x;
        const f32 y = local.y / radius.y;
        const f32 z = local.z / radius.z;
        Sample hit{up, strength};
        if (shape == 2) {
            hit.inside = x * x + y * y + z * z <= 1;
        } else if (shape == 1) {
            hit.inside = std::abs(y) <= 1 && x * x + z * z <= 1;
        } else {
            hit.inside = std::abs(y) <= 1 && std::abs(x) <= 1 && std::abs(z) <= 1;
        }
        if (mode >= 1 && mode <= 4) {
            Vec axis = mode < 3 ? delta : (point - pos).rej(up);
            if (axis.normalise() > 0) hit.up = mode == 2 || mode == 4 ? -axis : axis;
        }
        return hit;
    }
};

struct Segment {
    Field start, end;
    Vec enter, leave;

    void init(const Field &a, const Field &b) {
        start = a;
        end = b;
        if (a.rotation.dot(b.rotation) < 0) end.rotation *= -1;
        const Vec chord = b.pos - a.pos;
        enter = a.forward();
        leave = b.forward();
        if (enter.dot(chord) < 0) enter = -enter;
        if (leave.dot(chord) < 0) leave = -leave;
        const f32 cosHalf = std::sqrt((1 + std::clamp(enter.dot(leave), -1.0f, 1.0f)) * 0.5f);
        const f32 size = chord.length() * 2 / (1 + cosHalf);
        enter *= size;
        leave *= size;
    }

    Vec center(f32 t) const {
        const f32 s = 1 - t;
        return start.pos * ((1 + 2 * t) * s * s) + enter * (t * s * s) +
                end.pos * ((1 + 2 * s) * t * t) - leave * (s * t * t);
    }

    Quat orientation(f32 t) const {
        Quat rotation = start.rotation * (1 - t) + end.rotation * t;
        rotation.normalise();
        return rotation;
    }

    Sample sample(const Vec &point) const {
        const f32 first = (point - start.pos).dot(start.forward());
        const f32 last = (point - end.pos).dot(end.forward());
        bool between = true;
        f32 t;
        if (first == 0 || last == 0) {
            t = first == 0 ? 0 : 1;
        } else if ((first > 0) == (last > 0)) {
            t = std::abs(first) <= std::abs(last) ? 0 : 1;
            between = false;
        } else {
            f32 lo = 0, hi = 1;
            for (int i = 0; i < 14; ++i) {
                const f32 mid = (lo + hi) / 2;
                const f32 side = (point - center(mid)).dot(orientation(mid).rotateVector(Vec::ez));
                if ((side > 0) == (first > 0)) lo = mid;
                else hi = mid;
            }
            t = (lo + hi) / 2;
        }
        const Vec delta = point - center(t);
        const Quat q = orientation(t);
        const Vec up = q.rotateVector(Vec::ey);
        const Vec radius = start.radius + (end.radius - start.radius) * t;
        const f32 height = delta.dot(up);
        const f32 width = std::abs(delta.dot(q.rotateVector(Vec::ex)));
        return {up, start.strength + (end.strength - start.strength) * t,
                (delta - up * radius.y).squaredLength() + (between ? 0 : 1.0e12f),
                between && width <= radius.x && height >= 0 && height <= 2 * radius.y};
    }
};

struct Tracker {
    Vec up = Vec::ey, camera = Vec::ey, previous = Vec::zero, guide = Vec::ey;
    Vec from = Vec::ey, fromCamera = Vec::ey;
    f32 strength = 1, fromStrength = 1;
    int field = -1;
    u8 flags = 0, priority = 0;
    u16 elapsed = 0, duration = 0, cameraDuration = 0, outside = 0;
    bool tracking = false, realign = false;
};

Tracker kart;
bool enabled = false;
std::array<Field, 64> volumes;
std::array<Segment, 64> paths;
size_t volumeCount = 0, pathCount = 0;

void buildFields(const CourseMap &map) {
    if (map.version() <= 2200) return;
    std::array<Field, 64> gates;
    size_t count = 0;
    std::array<int, 256> indices;
    indices.fill(-1);
    for (u16 i = 0; i < map.getAreaCount(); ++i) {
        const auto *area = map.getArea(i);
        if (!area || area->raw().type != AREA_TYPE) continue;
        const auto &raw = area->raw();
        const auto radius = area->scale().abs() * 5000.0f;
        const u8 mode = static_cast<u8>(raw.railId);
        if (!(radius.x > 0 && radius.y > 0 && (mode == PATH || radius.z > 0))) continue;
        const u8 shape = raw._2d[0];
        const u16 strength = static_cast<u16>(area->param(0));
        const u16 duration = static_cast<u16>(area->param(1));
        Quat rotation = Quat::FromRPY(area->rotation() * DEG2RAD);
        rotation.normalise();
        Field field{area->position(), radius, rotation, i, -1, mode, shape, raw._2d[2],
                area->priority(), std::min<u16>(duration ? duration : 10, 600),
                strength ? std::min(10.0f, strength / 1300.0f) : 1.0f};
        if (mode == PATH) {
            if (count < gates.size() && i < indices.size()) {
                indices[i] = static_cast<int>(count);
                gates[count++] = field;
            }
        } else if (volumeCount < volumes.size()) {
            if (shape > 2) field.shape = raw.shape == 1 ? 1 : 0;
            volumes[volumeCount++] = field;
        }
    }

    // a connected path has one identity and one set of exit/camera flags.
    std::array<Vec, 64> directions;
    directions.fill(Vec::zero);
    for (size_t i = 0; i < count; ++i) {
        auto &a = gates[i];
        const int next = indices[a.shape];
        if (next < 0 || next == static_cast<int>(i)) continue;
        a.next = next;
        Vec d = gates[next].pos - a.pos;
        if (d.normalise() > 0) {
            directions[i] += d;
            directions[next] += d;
        }
    }
    for (size_t pass = 0; pass < count; ++pass) {
        bool changed = false;
        for (size_t i = 0; i < count; ++i) {
            auto &a = gates[i];
            if (a.next < 0) continue;
            auto &b = gates[a.next];
            if (a.id == b.id && a.flags == b.flags) continue;
            a.id = b.id = std::min(a.id, b.id);
            a.flags = b.flags = a.flags | b.flags;
            changed = true;
        }
        if (!changed) break;
    }
    for (size_t i = 0; i < count; ++i) {
        if (gates[i].forward().dot(directions[i]) < 0) gates[i].rotation *= Quat(0, Vec::ey);
    }
    for (size_t i = 0; i < count && volumeCount + pathCount < 64; ++i) {
        if (gates[i].next >= 0) paths[pathCount++].init(gates[i], gates[gates[i].next]);
    }
}

struct Selection {
    const Field *field = nullptr;
    Sample sample;
};

Selection selectField(const Vec &point, int previous, bool hold) {
    Selection best;
    Selection closest;
    auto visit = [&](const Field &field, const auto &zone) {
        const bool current = field.id == previous;
        const bool eligible = !best.field || field.priority > best.field->priority ||
                (field.priority == best.field->priority && current && best.field->id != previous);
        if (!eligible && !(hold && current)) return;
        const Sample hit = zone.sample(point);
        if (hit.inside && eligible) best = {&field, hit};
        if (hold && current && (!closest.field || hit.distance < closest.sample.distance)) {
            closest = {&field, hit};
        }
    };
    for (size_t i = 0; i < volumeCount; ++i) visit(volumes[i], volumes[i]);
    for (size_t i = 0; i < pathCount; ++i) visit(paths[i].start, paths[i]);
    if (closest.field && (!best.field ||
            (best.field->id != previous && best.field->priority <= kart.priority))) {
        closest.sample.inside = false;
        return closest;
    }
    return best;
}

f32 ease(u16 duration) {
    if (kart.elapsed >= duration) return 1;
    const f32 t = static_cast<f32>(kart.elapsed) / duration;
    return t * t * (3 - 2 * t);
}
}

void SetEnabled(bool value) {
    enabled = value;
}

bool Enabled() {
    return enabled;
}

void Init(const CourseMap &map, std::span<const u8> ckpt) {
    kart = Tracker{};
    volumeCount = pathCount = 0;
    InitGates(map, ckpt);
    if (enabled) buildFields(map);
}

const Vec &Up() {
    return kart.up;
}

const Vec &CameraUp() {
    return kart.camera;
}

bool SampleUp(const Vec &pos, Vec &up) {
    const auto result = selectField(pos, -1, false);
    up = result.sample.up;
    return result.field != nullptr;
}

bool Tracking() {
    return kart.tracking;
}

bool Custom() {
    return kart.strength != 1 || kart.up != Vec::ey;
}

bool FellOut() {
    return kart.outside > 90;
}

bool Realigning() {
    return kart.realign;
}

f32 Strength() {
    return kart.strength;
}

Vec Turn(const Vec &from, const Vec &to, f32 progress, const Vec &guide, const Vec &right) {
    if (progress >= 1) return to;
    const f32 cosine = std::clamp(from.dot(to), -1.0f, 1.0f);
    Vec axis = from.cross(to);
    const f32 sine = axis.normalise();
    Vec via = guide.rej(from);
    f32 angle = std::atan2(sine, cosine);
    if (sine == 0) {
        if (cosine >= 0) return to;
        axis = from.cross(via);
        if (!axis.normalise()) {
            axis = right.rej(from);
            if (!axis.normalise()) {
                axis = (std::abs(from.x) < 0.9f ? Vec::ex : Vec::ez).rej(from);
                axis.normalise();
            }
        }
    } else if (cosine < -0.9f && via.normalise() > 0 && axis.cross(from).dot(via) < 0) {
        angle = 2 * F_PI - angle;
        axis = -axis;
    }
    const f32 half = angle * progress / 2;
    return Quat(std::cos(half), axis * std::sin(half)).rotateVector(from);
}

void Update(const Vec &pos, const Quat &rotation, bool grounded, bool respawning) {
    if (!volumeCount && !pathCount && !HasGates()) return;
    const bool snap = !kart.tracking || respawning || (pos - kart.previous).squaredLength() > 2500 * 2500;
    kart.previous = pos;
    kart.tracking = true;
    const bool hold = !snap && !grounded && kart.field >= 0 && !(kart.flags & RESET_ON_EXIT);
    const auto [field, sample] = selectField(pos, kart.field, hold);
    const int next = field ? field->id : -1;
    kart.outside = field && !sample.inside ? std::min(65535, kart.outside + 1) : 0;
    if (snap || grounded) kart.realign = false;
    if (snap) {
        kart.duration = kart.cameraDuration = 0;
    } else if (next != kart.field) {
        if (!grounded) kart.realign = true;
        kart.guide = rotation.rotateVector(Vec::ey);
        kart.from = kart.up;
        kart.fromStrength = kart.strength;
        kart.fromCamera = kart.camera;
        kart.elapsed = 0;
        kart.duration = field ? field->duration : 10;
        if (!field) {
            for (size_t i = 0; i < volumeCount; ++i) {
                if (volumes[i].id == kart.field) kart.duration = volumes[i].duration;
            }
            for (size_t i = 0; i < pathCount; ++i) {
                if (paths[i].start.id == kart.field) {
                    kart.duration = paths[i].start.duration;
                    break;
                }
            }
        }
        kart.cameraDuration = std::max<u16>(kart.duration, 30);
    }
    kart.field = next;
    kart.flags = field ? field->flags : 0;
    kart.priority = field ? field->priority : 0;
    if (kart.elapsed < kart.cameraDuration) ++kart.elapsed;
    const f32 t = ease(kart.duration);
    const Vec right = rotation.rotateVector(Vec::ex);
    kart.up = Turn(kart.from, sample.up, t, kart.guide, right);
    kart.strength = t == 1 ? sample.strength : kart.fromStrength + (sample.strength - kart.fromStrength) * t;
    const Vec &camera = (kart.flags & CAMERA_WORLD_UP) ? Vec::ey : sample.up;
    kart.camera = Turn(kart.fromCamera, camera, ease(kart.cameraDuration), kart.guide, right);
}

}
