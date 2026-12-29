'use client';

/**
 * Component thao tác đặt món trên trang chi tiết sản phẩm (ProductDetailActions).
 * Thuộc tính năng: Chi tiết món ăn & Giỏ hàng của NooNee Food.
 * Cho phép chọn topping, nhập ghi chú món, điều chỉnh số lượng, kiểm tra chi nhánh phục vụ,
 * thêm vào giỏ hàng hoặc chuyển thẳng đến trang thanh toán.
 */

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  CiCirclePlus as Plus,
  CiCircleMinus as Minus,
  CiShoppingBasket as ShoppingBag,
  CiCircleCheck as Check,
  CiSquareCheck as CheckSquare,
  CiStop1 as Square,
  CiEdit as PenLine,
  CiStar as Sparkles,
  CiCircleChevRight as ArrowRight,
} from 'react-icons/ci';
import { Product, ProductTopping } from '@/types';
import { useCart } from '@/context/CartContext';
import { useBranch } from '@/context/BranchContext';
import { isProductAvailableAtBranch } from '@/lib/cartUtils';
import { formatVND } from '@/lib/utils';
import { getAvailableToppings } from '@/components/ProductOptionsModal';

/**
 * Hiển thị bộ chọn topping, ghi chú món ăn, bộ đếm số lượng và nút Thêm vào giỏ / Mua ngay.
 * @param product - Thông tin chi tiết món ăn đang xem.
 */
