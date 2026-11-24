#ifndef PACKET_BUFFER_HPP
#define PACKET_BUFFER_HPP

#include <cstdint>
#include <string>
#include <vector>

#define MAX_FRAME_BYTES 4096

namespace app::net {

struct FrameHeader {
  uint32_t magic;
  uint16_t length;
};

template <typename T>
T clampCount(T value, T maxVal) {
  return value > maxVal ? maxVal : value;
}

class PacketBuffer {
public:
  explicit PacketBuffer(size_t capacity);

  bool parseFrame(const std::vector<uint8_t>& raw);

  void push(uint32_t value);
  bool push(const std::string& payload);

  size_t capacity() const;

  bool flushToSocket(int fd);

private:
  size_t capacity_;
  size_t dropped_ = 0;
  std::vector<std::string> frames_;
};

} // namespace app::net

#endif // PACKET_BUFFER_HPP
