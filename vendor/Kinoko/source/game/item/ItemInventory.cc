#include "ItemInventory.hh"

namespace Kinoko::Item {

ItemInventory::ItemInventory() : m_currentId(ItemId::NONE), m_currentCount(0) {}

ItemInventory::~ItemInventory() = default;

/// @addr{0x807BC940}
void ItemInventory::setItem(ItemId id) {
    m_currentId = id;
    m_currentCount = id == ItemId::TRIPLE_MUSHROOM || id == ItemId::TRIPLE_GREEN_SHELL ? 3 :
            id == ItemId::NONE ? 0 : 1;
}

/// @addr{0x807BC97C}
void ItemInventory::useItem(int count) {
    m_currentCount -= count;
    if (m_currentCount > 0) {
        return;
    }

    clear();
}

/// @addr{0x807BC9C0}
void ItemInventory::clear() {
    m_currentId = ItemId::NONE;
    m_currentCount = 0;
}

} // namespace Kinoko::Item
