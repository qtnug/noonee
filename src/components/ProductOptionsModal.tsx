'use client';

/**
 * Component Modal tùy chọn món ăn (topping, ghi chú khẩu vị, số lượng) của NooNee Food.
 * Render qua React Portal vào document.body, kiểm tra chi nhánh phục vụ hiện tại,
 * hỗ trợ thêm vào giỏ hàng kèm thông báo toast hoặc chuyển thẳng sang trang thanh toán.
 */

import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import {
  CiCircleRemove as X,
  CiCirclePlus as Plus,
  CiCircleMinus as Minus,
  CiShoppingBasket as ShoppingBag,
  CiCircleCheck as Check,
  CiSquareCheck as CheckSquare,
  CiStop1 as Square,
  CiStar as Sparkles,
  CiStar as Zap,
} from 'react-icons/ci';
import { Product, ProductTopping } from '@/types';
import { formatVND } from '@/lib/utils';
import { useCart } from '@/context/CartContext';
import { useBranch } from '@/context/BranchContext';
import { isProductAvailableAtBranch } from '@/lib/cartUtils';
import { useToast } from '@/context/ToastContext';

/**
 * Lấy danh sách topping hợp lệ của một món ăn (trả về mảng rỗng nếu món không có topping).
 */
export function getAvailableToppings(product: Product): ProductTopping[] {
  if (product.toppings && Array.isArray(product.toppings) && product.toppings.length > 0) {
    return product.toppings;
  }
  return [];
}

/** Props đầu vào cho component ProductOptionsModal. */
interface ProductOptionsModalProps {
  product: Product;
  isOpen: boolean;
  onClose: () => void;
}

/**
 * Modal cho phép thực khách chọn topping, nhập ghi chú món ăn, điều chỉnh số lượng
 * và thêm vào giỏ hoặc mua ngay (có kiểm tra món có bán tại cơ sở đang chọn hay không).
 */
