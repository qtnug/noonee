'use client';

/**
 * Component khu vực đánh giá món ăn trên trang chi tiết sản phẩm của NooNee Food.
 * Hiển thị điểm trung bình, biểu đồ phân bổ số sao, danh sách nhận xét xác thực
 * và biểu mẫu gửi/cập nhật đánh giá (chỉ mở cho khách đã có đơn hoàn thành chứa món đó).
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  CiStar as Star,
  CiChat1 as MessageSquare,
  CiCircleCheck as CheckCircle2,
  CiRedo as Loader2,
  CiMedal as Award,
  CiLock as Lock,
} from 'react-icons/ci';
import { Review } from '@/types';
import { formatDate } from '@/lib/utils';
import { useAuth } from '@/context/AuthContext';

/** Props đầu vào cho khu vực đánh giá sản phẩm. */
interface ProductReviewsSectionProps {
  productId: number;
  productName: string;
}

/**
 * Hiển thị tổng quan đánh giá thực khách và xử lý gửi/cập nhật nhận xét cho một món ăn.
 */
export default function ProductReviewsSection({
  productId,
  productName,
}: ProductReviewsSectionProps) {
  const { user, getAuthHeader } = useAuth();
  const [reviews, setReviews] = useState<Review[]>([]);
  const [averageRating, setAverageRating] = useState<number>(5.0);
  const [total, setTotal] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  // Trạng thái xác nhận khách hàng đã có đơn hàng hoàn tất chứa món này hay chưa
  const [hasOrdered, setHasOrdered] = useState(false);
  // Đánh giá trước đó của chính người dùng hiện tại (nếu có, để cho phép chỉnh sửa)
  const [userReview, setUserReview] = useState<Review | null>(null);

  const [rating, setRating] = useState<number>(5);
  const [comment, setComment] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [submitMsg, setSubmitMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Tải danh sách đánh giá, điểm trung bình và quyền đánh giá của người dùng hiện tại từ API
  const loadReviews = useCallback(async () => {
    try {
      const headers = getAuthHeader ? getAuthHeader() : {};
      const res = await fetch(`/api/reviews?productId=${productId}`, { headers });
      const data = await res.json();
      if (data.success && data.data) {
        setReviews(data.data.reviews || []);
        setAverageRating(data.data.averageRating || 5.0);
        setTotal(data.data.total || 0);
        setHasOrdered(Boolean(data.data.hasOrdered));
        setUserReview(data.data.userReview || null);
        // Nếu người dùng đã đánh giá trước đó thì điền sẵn số sao và nội dung vào form
        if (data.data.userReview) {
          setRating(data.data.userReview.rating);
          setComment(data.data.userReview.comment);
        }
      }
    } catch (e) {
      console.error('Lỗi tải đánh giá món:', e);
    } finally {
      setLoading(false);
    }
  }, [productId, getAuthHeader]);

  // Tải lại đánh giá khi đổi món hoặc người dùng đăng nhập/đăng xuất
  useEffect(() => {
    loadReviews();
  }, [loadReviews, user?.id]);

  // Kiểm tra dữ liệu hợp lệ và gửi đánh giá mới hoặc cập nhật lên server
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitMsg(null);
    if (comment.trim().length < 5) {
      setSubmitMsg({ ok: false, text: 'Nhận xét cần tối thiểu 5 ký tự.' });
      return;
    }
    setSubmitting(true);
    try {
      const headers = getAuthHeader ? getAuthHeader() : {};
      const res = await fetch('/api/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          productId,
          customerName: user?.fullName || user?.username || 'Khách hàng',
          rating,
          comment: comment.trim(),
        }),
      });
      const data = await res.json();
      if (data.success) {
        setSubmitMsg({ ok: true, text: data.message || 'Đã lưu đánh giá thành công!' });
        await loadReviews();
      } else {
        setSubmitMsg({ ok: false, text: data.message || 'Không thể gửi đánh giá' });
      }
    } catch {
      setSubmitMsg({ ok: false, text: 'Lỗi kết nối khi gửi đánh giá' });
    } finally {
      setSubmitting(false);
    }
  };

  // Thống kê số lượng và phần trăm theo từng mức 5 -> 1 sao
  const starCounts = [5, 4, 3, 2, 1].map((s) => {
    const count = reviews.filter((r) => Math.round(r.rating) === s).length;
    const percentage = total > 0 ? Math.round((count / total) * 100) : 0;
    return { star: s, count, percentage };
  });

  return (
    <div className="bg-white rounded-[12px] p-6 sm:p-10 border border-[#dddddd] space-y-8 shadow-xs">
      {/* Tiêu đề & bảng điểm đánh giá trung bình */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-6 border-b border-[#dddddd] gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xl sm:text-2xl font-normal text-[#181d26]">
              Đánh giá từ thực khách ({total})
            </h2>
            <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-[4px] text-[11px] font-medium bg-[#f0fdf4] text-[#16a34a] border border-[#bbf7d0]">
              <CheckCircle2 className="w-3 h-3" />
              Chỉ mở sau khi hoàn tất đơn
            </span>
          </div>
          <p className="text-[13px] text-[#41454d] mt-1">
            Cảm nhận xác thực từ thực khách đã nhận và hoàn tất đơn món {productName}
          </p>
        </div>

        <div className="flex items-center gap-3.5 bg-[#fff1f2] border border-[#fecdd3] px-5 py-3 rounded-[8px] self-start sm:self-auto shadow-xs">
          <div className="text-3xl font-bold text-[#A30029]">
            {averageRating.toFixed(1)}
          </div>
          <div className="space-y-0.5">
            <div className="flex items-center gap-0.5">
              {[1, 2, 3, 4, 5].map((s) => (
                <Star
                  key={s}
                  className={`w-4 h-4 ${
                    s <= Math.round(averageRating)
                      ? 'fill-amber-400 text-amber-400'
                      : 'text-gray-300'
                  }`}
                />
              ))}
            </div>
            <span className="text-[11px] text-[#41454d] block font-medium">
              {total > 0 ? `${total} lượt đánh giá xác thực` : 'Chưa có lượt đánh giá'}
            </span>
          </div>
        </div>
      </div>

      {/* Biểu mẫu gửi đánh giá cho khách đã hoàn tất đơn hoặc thông báo điều kiện đánh giá */}
      {user ? (
        hasOrdered ? (
          <form onSubmit={handleSubmit} className="bg-[#f8fafc] border border-[#dddddd] rounded-[10px] p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[14px] font-semibold text-[#181d26]">
                {userReview ? 'Cập nhật đánh giá của bạn' : 'Gửi đánh giá món ăn'}
              </div>
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setRating(s)}
                    className="p-0.5 cursor-pointer"
                    title={`${s} sao`}
                  >
                    <Star className={`w-6 h-6 ${s <= rating ? 'fill-amber-400 text-amber-400' : 'text-gray-300'}`} />
                  </button>
                ))}
                <span className="text-[12px] font-semibold text-[#A30029] ml-1.5">{rating}/5 sao</span>
              </div>
            </div>
            <textarea
              rows={2}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Chia sẻ cảm nhận thực tế của bạn về hương vị, khẩu phần món ăn (tối thiểu 5 ký tự)..."
              className="w-full px-3.5 py-2.5 bg-white border border-[#dddddd] rounded-[8px] text-[13px] text-[#181d26] focus:outline-none focus:border-[#A30029]"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              {submitMsg ? (
                <span className={`text-[12px] font-medium ${submitMsg.ok ? 'text-[#16a34a]' : 'text-[#A30029]'}`}>
                  {submitMsg.text}
                </span>
              ) : (
                <span className="text-[12px] text-[#64748b]">Đơn hàng của bạn đã hoàn tất — đủ điều kiện đánh giá.</span>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 bg-[#A30029] hover:bg-[#850021] text-white text-[13px] font-semibold rounded-[6px] disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'Đang lưu...' : userReview ? 'Lưu thay đổi' : 'Gửi đánh giá'}
              </button>
            </div>
          </form>
        ) : (
          <div className="flex items-center gap-2.5 px-4 py-3 bg-[#f8fafc] border border-[#dddddd] rounded-[8px] text-[13px] text-[#41454d]">
            <Lock className="w-4 h-4 text-[#A30029] shrink-0" />
            <span>Bạn chỉ có thể đánh giá món này sau khi đơn hàng chứa món đã chuyển sang trạng thái <strong>Hoàn thành</strong>.</span>
          </div>
        )
      ) : null}

      {/* Hiển thị trạng thái đang tải, trạng thái trống hoặc danh sách đánh giá kèm thanh phân bổ sao */}
      {loading ? (
        <div className="py-12 text-center text-[#9297a0] text-[13px] flex items-center justify-center gap-2">
          <Loader2 className="w-5 h-5 animate-spin text-[#A30029]" />
          <span>Đang tải đánh giá từ hệ thống...</span>
        </div>
      ) : total === 0 ? (
        <div className="p-10 text-center bg-[#f8fafc] rounded-[10px] border border-[#dddddd] text-[#9297a0] text-[13px] space-y-2">
          <div className="w-12 h-12 rounded-full bg-[#fff1f2] border border-[#fecdd3] text-[#A30029] flex items-center justify-center mx-auto mb-2">
            <MessageSquare className="w-6 h-6" />
          </div>
          <h3 className="font-semibold text-[15px] text-[#181d26]">Chưa có đánh giá nào cho món này</h3>
          <p className="max-w-md mx-auto text-[#41454d]">
            Đánh giá được ghi nhận minh bạch từ thực khách sau khi đơn hàng đã hoàn tất.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="bg-[#f8fafc] rounded-[10px] p-5 border border-[#dddddd] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {starCounts.map((row) => (
              <div key={row.star} className="flex items-center gap-2 text-[12px]">
                <span className="font-semibold text-[#181d26] w-12 flex items-center gap-1">
                  {row.star} <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                </span>
                <div className="flex-1 h-2 bg-gray-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-amber-400 rounded-full transition-all"
                    style={{ width: `${row.percentage}%` }}
                  />
                </div>
                <span className="text-[#9297a0] w-8 text-right font-medium">
                  {row.count}
                </span>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
            {reviews.map((rev) => (
              <div
                key={rev.id}
                className="bg-white rounded-[10px] border border-[#dddddd] p-5 space-y-3 hover:border-[#A30029] transition-colors shadow-xs"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-full bg-[#fff1f2] border border-[#fecdd3] text-[#A30029] text-[13px] font-bold flex items-center justify-center uppercase">
                      {rev.customerName ? rev.customerName.charAt(0) : 'K'}
                    </div>
                    <div>
                      <div className="text-[13px] font-semibold text-[#181d26] leading-tight">
                        {rev.customerName || 'Khách hàng ẩn danh'}
                      </div>
                      <div className="flex items-center gap-1 text-[11px] text-[#16a34a] font-medium mt-0.5">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>Đã hoàn tất đơn hàng</span>
                      </div>
                    </div>
                  </div>
                  <span className="text-[11px] text-[#9297a0]">{formatDate(rev.createdAt)}</span>
                </div>

                <div className="flex items-center gap-1">
                  {[1, 2, 3, 4, 5].map((s) => (
                    <Star
                      key={s}
                      className={`w-4 h-4 ${
                        s <= rev.rating ? 'fill-amber-400 text-amber-400' : 'text-gray-200'
                      }`}
                    />
                  ))}
                  <span className="text-[12px] font-semibold text-[#181d26] ml-1.5">
                    {rev.rating === 5 && 'Tuyệt vời'}
                    {rev.rating === 4 && 'Rất ngon'}
                    {rev.rating === 3 && 'Hài lòng'}
                    {rev.rating <= 2 && 'Cần cải thiện'}
                  </span>
                </div>

                <p className="text-[13px] text-[#41454d] leading-relaxed bg-[#f8fafc] p-3.5 rounded-[8px] border border-[#f1f5f9]">
                  &quot;{rev.comment}&quot;
                </p>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-center gap-2 pt-4 text-[12px] text-[#9297a0]">
            <Award className="w-4 h-4 text-[#A30029]" />
            <span>Mỗi khách hàng chỉ gửi đánh giá sau khi đơn hàng chứa món đã hoàn thành.</span>
          </div>
        </div>
      )}
    </div>
  );
}
