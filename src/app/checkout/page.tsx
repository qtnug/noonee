'use client';

/**
 * Trang Thanh toán & Đặt hàng (/checkout) của NooNee Food.
 * Hỗ trợ luồng đặt đơn cá nhân và đặt đơn nhóm (thông qua `groupCode`),
 * tính khoảng cách giao hàng Goong trong bán kính 15km, áp dụng hệ thống 2 mã ưu đãi
 * (1 mã giảm đồ ăn + 1 mã freeship), trừ ví ảo NooNee Pay và chọn thanh toán VietQR hoặc COD.
 */

import React, { useState, useEffect, useMemo, useCallback, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  CiBarcode as QrCode,
  CiMoneyBill as Banknote,
  CiCircleCheck as ShieldCheck,
  CiCircleChevLeft as ArrowLeft,
  CiCircleChevRight as ArrowRight,
  CiRedo as Loader2,
  CiShoppingTag as Tag,
  CiCircleCheck as CheckCircle,
  CiWallet as Wallet,
  CiCircleAlert as AlertCircle,
  CiUser as Users,
  CiStar as Sparkles,
  CiCircleRemove as X,
  CiDeliveryTruck as Truck,
} from 'react-icons/ci';
import { useCart } from '@/context/CartContext';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { formatVND } from '@/lib/utils';
import { validateCoupon } from '@/lib/coupons';
import { calculateOrderPricing } from '@/lib/orderRules';
import { getBranchById } from '@/lib/branches';
import { Coupon, GroupOrder, Product } from '@/types';
import { MembershipTierInfo } from '@/lib/membership';
import AddressAutocompleteInput from '@/components/AddressAutocompleteInput';
import { DistanceCalculationResult } from '@/lib/goong';
import { useBranch } from '@/context/BranchContext';

/**
 * Nội dung chính của trang thanh toán.
 * Quản lý thông tin người nhận, tính phí ship theo địa chỉ/chi nhánh,
 * kiểm tra hợp lệ mã giảm giá, tính toán hóa đơn và gửi đơn hàng lên `/api/orders`.
 */
function CheckoutContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Nếu có `groupCode` trên URL thì trang chạy ở chế độ thanh toán Đơn nhóm
  const groupCodeParam = searchParams.get('groupCode');

  const { cart, totalPrice, clearCart, isLoaded: isCartLoaded } = useCart();
  const { user, isLoading, getAuthHeader } = useAuth();
  const { currentBranch } = useBranch();
  const toast = useToast();

  // Trạng thái đơn nhóm và danh mục sản phẩm dùng để tra cứu category/featured khi kiểm tra coupon đơn nhóm
  const [groupOrder, setGroupOrder] = useState<GroupOrder | null>(null);
  const [groupCatalog, setGroupCatalog] = useState<Product[]>([]);
  const [isLoadingGroup, setIsLoadingGroup] = useState(false);

  // Thông tin người nhận và phương thức thanh toán
  const [customerName, setCustomerName] = useState(user?.fullName || '');
  const [customerPhone, setCustomerPhone] = useState(user?.phone || '');
  const [deliveryAddress, setDeliveryAddress] = useState(user?.address || '');
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'Sepay' | 'COD'>('Sepay');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Trạng thái mã giảm giá - hệ thống 2 khe: tối đa 1 mã giảm đồ ăn + 1 mã freeship
  const [couponInput, setCouponInput] = useState('');
  const [appliedFoodCoupon, setAppliedFoodCoupon] = useState<Coupon | null>(null);
  const [foodDiscountAmount, setFoodDiscountAmount] = useState(0);
  const [appliedFreeshipCoupon, setAppliedFreeshipCoupon] = useState<Coupon | null>(null);
  const [freeshipDiscountAmount, setFreeshipDiscountAmount] = useState(0);
  const [couponError, setCouponError] = useState('');
  const [couponSuccess, setCouponSuccess] = useState('');
  const [showCouponsList, setShowCouponsList] = useState(false);
  const [allCoupons, setAllCoupons] = useState<Coupon[]>([]);
  const [couponsLoading, setCouponsLoading] = useState(true);
  const [couponsError, setCouponsError] = useState('');
  const [isValidatingCoupon, setIsValidatingCoupon] = useState(false);
  // Biến `couponSlot` theo dõi khe mã ưu đãi mà người dùng đang mở modal để chọn
  const [couponSlot, setCouponSlot] = useState<'food' | 'freeship'>('food');
  const [isNewUser, setIsNewUser] = useState(true);
  const [tierInfo, setTierInfo] = useState<MembershipTierInfo | null>(null);
  const [walletBalance, setWalletBalance] = useState<number>(0);
  const [useWallet, setUseWallet] = useState<boolean>(false);
  // Trường honeypot ẩn dùng để phát hiện và chặn bot tự động submit form
  const [hpBotTrap, setHpBotTrap] = useState('');

  /**
   * Tải danh sách mã giảm giá đang kích hoạt từ cơ sở dữ liệu.
   */
  const fetchActiveCoupons = () => {
    setCouponsLoading(true);
    setCouponsError('');
    fetch('/api/coupons?active=true')
      .then((res) => res.json())
      .then((data) => {
        if (data.success && Array.isArray(data.data)) {
          setAllCoupons(data.data);
        } else {
          setCouponsError(data.message || 'Không thể tải mã giảm giá từ CSDL');
        }
      })
      .catch((err) => {
        console.error('Error loading coupons in checkout:', err);
        setCouponsError('Không thể kết nối máy chủ để tải mã giảm giá');
      })
      .finally(() => setCouponsLoading(false));
  };

  const restoredCouponRef = useRef(false);
  // Khôi phục mã giảm giá nếu khách quay lại từ giao dịch thanh toán bị hủy (chờ giỏ hàng, auth và đơn nhóm tải xong)
  useEffect(() => {
    if (restoredCouponRef.current || isLoading || isLoadingGroup || !isCartLoaded) return;
    if (groupCodeParam && !groupOrder) return;
    restoredCouponRef.current = true;
    try {
      const restored = localStorage.getItem('noonee_restored_coupon');
      if (restored) {
        localStorage.removeItem('noonee_restored_coupon');
        setTimeout(() => handleApplyCoupon(restored), 100);
      }
    } catch (e) {}
  }, [isLoading, isLoadingGroup, isCartLoaded, groupCodeParam, groupOrder]);

  // Tải danh sách mã giảm giá khả dụng ngay khi mở trang thanh toán
  useEffect(() => {
    fetchActiveCoupons();
  }, []);

  // Tải chi tiết Đơn nhóm và danh mục món ăn nếu URL có tham số groupCode
  useEffect(() => {
    if (groupCodeParam) {
      setIsLoadingGroup(true);
      fetch(`/api/group/${groupCodeParam}`, { cache: 'no-store' })
        .then(async (r) => {
          const d = await r.json().catch(() => null);
          if (!r.ok || !d?.success || !d?.data) {
            setErrorMsg(d?.message || 'Không thể tải thông tin đơn nhóm');
            return;
          }
          setGroupOrder(d.data);
          // Điền sẵn tên trưởng nhóm làm người nhận nếu ô họ tên đang trống
          if (!customerName && d.data.hostName) {
            setCustomerName(d.data.hostName);
          }
        })
        .catch((err) => {
          console.error('Error fetching group order in checkout:', err);
          setErrorMsg('Không thể kết nối máy chủ để tải thông tin đơn nhóm');
        })
        .finally(() => setIsLoadingGroup(false));

      // Tải danh mục món để lấy thông tin categoryId/isFeatured cho việc kiểm tra điều kiện mã giảm giá
      fetch('/api/products?limit=200')
        .then((r) => r.json())
        .then((d) => {
          if (d?.success && Array.isArray(d.data)) {
            setGroupCatalog(d.data);
          }
        })
        .catch(() => {});
    }
  }, [groupCodeParam]);

  // Đồng bộ thông tin người dùng, kiểm tra trạng thái khách hàng mới, hạng thành viên và số dư ví
  useEffect(() => {
    if (user?.id) {
      if (!customerName) setCustomerName(user.fullName || '');
      if (!customerPhone) setCustomerPhone(user.phone || '');
      if (!deliveryAddress) setDeliveryAddress(user.address || '');

      fetch(`/api/user/promo-status?userId=${user.id}`, { headers: getAuthHeader() })
        .then((r) => r.json())
        .then((d) => {
          if (d.success) setIsNewUser(Boolean(d.isNewUser));
        })
        .catch(() => {});

      fetch(`/api/user/profile?userId=${user.id}`, { headers: getAuthHeader() })
        .then((r) => r.json())
        .then((d) => {
          if (d.success && d.data?.tier) setTierInfo(d.data.tier);
          if (d.success && d.data?.user?.walletBalance !== undefined) {
            setWalletBalance(Number(d.data.user.walletBalance) || 0);
          }
        })
        .catch(() => {});
    }

    // Tự động điền SĐT và địa chỉ đã lưu từ localStorage nếu chưa có thông tin
    if (typeof window !== 'undefined') {
      const savedPhone = localStorage.getItem('noonee_saved_phone');
      if (savedPhone && !customerPhone) setCustomerPhone(savedPhone);
      const savedAddr = localStorage.getItem('noonee_saved_address');
      if (savedAddr && !deliveryAddress) setDeliveryAddress(savedAddr);
    }
  }, [user]);

  /**
   * Đổi phương thức thanh toán giữa VietQR (Sepay) và COD.
   * Tự động gỡ mã giảm đồ ăn nếu mã đó chỉ áp dụng riêng cho VietQR mà khách chuyển sang COD.
   */
  const handlePaymentMethodChange = (method: 'Sepay' | 'COD') => {
    setPaymentMethod(method);
    if (appliedFoodCoupon && appliedFoodCoupon.requiresVietQR && method !== 'Sepay') {
      setAppliedFoodCoupon(null);
      setFoodDiscountAmount(0);
      setCouponSuccess('');
      setCouponError(`Mã ${appliedFoodCoupon.code} chỉ áp dụng cho Chuyển khoản VietQR. Mã đã được gỡ.`);
    }
  };

  // Xác định chi nhánh xuất món: nếu là đơn nhóm thì khóa theo chi nhánh của phòng nhóm
  const effectiveBranch = useMemo(
    () => (groupOrder ? getBranchById(groupOrder.branchId ?? currentBranch.id) : currentBranch),
    [groupOrder, currentBranch]
  );

  const [distanceData, setDistanceData] = useState<DistanceCalculationResult | null>(null);
  const [isCalculatingDistance, setIsCalculatingDistance] = useState(false);
  // Kiểm tra điều kiện vượt phạm vi giao hàng tối đa 15km
  const isOutOfRange = Boolean(distanceData && (distanceData.isOutOfRange || distanceData.distanceKm > 15));

  /**
   * Callback nhận kết quả khoảng cách và phí ship từ ô gợi ý địa chỉ Goong.
   */
  const handleDistanceCalculated = useCallback((dist: DistanceCalculationResult | null) => {
    setDistanceData(dist);
    setIsCalculatingDistance(false);
  }, []);

  /**
   * Callback cập nhật trạng thái đang tính toán khoảng cách giao hàng.
   */
  const handleCalculatingChange = useCallback((isCalc: boolean) => {
    setIsCalculatingDistance(isCalc);
  }, []);

  // Tạm tính tiền món ăn theo đơn nhóm hoặc giỏ hàng cá nhân
  const effectiveTotalPrice = groupOrder ? (groupOrder.subtotal || 0) : totalPrice;

  // Phí giao hàng gốc mặc định 15.000đ khi chưa có kết quả đo khoảng cách
  const baseShippingFee = distanceData ? distanceData.shippingFee : 15000;
  // Tính toán toàn bộ các khoản giảm giá, phí ship, khấu trừ ví và tổng tiền cuối cùng
  const pricing = calculateOrderPricing({
    subtotal: effectiveTotalPrice,
    baseShippingFee,
    memberShippingDiscount: tierInfo?.shippingDiscount || 0,
    foodCouponDiscount: foodDiscountAmount,
    groupDiscountAmount: groupOrder ? (groupOrder.discountAmount || 0) : 0,
    freeshipCoupon: appliedFreeshipCoupon
      ? {
          code: appliedFreeshipCoupon.code,
          discountValue: appliedFreeshipCoupon.discountValue,
          discountAmount: freeshipDiscountAmount,
        }
      : null,
    walletBalance,
    useWallet,
  });

  const memberShippingDiscount = pricing.memberShippingDiscount;
  const freeshipCouponDiscount = pricing.freeshipCouponDiscount;
  const effectiveShippingFee = pricing.finalShippingFee;
  const displayedGroupDiscount = Math.min(pricing.totalFoodDiscount, pricing.groupDiscountAmount);
  const displayedFoodCouponDiscount = Math.max(0, pricing.totalFoodDiscount - displayedGroupDiscount);
  const walletDeduction = pricing.walletDeduction;
  const finalTotal = pricing.finalTotal;
  const isFullyCoveredByWallet = pricing.isFullyPaidByWallet;
  // Nếu ví thanh toán 100% đơn hàng thì truyền phương thức 'Wallet' khi kiểm tra mã giảm giá
  const effectiveValidationPaymentMethod = isFullyCoveredByWallet ? 'Wallet' : paymentMethod;

  // Chuẩn hóa danh sách món ăn để kiểm tra điều kiện sản phẩm/danh mục của mã giảm giá
  const cartProductItems = useMemo(() => {
    if (groupOrder) {
      const catalogMap = new Map(groupCatalog.map((p) => [p.id, p]));
      return groupOrder.members.flatMap((m) =>
        (m.items || []).map((it) => {
          const prod = catalogMap.get(Number(it.productId));
          return {
            categoryId: prod?.categoryId,
            isFeatured: prod?.isFeatured,
            name: prod?.name || it.productName,
          };
        })
      );
    }
    return cart.map((it) => ({
      categoryId: it.product.categoryId,
      isFeatured: it.product.isFeatured,
      name: it.product.name,
    }));
  }, [groupOrder, groupCatalog, cart]);

  // Sắp xếp mã giảm đồ ăn: ưu tiên mã hợp lệ trước, sau đó theo mức giảm giá giảm dần
  const sortedFoodCoupons = useMemo(() => {
    const list = allCoupons.filter(c => c.couponType === 'food_discount' || !c.couponType);
    return list.map((c) => {
      const check = validateCoupon(c.code, effectiveTotalPrice, effectiveValidationPaymentMethod, isNewUser, tierInfo?.tier, cartProductItems, allCoupons);
      return {
        coupon: c,
        check,
        discountAmount: check.valid ? check.discountAmount : 0,
      };
    }).sort((a, b) => {
      if (a.check.valid && !b.check.valid) return -1;
      if (!a.check.valid && b.check.valid) return 1;
      return b.discountAmount - a.discountAmount;
    });
  }, [allCoupons, effectiveTotalPrice, effectiveValidationPaymentMethod, isNewUser, tierInfo, cartProductItems]);

  // Sắp xếp mã freeship: đưa các mã đủ điều kiện áp dụng lên đầu danh sách
  const sortedFreeshipCoupons = useMemo(() => {
    const list = allCoupons.filter(c => c.couponType === 'freeship');
    return list.map((c) => {
      const check = validateCoupon(c.code, effectiveTotalPrice, effectiveValidationPaymentMethod, isNewUser, tierInfo?.tier, cartProductItems, allCoupons);
      return {
        coupon: c,
        check,
        discountAmount: check.valid ? check.discountAmount : 0,
      };
    }).sort((a, b) => {
      if (a.check.valid && !b.check.valid) return -1;
      if (!a.check.valid && b.check.valid) return 1;
      return 0;
    });
  }, [allCoupons, effectiveTotalPrice, effectiveValidationPaymentMethod, isNewUser, tierInfo, cartProductItems]);

  // Gợi ý mã giảm đồ ăn tiết kiệm nhiều nhất đang hợp lệ
  const bestFoodCoupon = useMemo(() => {
    const first = sortedFoodCoupons[0];
    if (first && first.check.valid && first.discountAmount > 0) return first;
    return null;
  }, [sortedFoodCoupons]);

  // Gợi ý mã freeship hợp lệ đầu tiên
  const bestFreeshipCoupon = useMemo(() => {
    const first = sortedFreeshipCoupons[0];
    if (first && first.check.valid) return first;
    return null;
  }, [sortedFreeshipCoupons]);

  // Tự động kiểm tra lại mã giảm đồ ăn khi tổng tiền, phương thức thanh toán hoặc trạng thái ví chi trả 100% thay đổi
  useEffect(() => {
    if (appliedFoodCoupon && effectiveTotalPrice > 0) {
      const recheck = validateCoupon(
        appliedFoodCoupon.code,
        effectiveTotalPrice,
        effectiveValidationPaymentMethod,
        isNewUser,
        tierInfo?.tier,
        cartProductItems,
        [appliedFoodCoupon]
      );
      if (!recheck.valid) {
        const clearedCode = appliedFoodCoupon.code;
        const msg =
          isFullyCoveredByWallet && appliedFoodCoupon.requiresVietQR
            ? `Mã "${clearedCode}" chỉ áp dụng khi thanh toán qua VietQR nên đã được gỡ do ví ảo thanh toán 100% đơn hàng.`
            : `Mã giảm giá "${clearedCode}" đã bị hủy: ${recheck.message || 'Không đủ điều kiện'}`;
        setAppliedFoodCoupon(null);
        setFoodDiscountAmount(0);
        setCouponSuccess('');
        setCouponError(msg);
        if (isFullyCoveredByWallet && appliedFoodCoupon.requiresVietQR) {
          toast.info(msg);
        }
      } else {
        setFoodDiscountAmount(recheck.discountAmount);
      }
    }
  }, [effectiveTotalPrice, effectiveValidationPaymentMethod, isFullyCoveredByWallet, isNewUser, tierInfo, appliedFoodCoupon, cartProductItems, toast]);

  // Tự động kiểm tra lại mã freeship khi tổng tiền, phương thức thanh toán hoặc trạng thái ví chi trả 100% thay đổi
  useEffect(() => {
    if (appliedFreeshipCoupon && effectiveTotalPrice > 0) {
      const recheck = validateCoupon(
        appliedFreeshipCoupon.code,
        effectiveTotalPrice,
        effectiveValidationPaymentMethod,
        isNewUser,
        tierInfo?.tier,
        cartProductItems,
        [appliedFreeshipCoupon]
      );
      if (!recheck.valid) {
        const clearedCode = appliedFreeshipCoupon.code;
        const msg =
          isFullyCoveredByWallet && appliedFreeshipCoupon.requiresVietQR
            ? `Mã freeship "${clearedCode}" chỉ áp dụng khi thanh toán qua VietQR nên đã được gỡ do ví ảo thanh toán 100% đơn hàng.`
            : `Mã freeship "${clearedCode}" đã bị hủy: ${recheck.message || 'Không đủ điều kiện'}`;
        setAppliedFreeshipCoupon(null);
        setFreeshipDiscountAmount(0);
        setCouponError(msg);
        if (isFullyCoveredByWallet && appliedFreeshipCoupon.requiresVietQR) {
          toast.info(msg);
        }
      }
    }
  }, [effectiveTotalPrice, effectiveValidationPaymentMethod, isFullyCoveredByWallet, isNewUser, tierInfo, appliedFreeshipCoupon, cartProductItems, toast]);

  /**
   * Kiểm tra và áp dụng mã giảm giá (đồ ăn hoặc freeship) thông qua API `/api/coupons/validate`.
   */
  const handleApplyCoupon = async (codeToApply?: string) => {
    const code = (codeToApply || couponInput).trim().toUpperCase();
    setCouponError('');
    setCouponSuccess('');

    if (!code) {
      setCouponError('Vui lòng nhập mã giảm giá');
      return;
    }

    setIsValidatingCoupon(true);
    try {
      const res = await fetch('/api/coupons/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
        body: JSON.stringify({
          code,
          subtotal: effectiveTotalPrice,
          paymentMethod: effectiveValidationPaymentMethod,
          userId: user?.id,
          cartItems: cartProductItems,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        setCouponError(data.message || 'Mã giảm giá không hợp lệ hoặc đã hết hạn');
        return;
      }

      const coupon: Coupon = data.coupon;
      const isFreeship = coupon.couponType === 'freeship';

      // Gán mã vào đúng khe freeship hoặc khe giảm đồ ăn
      if (isFreeship) {
        setAppliedFreeshipCoupon(coupon);
        setFreeshipDiscountAmount(data.discountAmount);
        setCouponSuccess(`Đã áp dụng mã freeship "${code}" thành công!`);
      } else {
        setAppliedFoodCoupon(coupon);
        setFoodDiscountAmount(data.discountAmount);
        setCouponSuccess(`Đã áp dụng mã "${code}" thành công! Tiết kiệm ${formatVND(data.discountAmount)}`);
      }
      setCouponInput('');
    } catch (err: any) {
      console.error('Error applying coupon:', err);
      setCouponError(err.message || 'Lỗi khi kiểm tra mã giảm giá với máy chủ');
    } finally {
      setIsValidatingCoupon(false);
    }
  };

  /**
   * Gỡ mã giảm đồ ăn đang áp dụng.
   */
  const handleRemoveFoodCoupon = () => {
    setAppliedFoodCoupon(null);
    setFoodDiscountAmount(0);
    setCouponSuccess('');
    setCouponError('');
  };

  /**
   * Gỡ mã freeship đang áp dụng.
   */
  const handleRemoveFreeshipCoupon = () => {
    setAppliedFreeshipCoupon(null);
    setFreeshipDiscountAmount(0);
    setCouponSuccess('');
    setCouponError('');
  };

  // Trạng thái chờ tải thông tin tài khoản hoặc dữ liệu đơn nhóm
  if (isLoading || isLoadingGroup) {
    return (
      <div className="max-w-md mx-auto px-4 py-24 text-center">
        <Loader2 className="w-8 h-8 animate-spin mx-auto text-[#A30029]" />
        <p className="text-[14px] text-[#41454d] mt-3">Đang tải thông tin đơn hàng...</p>
      </div>
    );
  }

  // Bắt buộc đăng nhập trước khi tiến hành đặt hàng
  if (!user) {
    return (
      <div className="max-w-md mx-auto px-4 py-24 text-center space-y-4">
        <div className="w-14 h-14 rounded-full bg-[#fff1f2] text-[#A30029] flex items-center justify-center mx-auto border border-[#fecdd3]">
          <ShieldCheck className="w-7 h-7" />
        </div>
        <h1 className="text-2xl font-normal text-[#181d26]">Vui lòng đăng nhập để đặt hàng</h1>
        <p className="text-[14px] text-[#41454d]">
          Để đảm bảo quyền lợi, theo dõi trạng thái đơn hàng và lưu lịch sử mua sắm, bạn cần đăng nhập tài khoản trước khi thanh toán.
        </p>
        <div className="pt-3 flex gap-3 justify-center">
          <Link
            href="/login"
            className="px-6 py-3 bg-[#A30029] hover:bg-[#850021] text-white font-medium text-[14px] rounded-[6px] shadow-xs transition"
          >
            Đăng nhập tài khoản
          </Link>
          <Link
            href={groupOrder ? `/group/${groupOrder.code}` : '/cart'}
            className="px-6 py-3 bg-white border border-[#dddddd] text-[#181d26] font-medium text-[14px] rounded-[6px] hover:bg-[#f8fafc] transition"
          >
            {groupOrder ? 'Quay lại phòng nhóm' : 'Quay lại giỏ hàng'}
          </Link>
        </div>
      </div>
    );
  }

  // Chặn vào trang thanh toán nếu giỏ hàng cá nhân trống và không phải đơn nhóm
  if (cart.length === 0 && !groupOrder) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-24 text-center space-y-4">
        <h1 className="text-2xl font-normal text-[#181d26]">Giỏ hàng của bạn đang trống</h1>
        <p className="text-[14px] text-[#41454d]">Vui lòng chọn món trước khi tiến hành đặt hàng.</p>
        <Link
          href="/menu"
          className="inline-flex items-center gap-2 px-6 py-3 bg-[#A30029] text-white font-medium text-[14px] rounded-[6px] hover:bg-[#850021] transition"
        >
          Quay lại thực đơn
        </Link>
      </div>
    );
  }

  /**
   * Xử lý gửi đơn hàng khi người dùng nhấn nút xác nhận thanh toán.
   * Thực hiện validate đầu vào, tính khoảng cách dự phòng nếu cần, kiểm tra bán kính 15km,
   * chuẩn hóa danh sách món ăn và điều hướng sau khi tạo đơn thành công.
   */
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!customerName.trim() || !customerPhone.trim() || !deliveryAddress.trim()) {
      setErrorMsg('Vui lòng điền đầy đủ Họ tên, Số điện thoại và Địa chỉ giao hàng');
      return;
    }

    if (isCalculatingDistance) {
      setErrorMsg('Hệ thống đang tính khoảng cách và phí giao hàng cho địa chỉ này, vui lòng đợi trong giây lát...');
      return;
    }

    setIsSubmitting(true);
    try {
      // Phương án dự phòng: nếu chưa có distanceData (ví dụ người dùng dán nhanh địa chỉ) thì gọi API tính ngay trước khi gửi đơn
      let currentDistanceData = distanceData;
      if (!currentDistanceData && deliveryAddress.trim()) {
        try {
          const distRes = await fetch('/api/goong/distance', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ...(selectedPlaceId ? { placeId: selectedPlaceId } : {}),
              address: deliveryAddress.trim(),
              branchId: effectiveBranch.id,
            }),
          });
          const distJson = await distRes.json();
          if (distRes.ok && distJson.success && distJson.data) {
            currentDistanceData = distJson.data;
            setDistanceData(distJson.data);
          }
        } catch (err) {
          console.error('Fallback distance calculation error:', err);
        }
      }

      // Từ chối nhận đơn nếu địa chỉ giao nằm ngoài bán kính phục vụ 15km của chi nhánh
      if (currentDistanceData && (currentDistanceData.isOutOfRange || currentDistanceData.distanceKm > 15)) {
        setErrorMsg(`Rất tiếc, quán chỉ nhận giao hàng trong bán kính 15km từ ${effectiveBranch.shortName}. Địa chỉ hiện tại cách quán ${currentDistanceData.distanceText}. Vui lòng chọn địa chỉ nhận món gần hơn hoặc đổi cơ sở.`);
        setIsSubmitting(false);
        return;
      }

      // Tính lại bảng giá cuối cùng dựa trên phí ship thực tế vừa xác nhận
      const submitPricing = calculateOrderPricing({
        subtotal: effectiveTotalPrice,
        baseShippingFee: currentDistanceData ? currentDistanceData.shippingFee : baseShippingFee,
        memberShippingDiscount: tierInfo?.shippingDiscount || 0,
        foodCouponDiscount: foodDiscountAmount,
        groupDiscountAmount: groupOrder ? (groupOrder.discountAmount || 0) : 0,
        freeshipCoupon: appliedFreeshipCoupon
          ? {
              code: appliedFreeshipCoupon.code,
              discountValue: appliedFreeshipCoupon.discountValue,
              discountAmount: freeshipDiscountAmount,
            }
          : null,
        walletBalance,
        useWallet,
      });

      // Chuyển đổi danh sách món từ từng thành viên đơn nhóm kèm topping và ghi chú tên thành viên
      const groupItems = groupOrder
        ? groupOrder.members.flatMap((m) =>
            (m.items || []).map((it) => {
              let toppingsStr: string | null = null;
              let selectedToppings: any[] = [];
              if (it.toppings) {
                if (Array.isArray(it.toppings)) {
                  selectedToppings = it.toppings;
                  toppingsStr = it.toppings.map((t: any) => `${t.name} (+${formatVND(t.price)})`).join(', ');
                } else if (typeof it.toppings === 'string' && it.toppings.startsWith('[')) {
                  try {
                    selectedToppings = JSON.parse(it.toppings);
                    toppingsStr = selectedToppings.map((t: any) => `${t.name} (+${formatVND(t.price)})`).join(', ');
                  } catch {
                    toppingsStr = String(it.toppings);
                  }
                } else {
                  toppingsStr = String(it.toppings);
                }
              }
              return {
                productId: it.productId,
                productName: it.productName,
                price: it.price,
                quantity: it.quantity,
                selectedToppings,
                toppings: toppingsStr,
                note: it.note ? `[Phần của ${m.name}] ${it.note}` : `[Phần của ${m.name}]`,
              };
            })
          )
        : [];

      const orderItems = groupOrder
        ? groupItems
        : cart.map((it) => ({
            productId: it.product.id,
            productName: it.product.name,
            price: it.itemPrice || it.product.price,
            quantity: it.quantity,
            selectedToppings: it.selectedToppings || [],
            toppings:
              it.selectedToppings && it.selectedToppings.length > 0
                ? it.selectedToppings.map((t) => `${t.name} (+${formatVND(t.price)})`).join(', ')
                : null,
            note: it.note ? it.note.trim() : null,
          }));

      const payload = {
        userId: user.id,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        deliveryAddress: deliveryAddress.trim(),
        ...(selectedPlaceId ? { placeId: selectedPlaceId } : {}),
        notes: groupOrder ? `[Đơn nhóm ${groupOrder.code}] ${notes.trim()}`.trim() : notes.trim(),
        paymentMethod: submitPricing.isFullyPaidByWallet ? 'Wallet' : paymentMethod,
        couponCode: appliedFoodCoupon ? appliedFoodCoupon.code : null,
        freeshipCouponCode: appliedFreeshipCoupon ? appliedFreeshipCoupon.code : null,
        groupCode: groupOrder ? groupOrder.code : null,
        shippingFee: submitPricing.finalShippingFee,
        useWallet: useWallet && submitPricing.walletDeduction > 0,
        walletAmountUsed: submitPricing.walletDeduction,
        branchId: effectiveBranch.id,
        branchName: effectiveBranch.name,
        items: orderItems,
        hp_bot_trap: hpBotTrap,
      };

      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || 'Lỗi khi tạo đơn hàng');
      }

      // Chỉ xóa giỏ hàng cá nhân nếu không phải đang thanh toán đơn nhóm
      if (!groupOrder) {
        clearCart();
      }

      // Tự động lưu địa chỉ và số điện thoại cho những lần đặt hàng sau (STT 10)
      if (typeof window !== 'undefined') {
        if (deliveryAddress.trim()) localStorage.setItem('noonee_saved_address', deliveryAddress.trim());
        if (customerPhone.trim()) localStorage.setItem('noonee_saved_phone', customerPhone.trim());
      }
      if (user?.id) {
        fetch('/api/user/profile', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
          body: JSON.stringify({
            userId: user.id,
            address: deliveryAddress.trim(),
            phone: customerPhone.trim(),
          }),
        }).catch(() => {});
      }

      // Điều hướng dựa trên kết quả thanh toán xác thực từ máy chủ
      if (Boolean(data.fullyPaidByWallet)) {
        router.push(`/orders/${data.data.orderCode}`);
      } else if (paymentMethod === 'Sepay') {
        router.push(`/payment/${data.data.orderCode}`);
      } else {
        router.push(`/orders/${data.data.orderCode}`);
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Có lỗi xảy ra, vui lòng thử lại');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="bg-[#FFFAF0] min-h-screen py-6 sm:py-10 pb-20 md:pb-10">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6 sm:space-y-8">
        {/* Phần tiêu đề trang thanh toán & nút quay lại */}
        <div className="flex items-center gap-3 sm:gap-4 pb-4 sm:pb-6 border-b border-[#dddddd]">
          <Link
            href={groupOrder ? `/group/${groupOrder.code}` : '/cart'}
            className="p-2 text-[#41454d] hover:text-[#A30029] bg-white border border-[#dddddd] rounded-[6px] transition shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[#0f172a]">
              {groupOrder ? `Thanh toán Đơn nhóm #${groupOrder.code}` : 'Thông tin giao hàng & thanh toán'}
            </h1>
            <p className="text-[13px] sm:text-[14px] text-[#41454d] mt-0.5 sm:mt-1">
              {groupOrder
                ? `Trưởng nhóm thanh toán cho ${groupOrder.members.length} thành viên với ưu đãi giảm trực tiếp ${groupOrder.discountPercentage}%`
                : 'Điền địa chỉ nhận món và chọn phương thức thanh toán thuận tiện'}
            </p>
          </div>
        </div>

        {errorMsg && (
          <div className="p-3.5 sm:p-4 bg-[#fff1f2] border border-[#fecdd3] text-[#A30029] rounded-[6px] text-[13px] font-medium">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          {/* Trường bẫy bot ẩn (Honeypot Bot Trap - STT 1) */}
          <input
            type="text"
            name="hp_bot_trap"
            value={hpBotTrap}
            onChange={(e) => setHpBotTrap(e.target.value)}
            style={{ display: 'none' }}
            tabIndex={-1}
            autoComplete="off"
          />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-start">
            {/* Cột trái: Các khối nhập thông tin giao hàng và chọn phương thức thanh toán */}
            <div className="lg:col-span-7 space-y-5 sm:space-y-6">
              {/* Khối 1: Thông tin người nhận và địa chỉ giao hàng */}
              <div className="bg-white rounded-[10px] p-4 sm:p-8 border border-[#dddddd] space-y-4 sm:space-y-5">
                <h2 className="text-[15px] sm:text-[16px] font-semibold text-[#181d26]">
                  1. Thông tin người nhận ({groupOrder ? 'Trưởng nhóm' : 'Khách hàng'})
                </h2>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-[13px] font-medium text-[#181d26]">
                      Họ và tên <span className="text-[#A30029]">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Nguyễn Văn A"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      className="w-full h-11 px-3.5 text-[14px] text-[#181d26] bg-white border border-[#dddddd] rounded-[6px] focus:outline-none focus:border-[#A30029] focus:ring-1 focus:ring-[#A30029] transition"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[13px] font-medium text-[#181d26]">
                      Số điện thoại <span className="text-[#A30029]">*</span>
                    </label>
                    <input
                      type="tel"
                      required
                      placeholder="0912345678"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      className="w-full h-11 px-3.5 text-[14px] text-[#181d26] bg-white border border-[#dddddd] rounded-[6px] focus:outline-none focus:border-[#A30029] focus:ring-1 focus:ring-[#A30029] transition"
                    />
                  </div>
                </div>

                {/* Thông tin chi nhánh xuất món (chỉ hiển thị cố định, không cho đổi tại màn checkout) */}
                <div className="p-3 bg-gray-50 border border-gray-200 rounded-lg text-[13px] text-gray-700 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-[#A30029] shrink-0" />
                  <span>
                    Giao từ: <strong className="text-gray-900 font-semibold">{effectiveBranch.name}</strong> ({effectiveBranch.address})
                  </span>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[13px] font-medium text-[#181d26]">
                    Địa chỉ nhận món <span className="text-[#A30029]">*</span>
                  </label>
                  <AddressAutocompleteInput
                    value={deliveryAddress}
                    onChange={(addr) => {
                      setDeliveryAddress(addr);
                      if (!addr.trim()) {
                        setDistanceData(null);
                        setSelectedPlaceId(null);
                      }
                    }}
                    onPlaceIdChange={setSelectedPlaceId}
                    onDistanceCalculated={handleDistanceCalculated}
                    onCalculatingChange={handleCalculatingChange}
                    branchId={effectiveBranch.id}
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[13px] font-medium text-[#181d26]">
                      Ghi chú giao hàng cho tài xế (Tùy chọn)
                    </label>
                    <span className="text-[11px] text-[#9297a0]">
                      Yêu cầu món ăn đã theo từng món riêng
                    </span>
                  </div>
                  <textarea
                    rows={2}
                    placeholder="Ví dụ: Gọi trước khi đến 5 phút, gửi lễ tân / bảo vệ tòa nhà..."
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full p-3.5 text-[14px] text-[#181d26] bg-white border border-[#dddddd] rounded-[6px] focus:outline-none focus:border-[#A30029] focus:ring-1 focus:ring-[#A30029] transition"
                  />
                </div>
              </div>

              {/* Khối 2: Chọn phương thức thanh toán và tùy chọn dùng ví ảo */}
              <div className="bg-white rounded-[10px] p-4 sm:p-8 border border-[#dddddd] space-y-4">
                <h2 className="text-[15px] sm:text-[16px] font-semibold text-[#181d26]">
                  2. Chọn phương thức thanh toán
                </h2>

                {/* Thẻ Ví ảo NooNee Pay kèm công tắc Bật/Tắt khấu trừ số dư (STT 6) */}
                {walletBalance > 0 && (
                  <div className={`p-4 rounded-[10px] border transition-all ${useWallet ? 'bg-gradient-to-r from-blue-50/70 to-emerald-50/70 border-blue-300 shadow-xs' : 'bg-[#f8fafc] border-[#dddddd]'}`}>
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-[8px] bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                          <Wallet className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[14px] font-bold text-[#181d26]">Ví ảo NooNee Pay</span>
                            <span className="text-[13px] font-extrabold text-[#16a34a] bg-white px-2 py-0.5 rounded border border-emerald-200">
                              {formatVND(walletBalance)}
                            </span>
                          </div>
                          <p className="text-[12px] text-[#41454d] mt-0.5 truncate">
                            {useWallet ? 'Đang bật: tự động trừ số dư ví vào đơn hàng này' : 'Bật công tắc để thanh toán bằng số dư ví'}
                          </p>
                        </div>
                      </div>

                      {/* Công tắc Bật / Tắt sử dụng ví ảo */}
                      <button
                        type="button"
                        role="switch"
                        aria-checked={useWallet}
                        onClick={() => setUseWallet(!useWallet)}
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                          useWallet ? 'bg-[#16a34a]' : 'bg-gray-300'
                        }`}
                        title={useWallet ? 'Tắt thanh toán bằng ví' : 'Bật thanh toán bằng ví'}
                      >
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                            useWallet ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    {useWallet && walletDeduction > 0 && (
                      <div className="mt-3 pt-3 border-t border-blue-100 space-y-1 text-[12px]">
                        <div className="flex items-center justify-between">
                          <span className="text-blue-950 font-medium">Trừ từ số dư ví:</span>
                          <span className="text-[#006400] font-bold">-{formatVND(walletDeduction)}</span>
                        </div>
                        {isFullyCoveredByWallet ? (
                          <div className="p-2 rounded bg-emerald-100/60 text-emerald-800 font-semibold text-[11px] sm:text-[12px] flex items-center gap-1.5 mt-1">
                            <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                            <span>Đơn hàng đã được thanh toán 100% bằng số dư ví! Bạn không cần thanh toán thêm.</span>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between text-[#A30029] font-semibold pt-1">
                            <span>Số tiền còn lại cần thanh toán:</span>
                            <span>{formatVND(finalTotal)}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-3">
                  {isFullyCoveredByWallet ? (
                    <div className="p-3.5 rounded-[8px] bg-emerald-50 border border-emerald-200 text-emerald-800 text-[13px] font-medium flex items-center gap-2">
                      <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>Phương thức thanh toán chính: <strong>Ví NooNee Pay</strong> (Đã trừ đủ toàn bộ giá trị đơn hàng)</span>
                    </div>
                  ) : (
                    <>
                      {useWallet && walletDeduction > 0 && (
                        <p className="text-[12px] text-[#9297a0] font-medium">
                          Chọn phương thức thanh toán cho phần tiền còn lại ({formatVND(finalTotal)}):
                        </p>
                      )}
                  {/* Tùy chọn chuyển khoản qua VietQR (Sepay) */}
                  <label
                    onClick={() => handlePaymentMethodChange('Sepay')}
                    className={`flex items-start gap-3 sm:gap-4 p-3.5 sm:p-4 rounded-[10px] border cursor-pointer transition ${
                      paymentMethod === 'Sepay'
                        ? 'border-[#A30029] bg-[#fff1f2]/30 shadow-xs'
                        : 'border-[#dddddd] hover:border-[#9297a0] bg-white'
                    }`}
                  >
                    <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-[6px] bg-[#A30029] text-white flex items-center justify-center shrink-0 mt-0.5">
                      <QrCode className="w-5 h-5" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                        <span className="text-[13px] sm:text-[14px] font-semibold text-[#181d26]">
                          Chuyển khoản VietQR
                        </span>
                        <span className="bg-[#006400] text-white text-[10px] sm:text-[11px] font-semibold px-2 py-0.5 rounded-[4px]">
                          Tự động
                        </span>
                        {isNewUser && (
                          <span className="bg-[#A30029] text-white text-[10px] sm:text-[11px] font-semibold px-2 py-0.5 rounded-[4px] animate-pulse">
                            Giảm 20%
                          </span>
                        )}
                      </div>
                      <p className="text-[12px] sm:text-[13px] text-[#41454d] mt-1 leading-relaxed">
                        Quét mã QR qua ứng dụng ngân hàng, khớp lệnh tự động.
                      </p>
                    </div>
                    <input
                      type="radio"
                      name="payment"
                      checked={paymentMethod === 'Sepay'}
                      onChange={() => handlePaymentMethodChange('Sepay')}
                      className="mt-1 accent-[#A30029] shrink-0"
                    />
                  </label>

                  {/* Tùy chọn thanh toán tiền mặt khi nhận hàng (COD) */}
                  <label
                    onClick={() => handlePaymentMethodChange('COD')}
                    className={`flex items-start gap-3 sm:gap-4 p-3.5 sm:p-4 rounded-[10px] border cursor-pointer transition ${
                      paymentMethod === 'COD'
                        ? 'border-[#A30029] bg-[#fff1f2]/30 shadow-xs'
                        : 'border-[#dddddd] hover:border-[#9297a0] bg-white'
                    }`}
                  >
                    <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-[6px] bg-[#f8fafc] border border-[#dddddd] text-[#181d26] flex items-center justify-center shrink-0 mt-0.5">
                      <Banknote className="w-5 h-5" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-[13px] sm:text-[14px] font-semibold text-[#181d26]">
                        Tiền mặt khi nhận hàng (COD)
                      </div>
                      <p className="text-[12px] sm:text-[13px] text-[#41454d] mt-1 leading-relaxed">
                        Thanh toán trực tiếp tiền mặt khi nhận hàng.
                      </p>
                    </div>
                    <input
                      type="radio"
                      name="payment"
                      checked={paymentMethod === 'COD'}
                      onChange={() => handlePaymentMethodChange('COD')}
                      className="mt-1 accent-[#A30029] shrink-0"
                    />
                  </label>
                  </>
                )}
                </div>
              </div>
            </div>

            {/* Cột phải: Tóm tắt đơn hàng, mã ưu đãi và hóa đơn chi tiết */}
            <div className="lg:col-span-5 bg-[#fdf2f2]/30 rounded-[10px] p-4 sm:p-8 border border-[#fecdd3] space-y-5 sm:space-y-6">
              <h2 className="text-[15px] sm:text-[16px] font-semibold text-[#181d26] pb-3 border-b border-[#fecdd3]">
                {groupOrder
                  ? `Đơn nhóm #${groupOrder.code} (${groupOrder.totalQuantity || 0} món)`
                  : `Đơn hàng (${cart.length} món)`}
              </h2>

              {/* Danh sách món ăn theo từng thành viên (đơn nhóm) hoặc theo giỏ hàng cá nhân */}
              {groupOrder ? (
                <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
                  {/* Khối thông tin tổng quan phòng đặt nhóm */}
                  <div className="p-3 bg-[#fff1f2] border border-[#fecdd3] rounded-xl space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-[#A30029] uppercase tracking-wider flex items-center gap-1">
                        <Users className="w-3.5 h-3.5" /> Đơn Đặt Nhóm #{groupOrder.code}
                      </span>
                      <span className="text-xs font-bold bg-[#A30029] text-white px-2 py-0.5 rounded-full">
                        Giảm {groupOrder.discountPercentage}%
                      </span>
                    </div>
                    <p className="text-[12px] text-[#41454d]">
                      Trưởng nhóm: <strong>{groupOrder.hostName}</strong> • {groupOrder.members.length} thành viên • {groupOrder.totalQuantity} món
                    </p>
                  </div>

                  {groupOrder.members.map((m) => {
                    if (!m.items || m.items.length === 0) return null;
                    const mTotal = m.items.reduce((s, it) => s + it.price * it.quantity, 0);
                    return (
                      <div key={m.id} className="bg-white p-3 rounded-xl border border-[#e5e7eb] space-y-2">
                        <div className="font-bold text-[13px] text-[#181d26] flex items-center justify-between pb-1 border-b border-[#f3f4f6]">
                          <span>{m.name} {m.isHost && '(Trưởng nhóm)'}</span>
                          <span className="text-[#A30029]">{formatVND(mTotal)}</span>
                        </div>
                        <div className="space-y-1.5 pl-1">
                          {m.items.map((it) => (
                            <div key={it.id} className="text-[12px] flex justify-between text-[#555a64]">
                              <div className="pr-2">
                                <span className="font-medium text-[#181d26]">{it.productName}</span> x{it.quantity}
                                {it.note && <span className="block text-[11px] text-[#d97706] italic">&ldquo;{it.note}&rdquo;</span>}
                              </div>
                              <span className="shrink-0 font-medium">{formatVND(it.price * it.quantity)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="divide-y divide-[#fecdd3] max-h-72 overflow-y-auto pr-1">
                  {cart.map((item) => (
                    <div key={item.cartItemId} className="py-3 first:pt-0 flex items-start justify-between text-[13px] gap-2">
                      <div className="flex items-start gap-3 flex-1 min-w-0">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={item.product.image}
                          alt={item.product.name}
                          className="w-12 h-12 rounded-[6px] object-cover border border-[#dddddd] shrink-0 bg-white"
                        />
                        <div className="min-w-0 space-y-0.5">
                          <div className="font-semibold text-[#181d26] truncate">{item.product.name}</div>

                          {item.selectedToppings && item.selectedToppings.length > 0 && (
                            <div className="text-[11px] text-[#A30029] line-clamp-1">
                              +{item.selectedToppings.map((t) => t.name).join(', ')}
                            </div>
                          )}

                          {item.note && (
                            <div className="text-[11px] text-amber-800 italic line-clamp-1">
                              &ldquo;{item.note}&rdquo;
                            </div>
                          )}

                          <div className="text-[#9297a0] text-[11px]">
                            x{item.quantity} • {formatVND(item.itemPrice || item.product.price)}
                          </div>
                        </div>
                      </div>
                      <div className="font-bold text-[#A30029] shrink-0 text-right">
                        {formatVND((item.itemPrice || item.product.price) * item.quantity)}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Khu vực mã ưu đãi - tối đa 2 mã/đơn: 1 mã giảm đồ ăn + 1 mã freeship */}
              <div className="pt-4 border-t border-[#fecdd3] space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-[#181d26] flex items-center gap-1.5">
                    <Tag className="w-4 h-4 text-[#A30029]" />
                    <span>Mã ưu đãi</span>
                  </span>
                  <span className="text-[11px] text-[#9297a0]">Tối đa 2 mã / đơn</span>
                </div>

                {/* Khe 1: Mã giảm giá đồ ăn */}
                <div>
                  <p className="text-[11px] font-bold text-[#A30029] uppercase tracking-wide mb-1.5 flex items-center gap-1">
                    <Tag className="w-3 h-3" /> Mã giảm đồ ăn
                  </p>
                  {appliedFoodCoupon ? (
                    <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-[8px] flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                        <div className="min-w-0">
                          <span className="font-mono font-bold text-emerald-900 text-[12px]">{appliedFoodCoupon.code}</span>
                          <span className="ml-2 text-[11px] font-extrabold text-emerald-700 bg-white px-1.5 py-0.5 rounded border border-emerald-300">
                            -{formatVND(foodDiscountAmount)}
                          </span>
                          <p className="text-[10px] text-emerald-700 truncate mt-0.5">{appliedFoodCoupon.name}</p>
                        </div>
                      </div>
                      <button type="button" onClick={handleRemoveFoodCoupon} className="p-1 text-gray-400 hover:text-red-500 cursor-pointer shrink-0" title="Gỡ mã">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {bestFoodCoupon && (
                        <div className="p-2.5 bg-red-50/80 border border-[#fecdd3] rounded-[8px] flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <Sparkles className="w-3.5 h-3.5 text-[#A30029] shrink-0" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1 flex-wrap">
                                <span className="text-[9px] font-extrabold uppercase bg-[#A30029] text-white px-1 py-0.5 rounded">Gợi ý</span>
                                <span className="font-mono font-bold text-[#181d26] text-[12px]">{bestFoodCoupon.coupon.code}</span>
                              </div>
                              <span className="text-[10px] text-[#006400] font-bold">Tiết kiệm {formatVND(bestFoodCoupon.discountAmount)}</span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleApplyCoupon(bestFoodCoupon.coupon.code)}
                            className="px-2.5 py-1 bg-[#A30029] hover:bg-[#850021] text-white text-[11px] font-bold rounded-[4px] shrink-0 cursor-pointer"
                          >Áp dụng</button>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => { setCouponSlot('food'); setShowCouponsList(true); }}
                        className="w-full p-2.5 bg-white hover:bg-red-50/40 border border-dashed border-[#A30029] rounded-[8px] flex items-center justify-between transition cursor-pointer"
                      >
                        <span className="text-[12px] font-semibold text-[#A30029]">Chọn mã giảm đồ ăn</span>
                        <ArrowRight className="w-3.5 h-3.5 text-[#A30029]" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Khe 2: Mã miễn/giảm phí giao hàng (Freeship) */}
                <div>
                  <p className="text-[11px] font-bold text-[#2563eb] uppercase tracking-wide mb-1.5 flex items-center gap-1">
                    <Truck className="w-3 h-3" /> Mã Freeship (giảm phí giao)
                  </p>
                  {appliedFreeshipCoupon ? (
                    <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-[8px] flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <CheckCircle className="w-4 h-4 text-blue-600 shrink-0" />
                        <div className="min-w-0">
                          <span className="font-mono font-bold text-blue-900 text-[12px]">{appliedFreeshipCoupon.code}</span>
                          <span className="ml-2 text-[11px] font-extrabold text-blue-700 bg-white px-1.5 py-0.5 rounded border border-blue-300">
                            Miễn/giảm phí ship
                          </span>
                          <p className="text-[10px] text-blue-700 truncate mt-0.5">{appliedFreeshipCoupon.name}</p>
                        </div>
                      </div>
                      <button type="button" onClick={handleRemoveFreeshipCoupon} className="p-1 text-gray-400 hover:text-red-500 cursor-pointer shrink-0" title="Gỡ mã">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {bestFreeshipCoupon && (
                        <div className="p-2.5 bg-blue-50/80 border border-blue-200 rounded-[8px] flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <Truck className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1 flex-wrap">
                                <span className="text-[9px] font-extrabold uppercase bg-blue-600 text-white px-1 py-0.5 rounded">Gợi ý</span>
                                <span className="font-mono font-bold text-[#181d26] text-[12px]">{bestFreeshipCoupon.coupon.code}</span>
                              </div>
                              <span className="text-[10px] text-blue-700 font-bold">Miễn phí giao hàng</span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleApplyCoupon(bestFreeshipCoupon.coupon.code)}
                            className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold rounded-[4px] shrink-0 cursor-pointer"
                          >Áp dụng</button>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => { setCouponSlot('freeship'); setShowCouponsList(true); }}
                        className="w-full p-2.5 bg-white hover:bg-blue-50/40 border border-dashed border-blue-400 rounded-[8px] flex items-center justify-between transition cursor-pointer"
                      >
                        <span className="text-[12px] font-semibold text-blue-600">Chọn mã freeship</span>
                        <ArrowRight className="w-3.5 h-3.5 text-blue-600" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Thông báo lỗi / thành công khi áp dụng mã giảm giá */}
                {couponError && <p className="text-[12px] text-[#A30029] font-medium">{couponError}</p>}
                {couponSuccess && !couponError && <p className="text-[12px] text-[#006400] font-medium">{couponSuccess}</p>}

                {/* Hộp thoại danh sách mã ưu đãi và nhập mã thủ công */}
                {showCouponsList && (
                  <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 backdrop-blur-xs animate-in fade-in">
                    <div className="bg-white rounded-[12px] border border-[#dddddd] shadow-2xl max-w-md w-full overflow-hidden flex flex-col max-h-[85vh]">
                      {/* Tiêu đề modal chọn voucher theo đúng khe đang mở */}
                      <div className={`p-4 text-white flex items-center justify-between ${couponSlot === 'freeship' ? 'bg-gradient-to-r from-blue-700 to-blue-500' : 'bg-gradient-to-r from-[#181d26] to-[#2c3440]'}`}>
                        <div className="flex items-center gap-2">
                          {couponSlot === 'freeship' ? <Truck className="w-4 h-4 text-blue-200" /> : <Tag className="w-4 h-4 text-[#A30029]" />}
                          <h3 className="font-bold text-[15px] text-white">
                            {couponSlot === 'freeship' ? 'Chọn mã Freeship' : 'Chọn mã giảm đồ ăn'}
                          </h3>
                        </div>
                        <button type="button" onClick={() => setShowCouponsList(false)} className="p-1 text-gray-300 hover:text-white rounded cursor-pointer">
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      {/* Nội dung modal voucher */}
                      <div className="p-4 overflow-y-auto space-y-4">
                        {/* Thanh nhập mã thủ công bên trong modal */}
                        <div>
                          <label className="block text-[12px] font-bold text-[#181d26] mb-1.5">
                            Nhập mã {couponSlot === 'freeship' ? 'freeship' : 'giảm giá'} khác:
                          </label>
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={couponInput}
                              onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleApplyCoupon();
                                }
                              }}
                              placeholder={couponSlot === 'freeship' ? 'VD: FREESHIP, SHIP15K...' : 'VD: GIAM20K, VIETQR20...'}
                              className={`flex-1 h-9 px-3 text-[12px] uppercase font-mono font-bold bg-[#f8fafc] border rounded-[6px] focus:outline-none ${couponSlot === 'freeship' ? 'border-blue-200 focus:border-blue-500' : 'border-[#dddddd] focus:border-[#A30029]'}`}
                            />
                            <button
                              type="button"
                              onClick={() => handleApplyCoupon()}
                              disabled={!couponInput.trim() || isValidatingCoupon}
                              className={`h-9 px-4 text-white text-[12px] font-semibold rounded-[6px] transition cursor-pointer disabled:opacity-50 shrink-0 ${couponSlot === 'freeship' ? 'bg-blue-600 hover:bg-blue-700' : 'bg-[#A30029] hover:bg-[#850021]'}`}
                            >
                              {isValidatingCoupon ? 'Đang kiểm tra...' : 'Áp dụng'}
                            </button>
                          </div>
                          {couponError && <p className="text-[12px] text-[#A30029] font-medium mt-1.5">{couponError}</p>}
                          {couponSuccess && !couponError && <p className="text-[12px] text-[#006400] font-medium mt-1.5">{couponSuccess}</p>}
                        </div>

                        {/* Danh sách mã giảm giá khả dụng (lọc theo khe đồ ăn hoặc freeship) */}
                        <div className="space-y-2.5 pt-2 border-t border-[#dddddd]">
                          <div className="flex items-center justify-between">
                            <span className="text-[12px] font-bold text-[#181d26]">
                              {couponSlot === 'freeship' ? 'Mã Freeship có sẵn:' : 'Mã giảm đồ ăn có sẵn:'}
                            </span>
                            {couponsLoading && (
                              <span className="text-[11px] text-gray-400 flex items-center gap-1">
                                <Loader2 className="w-3 h-3 animate-spin" /> Đang tải...
                              </span>
                            )}
                          </div>

                          {couponsError && !couponsLoading && (
                            <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-[6px] text-[12px] text-amber-800 space-y-1">
                              <p className="font-semibold">⚠️ {couponsError}</p>
                              <p className="text-[11px] text-amber-700">Bạn vẫn có thể nhập mã giảm giá trực tiếp vào ô bên trên.</p>
                              <button
                                type="button"
                                onClick={fetchActiveCoupons}
                                className="text-[11px] font-bold text-[#A30029] underline hover:no-underline cursor-pointer"
                              >
                                Thử tải lại danh sách
                              </button>
                            </div>
                          )}

                          {!couponsLoading && !couponsError && (couponSlot === 'freeship' ? sortedFreeshipCoupons : sortedFoodCoupons).length === 0 && (
                            <div className="py-6 text-center text-[12px] text-gray-500">
                              Chưa có mã {couponSlot === 'freeship' ? 'freeship' : 'giảm đồ ăn'} nào khả dụng trong CSDL.
                            </div>
                          )}
                          {(couponSlot === 'freeship' ? sortedFreeshipCoupons : sortedFoodCoupons).map(({ coupon: c, check, discountAmount: disc }) => {
                            const isFreeship = c.couponType === 'freeship';
                            const isApplied = isFreeship
                              ? appliedFreeshipCoupon?.code === c.code
                              : appliedFoodCoupon?.code === c.code;
                            const isEligible = check.valid;
                            const isBestFood = !isFreeship && isEligible && bestFoodCoupon?.coupon.code === c.code;

                            return (
                              <div
                                key={c.code}
                                className={`p-3 rounded-[8px] border text-[12px] transition ${
                                  isApplied
                                    ? (isFreeship ? 'border-blue-400 bg-blue-50/70' : 'border-[#006400] bg-emerald-50/70')
                                    : isBestFood
                                    ? 'border-[#A30029] bg-[#fff1f2]/30 shadow-xs'
                                    : isEligible
                                    ? (isFreeship ? 'border-blue-200 bg-white hover:border-blue-400' : 'border-red-200 bg-white hover:border-[#A30029]')
                                    : 'border-[#dddddd] bg-[#f8fafc] opacity-75'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className={`font-mono font-bold text-[13px] ${isFreeship ? 'text-blue-700' : 'text-[#A30029]'}`}>{c.code}</span>
                                    {isBestFood && (
                                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#A30029] text-white font-extrabold">Tốt nhất</span>
                                    )}
                                    {c.badge && (
                                      <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold border ${isFreeship ? 'bg-blue-50 text-blue-800 border-blue-200' : 'bg-[#fff1f2] text-[#A30029] border-[#fecdd3]'}`}>
                                        {c.badge}
                                      </span>
                                    )}
                                  </div>
                                  {isApplied ? (
                                    <span className={`font-bold text-[12px] flex items-center gap-1 shrink-0 ${isFreeship ? 'text-blue-700' : 'text-[#006400]'}`}>
                                      <CheckCircle className="w-3.5 h-3.5" /> Đang áp dụng
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={!isEligible}
                                      onClick={() => {
                                        handleApplyCoupon(c.code);
                                        if (isEligible) setShowCouponsList(false);
                                      }}
                                      className={`px-3 py-1.5 rounded-[4px] text-[12px] font-bold transition shrink-0 cursor-pointer ${
                                        isEligible
                                          ? (isFreeship ? 'bg-blue-600 text-white hover:bg-blue-700' : 'bg-[#A30029] text-white hover:bg-[#850021]')
                                          : 'bg-gray-200 text-gray-400 cursor-not-allowed'
                                      }`}
                                    >
                                      Áp dụng
                                    </button>
                                  )}
                                </div>
                                <p className="text-[12px] font-medium text-[#181d26] mt-1.5">{c.name}</p>
                                <p className="text-[11px] text-[#64748b] mt-0.5">{c.description}</p>
                                {isEligible && disc > 0 && (
                                  <p className="text-[11px] text-[#006400] font-bold mt-1">Tiết kiệm: -{formatVND(disc)}</p>
                                )}
                                {isEligible && isFreeship && disc === 0 && (
                                  <p className="text-[11px] text-blue-700 font-bold mt-1">Miễn toàn bộ phí giao hàng!</p>
                                )}
                                {!isEligible && (
                                  <p className="text-[11px] text-amber-700 mt-1 font-medium italic">* {check.message}</p>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Chân modal đóng hộp thoại chọn mã */}
                      <div className="p-3 bg-[#f8fafc] border-t border-[#dddddd] flex justify-end">
                        <button
                          type="button"
                          onClick={() => setShowCouponsList(false)}
                          className="px-4 py-2 bg-white hover:bg-gray-100 text-[#181d26] text-[13px] font-semibold rounded-[6px] border border-[#dddddd] transition cursor-pointer"
                        >
                          Xong
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>



              {/* Bảng kê hóa đơn thanh toán chi tiết: Món ăn -> Phí ship -> Mã giảm -> Ưu đãi thành viên/nhóm -> Ví -> Tổng */}
              <div className="bg-white rounded-[8px] p-4 sm:p-5 border border-[#dddddd] space-y-3 shadow-2xs font-mono text-[13px]">
                <div className="text-center font-bold text-[14px] text-[#181d26] pb-2 border-b border-dashed border-[#dddddd] font-sans tracking-wide uppercase">
                  Hóa Đơn Thanh Toán
                </div>

                {/* 1. Tiền món ăn */}
                <div className="flex justify-between text-[#41454d]">
                  <span>Tiền món ăn ({groupOrder ? `${groupOrder.totalQuantity || 0}` : `${cart.length}`} món):</span>
                  <span className="font-semibold text-[#181d26]">{formatVND(effectiveTotalPrice)}</span>
                </div>

                {/* 2. Phí giao hàng (phí ship) */}
                <div className="flex justify-between text-[#41454d]">
                  <div>
                    <span>Phí giao hàng:</span>
                    {isCalculatingDistance ? (
                      <span className="text-[10px] text-[#A30029] flex items-center gap-1 font-normal block font-sans">
                        <Loader2 className="w-3 h-3 animate-spin" /> Đang tính khoảng cách...
                      </span>
                    ) : distanceData ? (
                      <span className="text-[10px] text-gray-500 block font-normal font-sans">
                        {distanceData.distanceText}
                      </span>
                    ) : null}
                  </div>
                  <div className="text-right">
                    {isCalculatingDistance ? (
                      <span className="text-gray-400 italic text-[11px]">Đang tính...</span>
                    ) : pricing.baseShippingFee === 0 ? (
                      <span className="text-[#16a34a] font-bold">0₫ (Miễn phí)</span>
                    ) : (
                      <>
                        <span className="font-semibold text-[#181d26]">
                          {formatVND(pricing.baseShippingFee)}
                        </span>
                        {effectiveShippingFee < pricing.baseShippingFee && (
                          <span className="block text-[10px] text-[#16a34a] font-sans">
                            Còn {effectiveShippingFee === 0 ? '0₫ (Miễn phí)' : formatVND(effectiveShippingFee)}
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {/* 3. Mã freeship nếu có */}
                {appliedFreeshipCoupon && freeshipCouponDiscount > 0 && (
                  <div className="flex justify-between text-blue-700 font-semibold">
                    <span>Mã freeship ({appliedFreeshipCoupon.code}):</span>
                    <span>-{formatVND(freeshipCouponDiscount)}</span>
                  </div>
                )}

                {/* 4. Mã giảm đồ ăn nếu có */}
                {appliedFoodCoupon && displayedFoodCouponDiscount > 0 && (
                  <div className="flex justify-between text-[#A30029] font-semibold">
                    <span>Mã giảm giá ({appliedFoodCoupon.code}):</span>
                    <span>-{formatVND(displayedFoodCouponDiscount)}</span>
                  </div>
                )}

                {/* 5. Giảm giá thành viên / đơn nhóm nếu có */}
                {memberShippingDiscount > 0 && (
                  <div className="flex justify-between text-[#16a34a] font-medium">
                    <span>Ưu đãi thành viên ({tierInfo?.name}):</span>
                    <span>-{formatVND(memberShippingDiscount)}</span>
                  </div>
                )}
                {groupOrder && displayedGroupDiscount > 0 && (
                  <div className="flex justify-between text-[#16a34a] font-medium">
                    <span>Giảm giá đơn nhóm ({groupOrder?.discountPercentage}%):</span>
                    <span>-{formatVND(displayedGroupDiscount)}</span>
                  </div>
                )}

                {/* 6. Trừ ví ảo nếu có */}
                {useWallet && walletDeduction > 0 && (
                  <div className="flex justify-between text-[#2563eb] font-semibold">
                    <span>Trừ từ số dư ví ảo:</span>
                    <span>-{formatVND(walletDeduction)}</span>
                  </div>
                )}

                {/* 7. Tổng thanh toán */}
                <div className="flex justify-between text-[15px] sm:text-[16px] font-extrabold text-[#181d26] pt-3 border-t border-dashed border-[#dddddd]">
                  <span>TỔNG TIỀN:</span>
                  <span className="text-[#A30029] text-lg">
                    {isCalculatingDistance ? 'Đang tính...' : formatVND(finalTotal)}
                  </span>
                </div>
              </div>


              {isOutOfRange && (
                <div className="p-3 bg-[#fff1f2] border border-[#fecdd3] text-[#A30029] rounded-[8px] text-[12px] font-medium flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>
                    Địa chỉ giao hàng ({distanceData?.distanceText}) vượt quá bán kính phục vụ 15km của quán. Vui lòng đổi địa chỉ gần hơn để đặt món.
                  </span>
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting || isOutOfRange || isCalculatingDistance}
                className="w-full h-12 bg-[#A30029] hover:bg-[#850021] active:bg-[#6e001b] text-white font-semibold text-[14px] rounded-[6px] flex items-center justify-center gap-2 transition disabled:opacity-50 disabled:cursor-not-allowed shadow-xs cursor-pointer"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Đang xử lý đơn hàng...</span>
                  </>
                ) : isCalculatingDistance ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Đang tính phí giao hàng...</span>
                  </>
                ) : (
                  <>
                    <span>
                      {isFullyCoveredByWallet
                        ? 'Thanh toán bằng số dư ví (0₫)'
                        : paymentMethod === 'Sepay'
                        ? 'Thanh toán qua VietQR'
                        : 'Xác nhận đặt hàng'}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

/**
 * Component trang `/checkout` được bọc trong `Suspense` để xử lý an toàn `useSearchParams()`.
 */
export default function CheckoutPage() {
  return (
    <Suspense
      fallback={
        <div className="max-w-md mx-auto px-4 py-24 text-center">
          <Loader2 className="w-8 h-8 animate-spin mx-auto text-[#A30029]" />
          <p className="text-[14px] text-[#41454d] mt-3">Đang tải thông tin đơn hàng...</p>
        </div>
      }
    >
      <CheckoutContent />
    </Suspense>
  );
}
