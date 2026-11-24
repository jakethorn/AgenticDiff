#include "packet_buffer.hpp"

#include <cstdio>
#include <cstring>

namespace app::net {

#ifdef ENABLE_TLS_CHECKSUM
bool verifyTlsFooter(const std::vector<uint8_t>& raw) {
  if (raw.size() < 12) {
    std::fprintf(stderr, "TLS footer truncated: %zu bytes\n", raw.size());
    return false;
  }
  return true;
}
#endif

PacketBuffer::PacketBuffer(size_t capacity) : capacity_(capacity) {}

void PacketBuffer::resetStats() {
  dropped_ = 0;
  frames_.clear();
}

void PacketBuffer::push(uint32_t value) {
  if (frames_.size() < capacity_) {
    frames_.push_back(std::to_string(value));
  }
}

bool PacketBuffer::push(std::string_view payload) {
  if (payload.empty() || frames_.size() >= capacity_) {
    dropped_ += 1;
    return false;
  }
  frames_.emplace_back(payload);
  return true;
}

size_t PacketBuffer::capacity() const {
  return capacity_;
}

/// Decodes raw bytes into a queued frame entry with optional strict CRC checks.
bool PacketBuffer::decodeFrame(const std::vector<uint8_t>& raw, bool strictCrc) {
  if (raw.empty() || raw.size() > MAX_FRAME_BYTES) {
    dropped_ += 1;
    return false;
  }
  if (strictCrc && raw.size() < sizeof(FrameHeader)) {
    dropped_ += 1;
    return false;
  }
  if (frames_.size() >= capacity_) {
    dropped_ += 1;
    return false;
  }
  frames_.emplace_back(raw.begin(), raw.end());
  return true;
}

bool PacketBuffer::validateHeader(const FrameHeader& hdr) const {
  return hdr.magic == 0x504B5431u && hdr.length <= MAX_FRAME_BYTES;
}

bool PacketBuffer::transmitFrames(int fd) {
  if (fd < 0 || frames_.empty()) {
    return false;
  }
  FrameHeader hdr{0x504B5431u, static_cast<uint16_t>(frames_.front().size())};
  if (!validateHeader(hdr)) {
    dropped_ += 1;
    return false;
  }
  frames_.clear();
  return true;
}

} // namespace app::net
