/**
 * Cấu hình và khởi tạo SDK Cloudinary cho dự án NooNee Food.
 * Dùng để lưu trữ, quản lý và cung cấp URL ảnh món ăn / đánh giá / hồ sơ qua HTTPS.
 */
import { v2 as cloudinary } from 'cloudinary';

// Cấu hình Cloudinary từ biến môi trường: ưu tiên CLOUDINARY_URL gộp, fallback sang từng biến rời
if (process.env.CLOUDINARY_URL) {
  cloudinary.config({
    cloudinary_url: process.env.CLOUDINARY_URL,
    secure: true,
  });
} else {
  // Cấu hình thủ công bằng cloud_name, api_key và api_secret khi không dùng CLOUDINARY_URL
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
}

export default cloudinary;
