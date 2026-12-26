#include "KartItem.hh"

#include "game/field/CollisionDirector.hh"
#include "game/field/ObjectDirector.hh"
#include "game/item/ItemRoute.hh"
#include "game/kart/KartAction.hh"
#include "game/kart/KartMove.hh"
#include "game/system/RetroRewind.hh"

#include <algorithm>
#include <cmath>

namespace Kinoko::Item {
namespace {
using Vec = EGG::Vector3f;
namespace RR = System::RetroRewind;

constexpr f32 BLAST_RADIUS = 600.0f;
constexpr int BLAST_FRAMES = 46;

bool shell(ItemId id) {
    return id == ItemId::GREEN_SHELL || id == ItemId::RED_SHELL;
}

f32 radius(const Hazard &h) {
    if (h.exploding) return BLAST_RADIUS;
    if (h.id == ItemId::BOBOMB) return 65.0f;
    if (h.id == ItemId::BANANA) return 40.0f;
    return 50.0f;
}

Vec direction(const Vec &front, const Vec &up) {
    Vec dir = front.rej(up);
    return dir.normalise() > 0 ? dir : front;
}

bool nearSegment(const Vec &a, const Vec &b, const Vec &point, f32 reach) {
    const Vec ab = b - a;
    const Vec ap = point - a;
    const auto distance = ab.squaredLength();
    const auto t = distance > 0 ? std::clamp(ap.dot(ab) / distance, 0.0f, 1.0f) : 0.0f;
    return (ap - ab * t).squaredLength() <= reach * reach;
}
}

Hazard &KartItem::allocateHazard() {
    Hazard *slot = nullptr;
    for (auto &h : m_hazards) {
        if (h.id == ItemId::NONE) return h;
        if (h.orbit < 0 && (!slot || h.age > slot->age)) slot = &h;
    }
    ASSERT(slot);
    *slot = {};
    return *slot;
}

void KartItem::removeHazard(Hazard &h) {
    if (h.orbit >= 0 && m_inventory.id() == ItemId::TRIPLE_GREEN_SHELL) {
        m_inventory.useItem(1);
    }
    h = {};
}

void KartItem::dropMushroom(const Vec &position) {
    // a drop can come from the collision being processed. don't evict a live projectile.
    for (auto &h : m_hazards) {
        if (h.id != ItemId::NONE) continue;
        h.id = ItemId::MUSHROOM;
        Vec up;
        RR::SampleUp(position, up);
        h.position = position + up * 70;
        h.velocity = up * 16;
        h.life = 600;
        return;
    }
}

void KartItem::launch(Hazard &h, ItemId id) {
    const auto &up = RR::Up();
    const auto front = direction(bodyFront(), up);
    const auto stick = inputs()->currentState().stick.y;
    h = {};
    h.id = id;
    h.backward = id == ItemId::BANANA ? stick < 0.5f : stick < -0.5f;
    const auto dir = h.backward ? -front : front;
    h.position = pos() + dir * 175.0f + up * 35.0f;
    if (shell(id)) {
        h.life = 600;
        h.velocity = dir * (id == ItemId::GREEN_SHELL ? 105.0f : 75.0f);
    } else {
        const f32 speed = std::max(0.0f, move()->speed());
        h.velocity = h.backward ? dir * 5.0f : dir * (speed + 52.0f) + up * 25.0f;
        h.life = id == ItemId::BOBOMB ? 90 : 3600;
    }
}

void KartItem::explode(Hazard &h) {
    h.exploding = true;
    h.life = BLAST_FRAMES;
    h.velocity = Vec::zero;
    Field::ObjectDirector::Instance()->hitItem(h.position, BLAST_RADIUS, true);
}

void KartItem::impact(Hazard &h) {
    if (h.id == ItemId::BOBOMB) {
        if (!h.exploding) explode(h);
    } else {
        removeHazard(h);
    }
}

void KartItem::calcHazards() {
    auto *objects = Field::ObjectDirector::Instance();
    const Vec &up = RR::Up();
    const Vec front = direction(bodyFront(), up);
    const Vec side = up.cross(front);
    const bool vulnerable = status().offBit(Kart::eStatus::InCannon, Kart::eStatus::InRespawn,
            Kart::eStatus::BeforeRespawn, Kart::eStatus::TriggerRespawn);

    for (auto &h : m_hazards) {
        if (h.id == ItemId::NONE) continue;
        ++h.age;
        const Vec previous = h.position;
        if (h.orbit >= 0) {
            const f32 angle = h.age * 0.09f + h.orbit * (2 * F_PI / 3);
            h.position = pos() + (front * std::cos(angle) + side * std::sin(angle)) * 235.0f;
            h.velocity = h.position - previous;
        } else if (--h.life <= 0) {
            if (h.id == ItemId::BOBOMB && !h.exploding) {
                explode(h);
            } else {
                removeHazard(h);
                continue;
            }
        }

        if (!h.exploding && h.orbit < 0) {
            Vec localUp;
            RR::SampleUp(h.position, localUp);
            if (h.id == ItemId::RED_SHELL && !h.backward) {
                auto dir = direction(h.velocity, localUp);
                SteerShell(h.target, h.position, localUp, dir);
                const f32 speed = std::min(130.0f, 75.0f + 2.5f * h.age);
                h.velocity = dir * speed + h.velocity.proj(localUp);
            }
            h.velocity -= localUp * (shell(h.id) ? 4.0f : 2.5f);
            const int steps = std::clamp(static_cast<int>(h.velocity.length() / radius(h)) + 1, 1, 5);
            for (int step = 0; step < steps; ++step) {
                const auto prev = h.position;
                h.position += h.velocity / static_cast<f32>(steps);
                Field::CollisionInfo info;
                info.roadVelocity = Vec::zero;
                Field::KCLTypeMask flags = KCL_NONE;
                const bool hit = Field::CollisionDirector::Instance()->checkSphereFull(radius(h),
                        h.position, prev, KCL_TYPE_64EBDFFF, &info, &flags, 0);
                if (hit && (flags & KCL_TYPE_BIT(COL_TYPE_FALL_BOUNDARY))) {
                    removeHazard(h);
                    break;
                }
                if (hit) {
                    h.position += info.tangentOff;
                    if ((flags & KCL_TYPE_WALL) && h.velocity.dot(info.wallNrm) < 0) {
                        if (h.id == ItemId::RED_SHELL || ++h.bounces >= 10) {
                            removeHazard(h);
                            break;
                        }
                        h.velocity -= h.velocity.proj(info.wallNrm) * 2;
                    }
                    if (flags & KCL_TYPE_FLOOR) {
                        const auto velocity = h.velocity.rej(info.floorNrm);
                        if (shell(h.id)) {
                            h.velocity = velocity;
                            if (h.velocity.normalise() > 0) {
                                h.velocity *= h.id == ItemId::GREEN_SHELL ? 105.0f :
                                        h.backward ? 75.0f : std::min(130.0f, 75.0f + 2.5f * h.age);
                            }
                        } else {
                            h.velocity = Vec::zero;
                        }
                        h.position += info.roadVelocity / static_cast<f32>(steps);
                    }
                }
                if (h.id != ItemId::MUSHROOM && objects->hitItem(h.position, radius(h))) {
                    impact(h);
                    break;
                }
            }
        } else if (h.orbit >= 0 && objects->hitItem(h.position, radius(h))) {
            removeHazard(h);
        }
        if (h.id == ItemId::NONE) continue;

        for (auto &other : m_hazards) {
            if (&other == &h || other.id == ItemId::NONE || other.id == ItemId::MUSHROOM ||
                    h.id == ItemId::MUSHROOM || (other.exploding && h.exploding)) continue;
            if ((h.orbit >= 0 && other.age < 8) || (other.orbit >= 0 && h.age < 8)) continue;
            const auto reach = radius(h) + radius(other);
            if ((h.position - other.position).squaredLength() > reach * reach) continue;
            impact(other);
            impact(h);
            if (h.id == ItemId::NONE) break;
        }

        if (h.id == ItemId::NONE || h.hitKart || h.orbit >= 0 || !vulnerable) continue;
        if (!h.exploding && h.id != ItemId::MUSHROOM && h.age < 12) continue;
        if (!nearSegment(previous - prevPos(), h.position - pos(), Vec::zero,
                    radius(h) + 115.0f * scale().x)) continue;
        if (h.id == ItemId::MUSHROOM) {
            activateMushroom();
            removeHazard(h);
            continue;
        }
        if (h.id == ItemId::BOBOMB && !h.exploding) explode(h);
        if (!invincible()) {
            action()->setHitDepth(pos() - h.position);
            action()->start(h.exploding ? Kart::Action::UNK_7 :
                    h.id == ItemId::BANANA ? Kart::Action::UNK_1 : Kart::Action::UNK_2);
        }
        if (h.exploding) h.hitKart = true;
        else removeHazard(h);
    }
}

}