export default function ProductOptionsModal({
  product,
  isOpen,
  onClose,
}: ProductOptionsModalProps) {
  const router = useRouter();
  const { addToCart, setIsCartOpen } = useCart();
  const { currentBranch, selectBranch } = useBranch();
  const toast = useToast();
  // Kiểm tra xem món này có đang phục vụ tại cơ sở khách hàng đã chọn hay không
  const isServedAtCurrentBranch = isProductAvailableAtBranch(product, currentBranch.id);
  const [mounted, setMounted] = useState(false);
  const [quantity, setQuantity] = useState(1);
  const [selectedToppings, setSelectedToppings] = useState<ProductTopping[]>([]);
  const [itemNote, setItemNote] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Danh sách topping khả dụng của món ăn hiện tại
  const availableToppings = getAvailableToppings(product);

  // Đánh dấu đã mount ở phía client để dùng createPortal an toàn với SSR
  useEffect(() => {
    setMounted(true);
  }, []);

  // Đặt lại số lượng, topping, ghi chú và khóa cuộn trang nền mỗi khi mở modal
  useEffect(() => {
    if (isOpen) {
      setQuantity(1);
      setSelectedToppings([]);
      setItemNote('');
      setIsSubmitting(false);
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }
    return () => {
      document.body.style.overflow = 'unset';
    };
  }, [isOpen]);

  // Lắng nghe phím ESC để đóng modal nhanh
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!mounted) return null;

  // Bật/tắt một topping trong danh sách lựa chọn
  const toggleTopping = (topping: ProductTopping) => {
    setSelectedToppings((prev) => {
      const exists = prev.some((t) => t.id === topping.id);
      if (exists) {
        return prev.filter((t) => t.id !== topping.id);
      } else {
        return [...prev, topping];
      }
    });
  };

  // Tính tổng tiền topping, đơn giá một phần và tổng tiền theo số lượng
  const toppingsTotal = selectedToppings.reduce((sum, t) => sum + (t.price || 0), 0);
  const unitPrice = product.price + toppingsTotal;
  const totalPrice = unitPrice * quantity;

  // Xác nhận thêm món vào giỏ hàng, đóng modal và hiện thông báo toast có nút mở giỏ
  const handleConfirmAdd = () => {
    setIsSubmitting(true);
    addToCart(product, quantity, selectedToppings, itemNote.trim());

    // Đóng modal và hiển thị toast kèm nút thao tác nhanh mở ngăn kéo giỏ hàng
    setTimeout(() => {
      setIsSubmitting(false);
      onClose();
      toast.success(
        `Đã thêm ${quantity > 1 ? `${quantity}x ` : ''}${product.name} vào giỏ hàng`,
        {
          label: 'Xem giỏ hàng',
          onClick: () => setIsCartOpen(true),
        },
        'Đã thêm vào giỏ'
      );
    }, 200);
  };

  // Thêm món vào giỏ hàng và điều hướng ngay tới trang thanh toán
  const handleBuyNow = () => {
    setIsSubmitting(true);
    addToCart(product, quantity, selectedToppings, itemNote.trim());
    onClose();
    router.push('/checkout');
  };

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/55 backdrop-blur-xs"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: 36, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.97 }}
            transition={{ type: 'spring', damping: 28, stiffness: 360 }}
            className="bg-white w-full sm:max-w-lg rounded-t-[20px] sm:rounded-[16px] border border-[#dddddd] shadow-2xl flex flex-col max-h-[85vh] sm:max-h-[90vh] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
        {/* Thanh kéo trang trí trên màn hình điện thoại */}
        <div className="sm:hidden flex items-center justify-center pt-2.5 pb-1 bg-white">
          <div className="w-10 h-1 bg-gray-300 rounded-full" />
        </div>

        {/* Phần đầu Modal: ảnh thu nhỏ, tên, giá gốc và nút đóng */}
        <div className="p-3.5 sm:p-5 border-b border-[#dddddd] bg-white sticky top-0 z-10">
          <div className="flex items-start justify-between gap-3">
            <div className="flex gap-3.5 items-center">
              {/* Ảnh thu nhỏ món ăn */}
              <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-[10px] overflow-hidden bg-[#fff1f2]/20 border border-[#dddddd] shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={product.image}
                  alt={product.name}
                  className="w-full h-full object-cover"
                />
              </div>

              {/* Tên và giá cơ bản của món */}
              <div className="space-y-1 min-w-0">
                <h3 className="text-[16px] sm:text-[18px] font-semibold text-[#181d26] leading-snug line-clamp-1">
                  {product.name}
                </h3>
                <div className="text-[15px] font-bold text-[#A30029]">
                  {formatVND(product.price)}
                </div>
              </div>
            </div>

            {/* Nút đóng modal */}
            <button
              onClick={onClose}
              className="p-1.5 rounded-[8px] text-[#9297a0] hover:text-[#181d26] hover:bg-[#f8fafc] border border-transparent hover:border-[#dddddd] transition"
              aria-label="Đóng"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {product.description && (
            <p className="text-[12px] text-[#41454d] line-clamp-2 mt-3 pt-2.5 border-t border-[#dddddd]/60">
              {product.description}
            </p>
          )}
        </div>

        {/* Thân Modal (cuộn dọc): chọn topping và ghi chú món ăn */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
          {/* 1. Bộ chọn topping đi kèm */}
          {availableToppings.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-[13px] font-semibold text-[#181d26] flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-[#A30029]" />
                  <span>Tùy chọn món thêm / Topping:</span>
                </h4>
                <span className="text-[11px] text-[#9297a0]">Tùy chọn không bắt buộc</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {availableToppings.map((top) => {
                  const isSelected = selectedToppings.some((t) => t.id === top.id);
                  return (
                    <button
                      key={top.id}
                      type="button"
                      onClick={() => toggleTopping(top)}
                      className={`flex items-center justify-between p-2.5 rounded-[8px] border text-left transition cursor-pointer text-[13px] ${
                        isSelected
                          ? 'bg-[#fff1f2]/30 border-[#A30029] text-[#181d26] shadow-2xs'
                          : 'bg-white border-[#dddddd] text-[#41454d] hover:border-[#fecdd3]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0 pr-1">
                        {isSelected ? (
                          <CheckSquare className="w-4 h-4 text-[#A30029] shrink-0" />
                        ) : (
                          <Square className="w-4 h-4 text-gray-300 shrink-0" />
                        )}
                        <span className={`truncate ${isSelected ? 'font-semibold text-[#181d26]' : 'font-normal'}`}>
                          {top.name}
                        </span>
                      </div>
                      <span
                        className={`text-[12px] font-semibold shrink-0 ${
                          top.price > 0
                            ? isSelected
                              ? 'text-[#A30029]'
                              : 'text-[#41454d]'
                            : 'text-[#16a34a]'
                        }`}
                      >
                        {top.price > 0 ? `+${formatVND(top.price)}` : 'Miễn phí'}
                      </span>
                    </button>
                  );
                })}
              </div>

              {selectedToppings.length > 0 && (
                <div className="flex items-center justify-between pt-2 text-[12px] text-[#41454d] bg-[#f8fafc] px-3 py-1.5 rounded-[6px] border border-[#dddddd]">
                  <span>Đã chọn {selectedToppings.length} topping:</span>
                  <span className="font-bold text-[#A30029]">
                    +{formatVND(toppingsTotal)} / phần
                  </span>
                </div>
              )}
            </div>
          )}

          {/* 2. Ghi chú khẩu vị riêng cho món */}
          <div className="space-y-2 pt-3 border-t border-[#dddddd]">
            <label className="text-[13px] font-semibold text-[#181d26]">
              <span>Ghi chú:</span>
            </label>
            <input
              type="text"
              placeholder="Ví dụ: Ít cay, không hành lá, nước mắm riêng, nhiều mỡ hành..."
              value={itemNote}
              onChange={(e) => setItemNote(e.target.value)}
              maxLength={150}
              className="w-full h-10 px-3 bg-white border border-[#dddddd] rounded-[8px] text-[13px] text-[#181d26] placeholder-[#9297a0] focus:outline-none focus:border-[#A30029] focus:ring-1 focus:ring-[#A30029] transition"
            />
          </div>
        </div>

        {/* Chân Modal: bộ chọn số lượng và cụm nút hành động */}
        <div className="p-4 sm:p-5 border-t border-[#dddddd] bg-[#f8fafc] sticky bottom-0">
          <div className="flex items-center justify-between gap-3 mb-3">
            <div>
              <span className="text-[11px] text-[#9297a0] block">Đơn giá một phần:</span>
              <span className="text-[14px] font-semibold text-[#181d26]">
                {formatVND(unitPrice)}
              </span>
            </div>

            {/* Bộ tăng/giảm số lượng món */}
            <div className="flex items-center border border-[#dddddd] rounded-[8px] bg-white h-10 px-1 shadow-xs">
              <button
                type="button"
                onClick={() => setQuantity(Math.max(1, quantity - 1))}
                className="p-2 text-[#41454d] hover:text-[#A30029] transition cursor-pointer"
                aria-label="Giảm số lượng"
              >
                <Minus className="w-4 h-4" />
              </button>
              <span className="w-8 text-center text-[15px] font-bold text-[#181d26]">
                {quantity}
              </span>
              <button
                type="button"
                onClick={() => setQuantity(quantity + 1)}
                className="p-2 text-[#41454d] hover:text-[#A30029] transition cursor-pointer"
                aria-label="Tăng số lượng"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Cảnh báo đổi cơ sở nếu món không phục vụ tại chi nhánh hiện tại, ngược lại hiện nút Thêm vào giỏ & Mua ngay */}
          {!isServedAtCurrentBranch ? (
            <div className="bg-amber-50 border border-amber-200 rounded-[10px] p-3 flex items-center justify-between gap-2 text-[12px] text-amber-900">
              <span>
                Món này chỉ bán tại{' '}
                <strong>
                  {product.branchId === 2 ? 'Cơ sở 2 (269 Cầu Giấy)' : 'Cơ sở 1 (120 Yên Lãng)'}
                </strong>
              </span>
              {product.branchId && (
                <button
                  type="button"
                  onClick={() => selectBranch(product.branchId!)}
                  className="px-3 py-1.5 rounded-lg bg-[#A30029] hover:bg-[#850021] text-white font-semibold shrink-0 cursor-pointer transition"
                >
                  Đổi sang CS{product.branchId}
                </button>
              )}
            </div>
          ) : (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleConfirmAdd}
              disabled={!product.isAvailable || isSubmitting}
              className={`flex-1 h-11 px-3 rounded-[10px] text-[13px] sm:text-[14px] font-semibold transition flex items-center justify-center gap-1.5 border border-[#dddddd] bg-white hover:bg-rose-50/60 text-[#181d26] hover:border-[#A30029] cursor-pointer disabled:opacity-50`}
            >
              {isSubmitting ? (
                <>
                  <Check className="w-4 h-4 text-[#006400]" />
                  <span>Đã thêm!</span>
                </>
              ) : (
                <>
                  <ShoppingBag className="w-4 h-4 text-[#A30029]" />
                  <span>Thêm vào giỏ</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleBuyNow}
              disabled={!product.isAvailable || isSubmitting}
              className="btn-shine flex-1 h-11 px-3 rounded-[10px] text-[13px] sm:text-[14px] font-semibold transition flex items-center justify-center gap-1.5 shadow-sm bg-[#A30029] hover:bg-[#850021] active:scale-[0.98] text-white cursor-pointer disabled:opacity-50"
            >
              <Zap className="w-4 h-4" />
              <span>Mua ngay • {formatVND(totalPrice)}</span>
            </button>
          </div>
          )}
        </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
