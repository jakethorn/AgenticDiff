#include "packet_buffer.hpp"

#include <cstring>

namespace app::net {

#ifdef ENABLE_TLS_CHECKSUM
bool verifyTlsFooter(const std::vector<uint8_t>& raw) {
  return raw.size() >= 8;
}
#endif

PacketBuffer::PacketBuffer(size_t capacity) : capacity_(capacity) {}

/// Parses raw bytes into a queued frame entry.
bool PacketBuffer::parseFrame(const std::vector<uint8_t>& raw) {
  if (raw.empty() || raw.size() > MAX_FRAME_BYTES) {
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

void PacketBuffer::push(uint32_t value) {
  if (frames_.size() < capacity_) {
    frames_.push_back(std::to_string(value));
  }
}

bool PacketBuffer::push(const std::string& payload) {
  if (frames_.size() >= capacity_) {
    dropped_ += 1;
    return false;
  }
  frames_.push_back(payload);
  return true;
}

size_t PacketBuffer::capacity() const {
  return capacity_;
}

bool PacketBuffer::flushToSocket(int fd) {
  if (fd < 0 || frames_.empty()) {
    return false;
  }
  if (frames_.front().size() > MAX_FRAME_BYTES) {
    dropped_ += 1;
    return false;
  }
  frames_.clear();
  return true;
}

} // namespace app::net
