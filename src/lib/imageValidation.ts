/**
 * Tiện ích kiểm tra chữ ký nhị phân (magic bytes) của tệp ảnh tải lên trong NooNee Food.
 * Đối chiếu với các định dạng ảnh raster an toàn (JPEG, PNG, GIF, WEBP, AVIF/HEIF)
 * nhằm chặn các tệp SVG/HTML/văn bản giả mạo đuôi ảnh để phòng ngừa tấn công XSS.
 */
export function hasValidImageMagicBytes(buf: Uint8Array | Buffer): boolean {
  if (!buf || buf.length < 12) return false;
  // JPEG: 3 byte đầu là FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // PNG: 8 byte chữ ký chuẩn 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return true;
  }
  // GIF: 4 byte đầu là chuỗi ASCII "GIF8"
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return true;
  // WEBP: container RIFF ("RIFF" ở offset 0..3 và "WEBP" ở offset 8..11)
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return true;
  }
  // AVIF / HEIF: hộp ISO BMFF có chữ ký "ftyp" tại offset 4..7
  if (buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) return true;
  return false;
}
