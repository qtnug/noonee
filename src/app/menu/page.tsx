'use client';

/**
 * Trang Thực đơn (`/menu`) của NooNee Food.
 * Chức năng:
 * - Tải danh sách món ăn và danh mục (tận dụng cache `sessionStorage` để hiển thị tức thì và đồng bộ lại từ API).
 * - Lọc món theo chi nhánh hiện tại, danh mục, trạng thái món nổi bật (`deal`), từ khóa tìm kiếm và sắp xếp (bán chạy, giá tăng/giảm).
 * - Hỗ trợ khôi phục mã ưu đãi từ URL (`?coupon=...`), hiển thị banner chào mừng khách chưa đăng nhập và phân trang 8 món/trang.
 */

import React, { useState, useEffect, useMemo, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  CiSearch as Search,
  CiShoppingTag as Tag,
  CiForkAndKnife as UtensilsCrossed,
  CiGift as Gift,
  CiStar as Sparkles,
  CiCircleChevLeft as ChevronLeft,
  CiCircleChevRight as ChevronRight,
  CiCircleRemove as X,
  CiCircleChevUp as ArrowUp,
} from 'react-icons/ci';
import { AnimatePresence, motion } from 'framer-motion';
import ProductCard from '@/components/ProductCard';
import { Product, Category } from '@/types';
import { useAuth } from '@/context/AuthContext';
import { useBranch } from '@/context/BranchContext';

const ITEMS_PER_PAGE = 8; // 4 cột x 2 dòng = 8 món mỗi trang

/**
 * Chuẩn hóa và kiểm tra tham số `categoryId` lấy từ URL.
 * Trả về số nguyên dương hợp lệ hoặc `null` nếu không hợp lệ.
 */
