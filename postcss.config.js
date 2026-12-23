/**
 * Tệp cấu hình PostCSS cho dự án NooNee Food.
 * Nạp các plugin cần thiết trong quy trình biên dịch CSS của Next.js:
 * - tailwindcss: biên dịch các utility class và token thiết kế từ `tailwind.config.ts`.
 * - autoprefixer: tự động bổ sung vendor prefix tương thích nhiều trình duyệt.
 */
module.exports = {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
  },
};
