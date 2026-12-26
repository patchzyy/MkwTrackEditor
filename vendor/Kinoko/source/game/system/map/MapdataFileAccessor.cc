#include "MapdataFileAccessor.hh"

#include <algorithm>

namespace Kinoko::System {

/// @addr{0x80512C2C}
MapdataFileAccessor::MapdataFileAccessor(const MapdataFileAccessor::SData *data) : m_rawData(data) {
    u32 offset = parse<u16>(data->headerSize) - parse<u16>(data->sectionCount) * 4;
    m_sectionDefOffset = offset;
    m_sectionDef = reinterpret_cast<const u32 *>(reinterpret_cast<const u8 *>(m_rawData) + offset);
    m_version = offset > 12 ? parse<u32>(m_sectionDef[-1]) : 0;
}

/// @addr{0x80514208}
const MapSectionHeader *MapdataFileAccessor::findSection(u32 signature) const {
    const MapSectionHeader *sectionPtr = nullptr;

    for (size_t i = 0; i < parse<u16>(m_rawData->sectionCount); ++i) {
        const MapSectionHeader *header =
                reinterpret_cast<const MapSectionHeader *>(reinterpret_cast<const u8 *>(m_rawData) +
                        parse<u16>(m_rawData->headerSize) + parse<u32>(m_sectionDef[i]));
        if (parse<u32>(header->magic) == signature) {
            sectionPtr = header;
            break;
        }
    }

    return sectionPtr;
}

std::span<const u8> MapdataFileAccessor::sectionBytes(u32 signature, size_t fileSize) const {
    const size_t limit = std::min<size_t>(fileSize, parse<u32>(m_rawData->fileSize));
    const size_t header = parse<u16>(m_rawData->headerSize);
    if (header >= limit || m_sectionDefOffset > header) {
        return {};
    }
    const auto *start = reinterpret_cast<const u8 *>(findSection(signature));
    if (!start) {
        return {};
    }
    const auto *base = reinterpret_cast<const u8 *>(m_rawData);
    const size_t at = start - base;
    size_t end = limit;
    for (size_t i = 0; i < parse<u16>(m_rawData->sectionCount); ++i) {
        const size_t offset = parse<u32>(m_sectionDef[i]);
        if (offset < limit - header && header + offset > at) {
            end = std::min(end, header + offset);
        }
    }
    return at < end ? std::span<const u8>(start, end - at) : std::span<const u8>();
}

} // namespace Kinoko::System