export default function ProductDetailActions({ product }: { product: Product }) {
  const router = useRouter();
  const { addToCart } = useCart();
  const { currentBranch, selectBranch } = useBranch();
  // Trạng thái cấu hình món ăn do người dùng lựa chọn
  const [quantity, setQuantity] = useState(1);
  const [selectedToppings, setSelectedToppings] = useState<ProductTopping[]>([]);
  const [itemNote, setItemNote] = useState('');
  const [added, setAdded] = useState(false);

  // Kiểm tra món ăn có được phục vụ tại chi nhánh hiện tại hay không
  const isServedAtCurrentBranch = isProductAvailableAtBranch(product, currentBranch.id);
  const requiredBranchLabel =
    product.branchId === 2 ? 'Cơ sở 2 (269 Cầu Giấy)' : 'Cơ sở 1 (120 Yên Lãng)';

  // Lấy danh sách topping khả dụng tương ứng với món ăn
  const toppings: ProductTopping[] = getAvailableToppings(product);

  // Bật/tắt lựa chọn một topping trong danh sách đã chọn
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

  // Tính tổng tiền topping, đơn giá 1 phần và tổng tiền theo số lượng
  const toppingsTotal = selectedToppings.reduce((sum, t) => sum + (t.price || 0), 0);
  const itemUnitPrice = product.price + toppingsTotal;
  const totalPrice = itemUnitPrice * quantity;

  // Thêm món vào giỏ hàng và hiển thị trạng thái "Đã thêm" trong 2 giây
  const handleAdd = () => {
    addToCart(product, quantity, selectedToppings, itemNote.trim());
    setAdded(true);
    setTimeout(() => setAdded(false), 2000);
  };

  // Thêm món vào giỏ hàng và điều hướng ngay tới trang thanh toán
  const handleBuyNow = () => {
    addToCart(product, quantity, selectedToppings, itemNote.trim());
    router.push('/checkout');
  };

  return (
    <div className="space-y-6 pt-6 border-t border-[#dddddd]">
      {/* 1. Khu vực chọn topping & tùy chọn thêm */}
      {toppings.length > 0 && (
        <div className="space-y-3 bg-[#f8fafc] p-4 sm:p-5 rounded-[10px] border border-[#dddddd]">
          <div className="flex items-center justify-between">
            <h3 className="text-[14px] font-semibold text-[#181d26] flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-[#A30029]" />
              <span>Tùy chọn:</span>
            </h3>
            <span className="text-[11px] text-[#9297a0]">Chọn không giới hạn</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            {toppings.map((top) => {
              const isSelected = selectedToppings.some((t) => t.id === top.id);
              return (
                <button
                  key={top.id}
                  type="button"
                  onClick={() => toggleTopping(top)}
                  className={`flex items-center justify-between p-3 rounded-[8px] border text-left transition cursor-pointer text-[13px] ${
                    isSelected
                      ? 'bg-white border-[#A30029] text-[#181d26] shadow-xs'
                      : 'bg-white border-[#dddddd] text-[#41454d] hover:border-[#fecdd3]'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    {isSelected ? (
                      <CheckSquare className="w-4 h-4 text-[#A30029] shrink-0" />
                    ) : (
                      <Square className="w-4 h-4 text-gray-300 shrink-0" />
                    )}
                    <span className={isSelected ? 'font-semibold text-[#181d26]' : 'font-normal'}>
                      {top.name}
                    </span>
                  </div>
                  <span className={`text-[12px] font-semibold shrink-0 ml-2 ${
                    top.price > 0 ? (isSelected ? 'text-[#A30029]' : 'text-[#41454d]') : 'text-[#16a34a]'
                  }`}>
                    {top.price > 0 ? `+${formatVND(top.price)}` : 'Miễn phí'}
                  </span>
                </button>
              );
            })}
          </div>

          {selectedToppings.length > 0 && (
            <div className="flex items-center justify-between pt-2 border-t border-[#dddddd] text-[12px]">
              <span className="text-[#41454d]">
                Đã chọn {selectedToppings.length} món thêm:
              </span>
              <span className="font-bold text-[#A30029]">
                +{formatVND(toppingsTotal)} / phần
              </span>
            </div>
          )}
        </div>
      )}

      {/* 2. Ô nhập ghi chú riêng cho món ăn */}
      <div className="space-y-1.5">
        <label className="text-[13px] font-semibold text-[#181d26] flex items-center gap-1.5">
          <PenLine className="w-3.5 h-3.5 text-[#A30029]" />
          <span>Ghi chú:</span>
        </label>
        <input
          type="text"
          placeholder="Ví dụ: Không lấy hành lá, ít cay, nhiều mỡ hành, sốt để riêng..."
          value={itemNote}
          onChange={(e) => setItemNote(e.target.value)}
          maxLength={200}
          className="w-full h-10 px-3.5 bg-white border border-[#dddddd] rounded-[6px] text-[13px] text-[#181d26] placeholder-[#9297a0] focus:outline-none focus:border-[#A30029]"
        />
      </div>

      {/* 3. Thanh điều chỉnh số lượng, hiển thị tổng tiền và nút đặt món (hoặc cảnh báo sai chi nhánh) */}
      {!isServedAtCurrentBranch ? (
        <div className="bg-amber-50 p-4 rounded-[10px] border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-[13px] text-amber-900">
            Món này chỉ phục vụ tại <strong>{requiredBranchLabel}</strong> (bạn đang chọn{' '}
            <strong>{currentBranch.shortName}</strong>).
          </div>
          {product.branchId && (
            <button
              type="button"
              onClick={() => selectBranch(product.branchId!)}
              className="h-10 px-4 rounded-[8px] bg-[#A30029] hover:bg-[#850021] text-white font-semibold text-[13px] shrink-0 cursor-pointer transition"
            >
              Chuyển sang {product.branchId === 2 ? 'Cơ sở 2' : 'Cơ sở 1'}
            </button>
          )}
        </div>
      ) : (
      <div className="bg-[#fff1f2]/40 p-4 rounded-[10px] border border-[#fecdd3] flex flex-col gap-3.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <div className="text-[12px] text-[#41454d]">
            Đơn giá: <strong className="text-[#181d26] font-bold">{formatVND(itemUnitPrice)}</strong>
            {toppingsTotal > 0 && (
              <span className="text-[11px] text-[#9297a0] ml-1">
                (Gốc: {formatVND(product.price)} + Topping: {formatVND(toppingsTotal)})
              </span>
            )}
          </div>
          <div className="text-xl sm:text-2xl font-bold text-[#A30029] whitespace-nowrap">
            Tổng: {formatVND(totalPrice)}
          </div>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 sm:gap-3 w-full">
          {/* Bộ tăng/giảm số lượng món */}
          <div className="flex items-center border border-[#dddddd] rounded-[6px] bg-white h-11 px-1 shrink-0">
            <button
              type="button"
              onClick={() => setQuantity(Math.max(1, quantity - 1))}
              className="p-2 text-[#41454d] hover:text-[#A30029] transition cursor-pointer"
              aria-label="Giảm số lượng"
            >
              <Minus className="w-4 h-4" />
            </button>
            <span className="w-8 sm:w-9 text-center text-[14px] sm:text-[15px] font-bold text-[#181d26]">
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

          {/* Nút thêm món vào giỏ hàng */}
          <button
            type="button"
            onClick={handleAdd}
            disabled={!product.isAvailable}
            className={`h-11 px-3.5 sm:px-4 rounded-[8px] font-semibold text-[13px] border border-[#dddddd] bg-white hover:border-[#A30029] text-[#181d26] flex-1 sm:flex-initial flex items-center justify-center gap-1.5 transition cursor-pointer shadow-xs shrink-0 whitespace-nowrap ${
              !product.isAvailable ? 'opacity-50 cursor-not-allowed' : ''
            }`}
          >
            {added ? (
              <>
                <Check className="w-4 h-4 text-[#006400]" />
                <span className="text-[#006400]">Đã thêm</span>
              </>
            ) : (
              <>
                <ShoppingBag className="w-4 h-4 text-[#A30029]" />
                <span>Thêm vào giỏ</span>
              </>
            )}
          </button>

          {/* Nút mua ngay chuyển thẳng tới trang thanh toán */}
          <button
            type="button"
            onClick={handleBuyNow}
            disabled={!product.isAvailable}
            className={`h-11 px-4 sm:px-6 rounded-[8px] font-semibold text-[13px] sm:text-[14px] flex-1 flex items-center justify-center gap-1.5 transition cursor-pointer shadow-xs whitespace-nowrap ${
              !product.isAvailable
                ? 'bg-[#f8fafc] text-[#9297a0] border border-[#dddddd] cursor-not-allowed'
                : 'bg-[#A30029] hover:bg-[#850021] active:bg-[#6e001b] text-white'
            }`}
          >
            <ArrowRight className="w-4 h-4 shrink-0" />
            <span className="truncate">
              {product.isAvailable ? `Mua ngay` : 'Hết hàng'}
            </span>
          </button>
        </div>
      </div>
      )}
    </div>
  );
}
