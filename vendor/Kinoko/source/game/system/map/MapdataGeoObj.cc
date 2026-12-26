#include "MapdataGeoObj.hh"
#include "game/system/CourseMap.hh"
#include "game/system/RaceManager.hh"
#include "game/system/ResourceManager.hh"
#include "game/system/RetroRewind.hh"

namespace Kinoko::System {

MapdataGeoObj::MapdataGeoObj(const SData *data) : m_rawData(data) {
    EGG::RamStream stream = EGG::RamStream(data, sizeof(SData));
    read(stream);
}

void MapdataGeoObj::read(EGG::Stream &stream) {
    m_id = stream.read_u16();
    m_progress = stream.read_u16();
    m_pos.read(stream);
    m_rot.read(stream);
    m_scale.read(stream);
    m_pathId = stream.read_s16();

    for (auto &setting : m_settings) {
        setting = stream.read_u16();
    }

    m_presenceFlag = stream.read_u16();
    const u8 mode = (m_presenceFlag >> 3) & 7;
    if (RetroRewind::Enabled() && mode && mode < 7 &&
            ResourceManager::Instance()->getFile("enable.cobj", nullptr, ArchiveId::Course)) {
        m_condition = mode;
    }
}

bool MapdataGeoObj::conditionActive() const {
    if (!m_condition || !RaceManager::Instance()) {
        return true;
    }
    const auto &player = RaceManager::Instance()->player();
    const auto *map = CourseMap::Instance();
    int start = (m_presenceFlag >> 6) & 7;
    int end = (m_presenceFlag >> 9) & 7;
    int value;
    if (m_condition == 2 || m_condition == 4) {
        const int count = map->getCheckPointCount();
        if (!count) {
            return true;
        }
        value = std::min<int>(count - 1, player.checkpointId()) * 8 / count;
    } else {
        const auto *stage = map->getStageInfo();
        const int laps = stage ? std::min<int>(8, stage->lapCount()) : 0;
        if (m_condition >= 5) {
            start = std::min(799, start * 100 + std::min(100, m_progress >> 8));
            end = std::min(799, end * 100 + std::min(100, m_progress & 255));
            value = static_cast<int>(std::max(0.0f, player.raceCompletion() - 1.0f) * 100.0f);
            value = laps ? value % (laps * 100) : std::min(value, 799);
        } else {
            value = std::max(0, player.currentLap() - 1);
            value = laps ? value % laps : std::min(value, 7);
        }
    }
    const bool inside = start <= end ? value >= start && value <= end : value >= start || value <= end;
    return (m_condition == 3 || m_condition == 4 || m_condition == 6) ? !inside : inside;
}

MapdataGeoObjAccessor::MapdataGeoObjAccessor(const MapSectionHeader *header)
    : MapdataAccessorBase<MapdataGeoObj, MapdataGeoObj::SData>(header) {
    init(reinterpret_cast<const MapdataGeoObj::SData *>(m_sectionHeader + 1),
            parse<u16>(m_sectionHeader->count));
}

MapdataGeoObjAccessor::~MapdataGeoObjAccessor() = default;

} // namespace Kinoko::System
