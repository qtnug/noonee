/**
 * Trang Chính Sách Bảo Mật & Giao Hàng (PrivacyPolicyPage).
 * Thuộc tính năng: Trang thông tin pháp lý & chính sách vận hành của hệ thống NooNee Food.
 */

import Link from 'next/link';

/**
 * Component Server hiển thị nội dung chính sách bảo mật thông tin khách hàng,
 * phạm vi/thời gian giao hàng và quy định hoàn tiền vào Ví NooNee.
 */
export default function PrivacyPolicyPage() {
  return (
    <div className="bg-[#FFFAF0] min-h-screen py-10 sm:py-14">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        <div className="bg-white rounded-2xl border border-[#ebdcd0] p-6 sm:p-10 shadow-xs space-y-6">
          {/* Tiêu đề trang chính sách */}
          <div className="border-b border-[#ebdcd0] pb-4 space-y-2">
            <span className="inline-block text-[11px] font-bold uppercase tracking-wider text-[#A30029] bg-rose-50 px-2.5 py-1 rounded-full border border-rose-200">
              NooNee Food
            </span>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[#0f172a]">
              Chính Sách Bảo Mật &amp; Giao Hàng
            </h1>
            <p className="text-[13px] text-[#64748b]">
              Cập nhật áp dụng cho toàn bộ hệ thống cơ sở NooNee tại Hà Nội.
            </p>
          </div>

          {/* Mục 1: Chính sách bảo mật dữ liệu người dùng */}
          <section className="space-y-2 text-[14px] text-[#334155] leading-relaxed">
            <h2 className="text-base font-bold text-[#0f172a]">1. Bảo mật thông tin khách hàng</h2>
            <p>
              NooNee chỉ thu thập họ tên, số điện thoại và địa chỉ giao nhận nhằm mục đích xác nhận đơn hàng,
              giao món đúng địa điểm và hỗ trợ chăm sóc khách hàng. Mật khẩu tài khoản được mã hóa an toàn
              và phiên đăng nhập được bảo vệ qua cookie HttpOnly.
            </p>
          </section>

          {/* Mục 2: Khung giờ phục vụ và phạm vi giao hàng */}
          <section className="space-y-2 text-[14px] text-[#334155] leading-relaxed">
            <h2 className="text-base font-bold text-[#0f172a]">2. Phạm vi &amp; thời gian giao hàng</h2>
            <p>
              Hệ thống phục vụ từ 08:00 đến 22:30 hằng ngày tại 2 cơ sở: 120 Yên Lãng (Đống Đa) và 269 Cầu Giấy
              (Cầu Giấy), hỗ trợ giao nhanh trong bán kính 15km nội thành Hà Nội.
            </p>
          </section>

          {/* Mục 3: Quy định hoàn tiền khi hủy đơn hợp lệ */}
          <section className="space-y-2 text-[14px] text-[#334155] leading-relaxed">
            <h2 className="text-base font-bold text-[#0f172a]">3. Hoàn tiền &amp; hỗ trợ đơn hàng</h2>
            <p>
              Các đơn hàng thanh toán trực tuyến qua VietQR hoặc Ví NooNee khi hủy hợp lệ trước khi bếp hoàn tất
              sẽ được hoàn 100% giá trị vào Số Dư Ví NooNee để sử dụng cho các lần đặt món tiếp theo.
            </p>
          </section>

          {/* Các nút điều hướng nhanh sang thực đơn và trang liên hệ */}
          <div className="pt-4 border-t border-[#ebdcd0] flex flex-wrap gap-3">
            <Link
              href="/menu"
              className="px-5 py-2.5 bg-[#A30029] hover:bg-[#850021] text-white text-[13px] font-semibold rounded-lg transition"
            >
              Xem thực đơn
            </Link>
            <Link
              href="/contact"
              className="px-5 py-2.5 bg-white border border-[#dddddd] hover:border-[#A30029] text-[#181d26] text-[13px] font-semibold rounded-lg transition"
            >
              Liên hệ hỗ trợ
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
