/**
 * Tệp cấu hình Tailwind CSS cho hệ thống thiết kế (Design System) của NooNee Food.
 * Định nghĩa phạm vi quét class, bảng màu thương hiệu (màu chủ đạo đỏ đô #A30029 và bảng màu Airtable),
 * hệ thống bo góc (borderRadius), phông chữ (fontFamily) và khoảng cách chuẩn (spacing).
 */
import type { Config } from "tailwindcss";

const config: Config = {
  // Các thư mục chứa component, trang App Router và context để Tailwind quét và tạo CSS tương ứng
  content: [
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/context/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        // Màu nhấn thương hiệu NooNee Food cho nút CTA chính và trạng thái tương tác
        primary: {
          DEFAULT: "#A30029",
          hover: "#850021",
          active: "#6e001b",
        },
        // Bộ token màu trung tính và màu nhấn theo phong cách hệ thống thiết kế Airtable
        airtable: {
          primary: "#181d26",
          primaryActive: "#0d1218",
          ink: "#181d26",
          body: "#333840",
          muted: "#41454d",
          hairline: "#dddddd",
          borderStrong: "#9297a0",
          canvas: "#ffffff",
          surfaceSoft: "#f8fafc",
          surfaceStrong: "#e0e2e6",
          surfaceDark: "#181d26",
          surfaceDarkElevated: "#1d1f25",
          signatureCoral: "#aa2d00",
          signatureForest: "#0a2e0e",
          signatureCream: "#f5e9d4",
          signaturePeach: "#fcab79",
          signatureMint: "#a8d8c4",
          signatureYellow: "#f4d35e",
          signatureMustard: "#d9a441",
          link: "#1b61c9",
          linkActive: "#1a3866",
          info: "#254fad",
          infoBorder: "#458fff",
          success: "#006400",
          successBorder: "#39bf45",
        },
        // Giữ lại các alias màu 'brand' để tương thích ngược trong khi ánh xạ sang bảng màu Airtable
        brand: {
          50: "#f8fafc",
          100: "#f1f5f9",
          200: "#e2e8f0",
          300: "#cbd5e1",
          400: "#94a3b8",
          500: "#181d26",
          600: "#0d1218",
          700: "#090d12",
          800: "#05070a",
          900: "#020304",
        }
      },
      // Thang bo góc chuẩn dùng thống nhất cho thẻ món ăn, nút bấm và hộp thoại
      borderRadius: {
        xs: "2px",
        sm: "4px",
        md: "6px",
        lg: "8px",
        xl: "10px",
        "2xl": "14px",
        pill: "9999px",
      },
      // Khai báo phông chữ liên kết với CSS variables được nạp từ layout chính
      fontFamily: {
        sans: ["var(--font-sans)", "Plus Jakarta Sans", "-apple-system", "BlinkMacSystemFont", "Segoe UI", "Roboto", "sans-serif"],
        display: ["var(--font-sans)", "Plus Jakarta Sans", "sans-serif"],
        friem: ["var(--font-friem)", "Friem", "cursive", "sans-serif"],
      },
      // Khoảng cách đệm chuẩn giữa các section lớn trên trang chủ
      spacing: {
        section: "96px",
      }
    },
  },
  plugins: [],
};
export default config;
