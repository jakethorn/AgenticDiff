#ifndef PACKET_BUFFER_HPP
#define PACKET_BUFFER_HPP

#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#define MAX_FRAME_BYTES 8192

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

  void resetStats();

  void push(uint32_t value);
  bool push(std::string_view payload);

  size_t capacity() const;

  bool decodeFrame(const std::vector<uint8_t>& raw, bool strictCrc = true);

  bool validateHeader(const FrameHeader& hdr) const;
  bool transmitFrames(int fd);

private:
  size_t capacity_;
  size_t dropped_ = 0;
  std::vector<std::string> frames_;
};

} // namespace app::net

#endif // PACKET_BUFFER_HPP