function parseValidCategoryId(raw: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Thành phần nội dung chính của trang Thực đơn:
 * đọc query params (`categoryId`, `combo`, `search`, `deal`, `coupon`),
 * quản lý bộ lọc, tìm kiếm, sắp xếp và phân trang danh sách món ăn.
 */
function MenuPageContent() {
  const { user } = useAuth();
  const { currentBranch } = useBranch();
  const searchParams = useSearchParams();
  const initialCategory = searchParams.get('categoryId');
  const initialCombo = searchParams.get('combo') === 'true';
  const initialSearch = searchParams.get('search') || '';
  const initialDeal = searchParams.get('deal') === 'true';
  const initialCoupon = searchParams.get('coupon') || '';

  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<number | null>(
    () => parseValidCategoryId(initialCategory)
  );
  const [onlyDeals, setOnlyDeals] = useState(initialDeal);
  const [searchQuery, setSearchQuery] = useState(initialSearch);
  const [sortBy, setSortBy] = useState<'best-seller' | 'price-asc' | 'price-desc'>('best-seller');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [showGuestPrompt, setShowGuestPrompt] = useState(false);
  const [restoredCouponCode, setRestoredCouponCode] = useState<string | null>(null);

  // Hiển thị banner gợi ý đăng nhập nhận ưu đãi cho khách chưa đăng nhập (nếu chưa bấm "Để sau")
  useEffect(() => {
    if (!user) {
      const dismissed = typeof window !== 'undefined' ? sessionStorage.getItem('noonee_dismiss_guest_prompt') : null;
      if (!dismissed) {
        setShowGuestPrompt(true);
      }
    } else {
      setShowGuestPrompt(false);
    }
  }, [user]);

  // Tối ưu tải dữ liệu: nạp ngay từ cache sessionStorage phía client và đồng bộ nền từ API
  useEffect(() => {
    try {
      const cachedProd = sessionStorage.getItem('noonee_menu_products');
      const cachedCat = sessionStorage.getItem('noonee_menu_categories');
      if (cachedProd && cachedCat) {
        setProducts(JSON.parse(cachedProd));
        setCategories(JSON.parse(cachedCat));
        setIsLoading(false);
      }
    } catch (e) { }

    // Gọi song song API lấy danh sách sản phẩm và danh mục mới nhất để cập nhật lại state và cache
    async function loadData() {
      try {
        const [prodRes, catRes] = await Promise.all([
          fetch('/api/products?limit=200').then((r) => r.json()),
          fetch('/api/categories').then((r) => r.json()),
        ]);
        if (prodRes.success) {
          setProducts(prodRes.data);
          try {
            sessionStorage.setItem('noonee_menu_products', JSON.stringify(prodRes.data));
          } catch (e) { }
        }
        if (catRes.success) {
          setCategories(catRes.data);
          try {
            sessionStorage.setItem('noonee_menu_categories', JSON.stringify(catRes.data));
          } catch (e) { }
        }
      } catch (e) {
        console.error('Failed to load menu:', e);
      } finally {
        setIsLoading(false);
      }
    }
    loadData();
  }, []);

  // Đồng bộ các bộ lọc (danh mục, từ khóa, món nổi bật) khi tham số trên URL thay đổi
  useEffect(() => {
    if (initialCategory) {
      setSelectedCategory(parseValidCategoryId(initialCategory));
    } else if (!initialCombo) {
      setSelectedCategory(null);
    }
    setSearchQuery(initialSearch);
    setOnlyDeals(initialDeal);
  }, [initialCategory, initialCombo, initialSearch, initialDeal]);

  // Tự động chọn danh mục Combo khi người dùng truy cập từ đường dẫn có `?combo=true`
  useEffect(() => {
    if (!initialCategory && initialCombo && categories.length > 0) {
      const comboCat = categories.find(
        (c) => c.slug === 'combo-gia-uu-dai' || c.name.toLowerCase().includes('combo')
      );
      if (comboCat) setSelectedCategory(comboCat.id);
    }
  }, [initialCategory, initialCombo, categories]);

  // Lưu mã ưu đãi từ tham số `?coupon=...` vào localStorage để tự động áp dụng ở bước thanh toán
  useEffect(() => {
    const clean = initialCoupon.trim().toUpperCase();
    if (!clean) return;
    try {
      localStorage.setItem('noonee_restored_coupon', clean);
    } catch {}
    setRestoredCouponCode(clean);
  }, [initialCoupon]);

  // Đếm tổng số món khả dụng tại chi nhánh hiện tại (bao gồm món chung của toàn hệ thống)
  const branchProductsCount = useMemo(() => {
    return products.filter(
      (p) => p.branchId === null || p.branchId === undefined || p.branchId === currentBranch.id
    ).length;
  }, [products, currentBranch.id]);

  // Lọc và sắp xếp danh sách món ăn theo chi nhánh, món nổi bật, danh mục, từ khóa và tiêu chí sắp xếp
  const filteredProducts = useMemo(() => {
    let list = [...products];

    // Lọc theo chi nhánh: hiển thị món thuộc chi nhánh hiện tại + món dùng chung toàn hệ thống (branchId === null)
    list = list.filter(
      (p) => p.branchId === null || p.branchId === undefined || p.branchId === currentBranch.id
    );

    if (onlyDeals) {
      list = list.filter((p) => p.isFeatured);
    }

    if (selectedCategory !== null) {
      list = list.filter((p) => p.categoryId === selectedCategory);
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter(
        (p) =>
          (p.name || '').toLowerCase().includes(q) ||
          (p.description || '').toLowerCase().includes(q)
      );
    }

    // Sắp xếp theo lượt bán/độ nổi bật/điểm đánh giá hoặc theo giá bán
    if (sortBy === 'best-seller') {
      list.sort((a, b) => {
        const soldDiff = (b.soldCount || 0) - (a.soldCount || 0);
        if (soldDiff !== 0) return soldDiff;
        if (a.isFeatured !== b.isFeatured) return b.isFeatured ? 1 : -1;
        return (b.rating || 0) - (a.rating || 0);
      });
    } else if (sortBy === 'price-asc') {
      list.sort((a, b) => a.price - b.price);
    } else if (sortBy === 'price-desc') {
      list.sort((a, b) => b.price - a.price);
    }

    return list;
  }, [products, selectedCategory, onlyDeals, searchQuery, sortBy, currentBranch.id]);

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / ITEMS_PER_PAGE));

  // Đặt lại về trang 1 mỗi khi bất kỳ bộ lọc nào thay đổi
  useEffect(() => {
    setCurrentPage(1);
  }, [selectedCategory, onlyDeals, searchQuery, sortBy, currentBranch.id]);

  // Đảm bảo trang hiện tại không vượt quá tổng số trang sau khi lọc
  useEffect(() => {
    if (currentPage > totalPages && totalPages > 0) {
      setCurrentPage(1);
    }
  }, [filteredProducts.length, totalPages, currentPage]);

  const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
  // Cắt danh sách món ăn thuộc trang hiện tại
  const currentProducts = useMemo(() => {
    return filteredProducts.slice(startIndex, startIndex + ITEMS_PER_PAGE);
  }, [filteredProducts, startIndex]);

  /** Chuyển trang và cuộn mượt lên đầu lưới sản phẩm. */
  const handlePageChange = (page: number) => {
    if (page < 1 || page > totalPages || page === currentPage) return;
    setCurrentPage(page);
    const gridElem = document.getElementById('menu-product-grid');
    if (gridElem) {
      gridElem.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // Theo dõi vị trí cuộn cửa sổ để bật/tắt nút cuộn lên đầu trang
  useEffect(() => {
    const handleScroll = () => {
      setShowScrollTop(window.scrollY > 400);
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  /** Cuộn mượt màn hình lên vị trí đầu trang. */
  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="bg-[#FFFAF0] min-h-screen pb-24">
      {/* Dải tiêu đề giới thiệu thực đơn */}
      <div className="bg-gradient-to-b from-[#fff1f2]/60 to-[#FFFAF0] border-b border-[#ebdcd0] py-8 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2">
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#0f172a]">
              Khám phá thực đơn NooNee
            </h1>
            <p className="text-[14px] text-[#41454d] max-w-2xl leading-relaxed">
              Thực đơn phong phú hơn 50+ món cơm rang vàng ruộm, cơm tấm sườn bì chả, phở bò gia truyền, đồ ăn vặt và đồ uống mát lạnh chuẩn vị.
            </p>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 space-y-6">
        {/* Thông báo mã ưu đãi vừa được khôi phục từ liên kết */}
        {restoredCouponCode && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <Tag className="w-4 h-4" />
              </div>
              <div className="text-[13px] text-emerald-950">
                <span>
                  Mã ưu đãi <strong className="font-mono text-[#A30029]">{restoredCouponCode}</strong> đã được lưu và sẽ tự động áp dụng khi bạn thanh toán!
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
              <Link
                href="/checkout"
                className="px-3.5 py-1.5 bg-[#A30029] hover:bg-[#850021] text-white text-xs font-semibold rounded-lg transition"
              >
                Đến thanh toán
              </Link>
              <button
                type="button"
                onClick={() => setRestoredCouponCode(null)}
                className="p-1.5 text-emerald-700 hover:text-emerald-950 rounded-lg hover:bg-emerald-100 transition cursor-pointer"
                aria-label="Đóng thông báo mã giảm giá"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Banner khuyến khích khách chưa đăng nhập đăng nhập sớm để nhận ưu đãi */}
        {!user && showGuestPrompt && (
          <div className="bg-gradient-to-r from-red-50 via-rose-50 to-amber-50 border border-red-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm animate-in fade-in duration-300">
            <div className="flex items-start sm:items-center gap-3.5">
              <div className="w-10 h-10 rounded-full bg-[#A30029] text-white flex items-center justify-center shrink-0 shadow-xs">
                <Gift className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-bold text-[#181d26]">Chào bạn mới! Nhận ngay ưu đãi:</span>
                  <span className="text-xs font-extrabold px-2 py-0.5 bg-[#A30029] text-white rounded-full">
                    Giảm 20.000đ
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-[#41454d] mt-0.5">
                  Đăng nhập tài khoản sớm để áp dụng voucher ưu đãi cho đơn hàng đầu tiên, tích điểm hạng thành viên và lưu địa chỉ nhận hàng.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2.5 shrink-0 self-end sm:self-center">
              <Link
                href="/login?redirect=/menu"
                className="px-4 py-2 bg-[#A30029] hover:bg-[#850021] text-white text-xs sm:text-sm font-semibold rounded-lg shadow-xs transition hover:scale-105 active:scale-95 cursor-pointer"
              >
                Đăng nhập ngay
              </Link>
              <button
                type="button"
                onClick={() => {
                  setShowGuestPrompt(false);
                  sessionStorage.setItem('noonee_dismiss_guest_prompt', 'true');
                }}
                className="px-3 py-2 text-xs sm:text-sm text-[#9297a0] hover:text-[#181d26] transition font-medium cursor-pointer"
              >
                Để sau
              </button>
            </div>
          </div>
        )}
        {/* Thanh tìm kiếm, lọc và sắp xếp món ăn */}
        <div className="bg-white rounded-[10px] border border-[#dddddd] p-5 space-y-4 shadow-xs">
          <div className="flex flex-col md:flex-row gap-4 items-center justify-between">
            {/* Ô nhập từ khóa tìm kiếm món ăn */}
            <div className="relative w-full md:w-96">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#9297a0]" />
              <input
                type="text"
                placeholder="Tìm món ăn, cơm tấm, bún phở, trà..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full h-11 pl-10 pr-10 text-[14px] text-[#181d26] bg-white border border-[#dddddd] rounded-[6px] focus:outline-none focus:border-[#A30029] focus:ring-1 focus:ring-[#A30029] transition"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-gray-600 rounded-full hover:bg-gray-100 transition cursor-pointer"
                  aria-label="Xóa tìm kiếm"
                  title="Xóa tìm kiếm"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Nút lọc món nổi bật và danh sách chọn kiểu sắp xếp */}
            <div className="flex items-center gap-2 sm:gap-3 w-full md:w-auto justify-between md:justify-end">
              <button
                onClick={() => setOnlyDeals(!onlyDeals)}
                className={`h-11 px-3 sm:px-4 rounded-[6px] text-[13px] font-semibold transition flex items-center gap-1.5 border cursor-pointer whitespace-nowrap shrink-0 ${onlyDeals
                  ? 'bg-[#A30029] text-white border-[#A30029] shadow-xs'
                  : 'bg-white text-[#A30029] border-[#fecdd3] hover:bg-[#fff1f2]'
                  }`}
              >
                <Tag className="w-3.5 h-3.5 shrink-0" />
                <span>Món nổi bật</span>
              </button>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
                className="h-11 min-w-0 flex-1 sm:flex-none text-[13px] bg-white border border-[#dddddd] rounded-[6px] pl-2.5 pr-7 sm:px-3 text-[#181d26] font-medium focus:outline-none focus:border-[#A30029] cursor-pointer shadow-2xs truncate"
              >
                <option value="best-seller">🔥 Sắp xếp: Bán chạy & Đánh giá</option>
                <option value="price-asc">💰 Giá: Thấp đến cao</option>
                <option value="price-desc">💎 Giá: Cao đến thấp</option>
              </select>
            </div>
          </div>

          {/* Thanh nút lọc theo danh mục (vuốt ngang trên di động, căn giữa trên màn hình lớn) */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1 sm:py-2 px-0.5 sm:justify-center sm:flex-wrap border-t border-[#dddddd]">
            <button
              onClick={() => {
                setSelectedCategory(null);
                setOnlyDeals(false);
              }}
              className={`relative h-9 px-3.5 sm:px-4 rounded-lg text-xs sm:text-[13px] font-semibold shrink-0 transition-colors cursor-pointer ${selectedCategory === null && !onlyDeals
                ? 'text-white'
                : 'bg-white border border-[#dddddd] text-[#333840] hover:bg-[#fff1f2] hover:border-[#fecdd3]'
                }`}
            >
              {selectedCategory === null && !onlyDeals && (
                <motion.span
                  layoutId="menuCategoryPill"
                  transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                  className="absolute inset-0 bg-[#A30029] rounded-lg shadow-xs"
                />
              )}
              <span className="relative z-10">Tất cả món ({branchProductsCount})</span>
            </button>
            {categories.map((cat) => {
              const isActive = selectedCategory === cat.id && !onlyDeals;
              return (
                <button
                  key={cat.id}
                  onClick={() => {
                    setSelectedCategory(cat.id);
                    setOnlyDeals(false);
                  }}
                  className={`relative h-9 px-3.5 sm:px-4 rounded-lg text-xs sm:text-[13px] font-semibold shrink-0 transition-colors cursor-pointer ${isActive
                    ? 'text-white'
                    : 'bg-white border border-[#dddddd] text-[#333840] hover:bg-[#fff1f2] hover:border-[#fecdd3]'
                    }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="menuCategoryPill"
                      transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                      className="absolute inset-0 bg-[#A30029] rounded-lg shadow-xs"
                    />
                  )}
                  <span className="relative z-10">{cat.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Lưới sản phẩm / khung xương chờ tải / trạng thái không tìm thấy món */}
        {isLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-6 py-4 sm:py-8">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => (
              <div key={n} className="bg-white rounded-[10px] p-3 sm:p-4 border border-[#dddddd] animate-pulse space-y-2 sm:space-y-3">
                <div className="aspect-square bg-[#f8fafc] rounded-[6px]" />
                <div className="h-3 sm:h-4 bg-gray-200 rounded w-3/4" />
                <div className="h-2.5 sm:h-3 bg-gray-100 rounded w-1/2" />
                <div className="h-7 sm:h-9 bg-gray-200 rounded mt-2 sm:mt-4" />
              </div>
            ))}
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="bg-white rounded-[12px] border border-[#dddddd] p-12 text-center space-y-4 my-8">
            <div className="w-12 h-12 rounded-[10px] bg-[#fff1f2] border border-[#fecdd3] text-[#A30029] flex items-center justify-center mx-auto">
              <UtensilsCrossed className="w-6 h-6" />
            </div>
            <h3 className="text-[18px] font-semibold text-[#181d26]">Không tìm thấy món ăn phù hợp</h3>
            <p className="text-[14px] text-[#41454d] max-w-sm mx-auto">
              Vui lòng thử tìm kiếm với từ khóa khác hoặc bấm nút bên dưới để xem lại toàn bộ thực đơn.
            </p>
            <button
              onClick={() => {
                setSearchQuery('');
                setSelectedCategory(null);
                setOnlyDeals(false);
                setCurrentPage(1);
              }}
              className="h-10 px-5 bg-[#A30029] hover:bg-[#850021] text-white text-[13px] font-semibold rounded-[6px] transition"
            >
              Xem tất cả món
            </button>
          </div>
        ) : (
          <div id="menu-product-grid" className="scroll-mt-8 space-y-6">
            {/* Thanh trạng thái hiển thị trang hiện tại và tổng số món */}
            <div className="flex items-center justify-between text-[12px] sm:text-[13px] text-[#475569] px-1">
              <span>
                Hiển thị trang <strong className="text-[#A30029] font-bold">{currentPage}</strong> / {totalPages} (Tổng {filteredProducts.length} món)
              </span>
              {onlyDeals && (
                <span className="text-[#A30029] font-semibold flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5" />
                  Đang lọc món nổi bật
                </span>
              )}
            </div>

            {/* Lưới 4 cột x 2 dòng (8 món/trang) kèm hiệu ứng chuyển đổi mượt mà */}
            <AnimatePresence mode="wait">
              <motion.div
                key={`${selectedCategory ?? 'all'}-${onlyDeals}-${sortBy}-${currentPage}-${currentBranch.id}`}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.22, ease: 'easeOut' }}
                className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-6 min-h-[380px]"
              >
                {currentProducts.map((product, idx) => (
                  <motion.div
                    key={product.id}
                    initial={{ opacity: 0, y: 16 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.28, delay: (idx % 4) * 0.045, ease: 'easeOut' }}
                  >
                    <ProductCard
                      product={product}
                      badgeText={product.isFeatured ? 'Nổi bật' : 'Món ngon'}
                    />
                  </motion.div>
                ))}
              </motion.div>
            </AnimatePresence>

            {/* Thanh điều hướng phân trang */}
            {totalPages > 1 && (
              <div className="pt-8 pb-2 flex items-center justify-center border-t border-[#dddddd]">
                <div className="flex items-center gap-1.5 flex-wrap justify-center">
                  <button
                    type="button"
                    onClick={() => handlePageChange(currentPage - 1)}
                    disabled={currentPage === 1}
                    className="h-9 px-3 bg-white border border-[#dddddd] text-[#181d26] text-[13px] font-medium rounded-[6px] hover:bg-[#f8fafc] disabled:opacity-40 disabled:cursor-not-allowed transition flex items-center gap-1 cursor-pointer shadow-2xs"
                    aria-label="Trang trước"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span className="hidden sm:inline">Trước</span>
                  </button>

                  {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNum) => {
                    const isCurrent = pageNum === currentPage;
                    const isNearCurrent = Math.abs(pageNum - currentPage) <= 1;
                    const isFirst = pageNum === 1;
                    const isLast = pageNum === totalPages;

                    if (!isNearCurrent && !isFirst && !isLast) {
                      if (pageNum === currentPage - 2 || pageNum === currentPage + 2) {
                        return (
                          <span key={pageNum} className="w-7 text-center text-gray-400 text-xs">
                            ...
                          </span>
                        );
                      }
                      return null;
                    }

                    return (
                      <button
                        key={pageNum}
                        type="button"
                        onClick={() => handlePageChange(pageNum)}
                        className={`min-w-9 h-9 px-2.5 rounded-[6px] text-[13px] font-semibold transition cursor-pointer shadow-2xs ${isCurrent
                          ? 'bg-[#A30029] text-white shadow-xs'
                          : 'bg-white border border-[#dddddd] text-[#333840] hover:bg-[#fff1f2] hover:border-[#fecdd3]'
                          }`}
                      >
                        {pageNum}
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    onClick={() => handlePageChange(currentPage + 1)}
                    disabled={currentPage === totalPages}
                    className="h-9 px-3 bg-white border border-[#dddddd] text-[#181d26] text-[13px] font-medium rounded-[6px] hover:bg-[#f8fafc] disabled:opacity-40 disabled:cursor-not-allowed transition flex items-center gap-1 cursor-pointer shadow-2xs"
                    aria-label="Trang sau"
                  >
                    <span className="hidden sm:inline">Sau</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Nút cuộn lên đầu trang (đặt bên trái để tránh đè lên Chatbot ở góc phải) */}
      {showScrollTop && (
        <button
          type="button"
          onClick={scrollToTop}
          className="fixed bottom-20 sm:bottom-6 left-4 sm:left-6 z-40 p-3 rounded-full bg-[#181d26] text-white hover:bg-[#A30029] shadow-xl hover:scale-105 active:scale-95 transition-all duration-200 cursor-pointer animate-in fade-in"
          aria-label="Cuộn lên đầu trang"
          title="Cuộn lên đầu trang"
        >
          <ArrowUp className="w-5 h-5" />
        </button>
      )}
    </div>
  );
}

/**
 * Component trang `/menu` được bọc trong `Suspense` để hỗ trợ `useSearchParams()`
 * theo yêu cầu của Next.js App Router.
 */
export default function MenuPage() {
  return (
    <Suspense fallback={<div className="p-16 text-center text-[14px] text-[#9297a0]">Đang tải thực đơn...</div>}>
      <MenuPageContent />
    </Suspense>
  );
}
