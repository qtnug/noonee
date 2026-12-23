/**
 * Tệp cấu hình Next.js 14 cho toàn bộ ứng dụng web NooNee Food.
 * Thiết lập các chính sách bảo mật (Content Security Policy, Security Headers),
 * danh sách nguồn ảnh ngoài hợp lệ (Next Image remotePatterns), tắt source map client ở production
 * và cấu hình Webpack tùy chỉnh.
 */

// Xác định môi trường phát triển để bật 'unsafe-eval' phục vụ Fast Refresh / HMR của Next.js
const isDev = process.env.NODE_ENV !== 'production';

// Chuỗi chính sách bảo mật nội dung (CSP) giới hạn nguồn script, ảnh, font, kết nối API (VietQR, Cloudinary, Open-Meteo) và chống nhúng iframe
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://images.unsplash.com https://plus.unsplash.com https://api.vietqr.io https://img.vietqr.io https://res.cloudinary.com https://cdn.21st.dev",
  "font-src 'self' data: https://fonts.gstatic.com",
  "connect-src 'self' https://api.vietqr.io https://img.vietqr.io https://res.cloudinary.com https://api.open-meteo.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Bật chế độ kiểm tra nghiêm ngặt của React để phát hiện sớm side-effect không an toàn khi dev
  reactStrictMode: true,
  // Ẩn header X-Powered-By: Next.js nhằm giảm lộ thông tin công nghệ server
  poweredByHeader: false,
  // Tắt sinh source map cho trình duyệt ở bản build production để bảo vệ mã nguồn và giảm dung lượng
  productionBrowserSourceMaps: false,
  // Tùy biến Webpack: đảm bảo tắt devtool phía client khi build production
  webpack: (config, { dev, isServer }) => {
    if (!dev && !isServer) {
      config.devtool = false;
    }
    return config;
  },
  // Danh sách tên miền ngoài được phép tối ưu hóa qua component <Image /> của Next.js
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
      },
      {
        protocol: 'https',
        hostname: 'plus.unsplash.com',
      },
      {
        protocol: 'https',
        hostname: 'api.vietqr.io',
      },
      {
        protocol: 'https',
        hostname: 'res.cloudinary.com',
      },
      {
        protocol: 'https',
        hostname: 'cdn.21st.dev',
      },
    ],
  },
  // Gắn các HTTP Security Headers cho toàn bộ route của ứng dụng
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          // Chống tấn công Clickjacking bằng cách cấm nhúng vào iframe
          { key: 'X-Frame-Options', value: 'DENY' },
          // Ngăn trình duyệt tự đoán MIME type khác với Content-Type khai báo
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // Chặn quyền camera/micro, chỉ cho phép geolocation trên chính origin (phục vụ định vị thời tiết/cơ sở)
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self)' },
          { key: 'X-XSS-Protection', value: '1; mode=block' },
          // Bắt buộc dùng HTTPS trong 1 năm (HSTS) bao gồm cả tên miền phụ
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains; preload' },
        ],
      },
    ];
  },
};

export default nextConfig;
