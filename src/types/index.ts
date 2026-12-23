/**
 * Tập hợp các kiểu dữ liệu TypeScript dùng chung cho toàn bộ ứng dụng NooNee Food
 * Bao gồm: Người dùng & phân quyền, Danh mục, Món ăn & Topping, Chi nhánh, Giỏ hàng,
 * Đơn hàng, Bàn ăn QR, Nhật ký quản trị, Mã giảm giá, Đánh giá, Hỗ trợ và Đặt nhóm.
 */

/** Vai trò người dùng trong hệ thống phân quyền RBAC */
export type UserRole = 'admin' | 'manager' | 'staff' | 'customer';

/** Thông tin tài khoản người dùng / nhân sự */
export interface User {
  id: number;
  username: string;
  fullName: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  role: UserRole;
  branchId?: number | null;
  isActive?: boolean;
  tokenVersion?: number;
  walletBalance?: number;
  token?: string;
  createdAt?: string;
}

/** Danh mục món ăn / đồ uống */
export interface Category {
  id: number;
  name: string;
  slug: string;
  description?: string | null;
  icon?: string;
  createdAt?: string;
}

/** Tùy chọn topping đi kèm món ăn */
export interface ProductTopping {
  id: string | number;
  name: string;
  price: number;
}

/** Thông tin một cơ sở / chi nhánh của NooNee Food */
export interface Branch {
  id: number;
  code: string;
  name: string;
  shortName: string;
  address: string;
  district: string;
  city: string;
  lat: number;
  lng: number;
  phone: string;
  openHours: string;
  isDefault?: boolean;
}

/** Thông tin chi tiết một món ăn trong thực đơn */
export interface Product {
  id: number;
  categoryId: number;
  categoryName?: string;
  name: string;
  slug: string;
  description: string;
  price: number;
  image: string;
  isAvailable: boolean;
  isFeatured: boolean;
  soldCount?: number;
  rating: number;
  prepTime?: number;
  toppings?: ProductTopping[];
  branchId?: number | null; // null = phục vụ ở tất cả cơ sở, 1 = CS1 (120 Yên Lãng), 2 = CS2 (269 Cầu Giấy)
  createdAt?: string;
}

/** Một dòng món ăn đang nằm trong giỏ hàng phía client */
export interface CartItem {
  cartItemId: string;
  product: Product;
  quantity: number;
  selectedToppings?: ProductTopping[];
  note?: string;
  itemPrice: number;
}

/** Trạng thái xử lý đơn hàng */
export type OrderStatus = 'Pending' | 'Processing' | 'Delivering' | 'Completed' | 'Cancelled';
/** Trạng thái thanh toán đơn hàng */
export type PaymentStatus = 'Unpaid' | 'Paid' | 'Failed';
/** Phương thức thanh toán được hỗ trợ */
export type PaymentMethod = 'Sepay' | 'COD' | 'Wallet';

/** Chi tiết từng món ăn trong một đơn hàng đã tạo */
export interface OrderItem {
  id?: number;
  orderId?: number;
  productId: number;
  productName: string;
  price: number;
  quantity: number;
  total: number;
  toppings?: string | null;
  selectedToppings?: any[] | null;
  note?: string | null;
}

/** Thông tin đơn hàng đầy đủ (đặt online giao tận nơi hoặc ăn tại bàn) */
export interface Order {
  id: number;
  orderCode: string;
  userId?: number | null;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  notes?: string | null;
  totalAmount: number;
  shippingFee?: number;
  discountAmount?: number;
  couponCode?: string | null;
  freeshipCouponCode?: string | null;
  groupCode?: string | null;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  cancelReason?: string | null;
  walletAmountUsed?: number;
  refundStatus?: 'None' | 'Refunded';
  branchId?: number;
  branchName?: string;
  orderType?: 'online' | 'dinein';
  tableId?: number | null;
  tableName?: string | null;
  createdAt: string;
  updatedAt: string;
  items?: OrderItem[];
}

/** Bàn ăn tại quán hỗ trợ đặt món qua mã QR */
export interface RestaurantTable {
  id: number;
  branchId: number;
  tableNumber: string;
  tableName: string;
  capacity: number;
  qrToken: string;
  isActive: boolean;
  createdAt?: string;
}

/** Bản ghi nhật ký thao tác của quản trị viên / nhân viên */
export interface AdminLog {
  id: number;
  adminId?: number | null;
  adminName: string;
  adminRole: string;
  branchId?: number | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  details?: string | null;
  createdAt: string;
}

/** Cấu hình mã giảm giá / voucher khuyến mãi */
export interface Coupon {
  id?: number | string;
  code: string;
  name: string;
  description: string;
  discountType: 'percentage' | 'fixed';
  discountValue: number;
  minOrderAmount: number;
  maxDiscountAmount?: number;
  requiresVietQR?: boolean;
  forNewUserOnly?: boolean;
  badge?: string;
  minTier?: 'Bronze' | 'Silver' | 'Gold' | 'Diamond';
  expiryDate?: string; // Định dạng ngày hết hạn: YYYY-MM-DD hoặc DD/MM/YYYY
  usageLimit?: number; // Tổng số lượt sử dụng tối đa cho phép
  usedCount?: number;  // Số lượt đã được sử dụng tính đến hiện tại
  categoryExclusive?: 'all' | 'rice' | 'drinks' | 'best_seller';
  isOneTimeUse?: boolean;
  isActive?: boolean;
  createdAt?: string;
  /** Phân loại voucher: 'food_discount' = giảm giá đồ ăn, 'freeship' = miễn/giảm phí giao hàng */
  couponType?: 'food_discount' | 'freeship';
}

/** Đánh giá sản phẩm của khách hàng */
export interface Review {
  id: number;
  productId: number;
  userId?: number | null;
  customerName: string;
  rating: number;
  comment: string;
  orderCode?: string | null;
  createdAt: string;
}

/** Tin nhắn trao đổi hỗ trợ khách hàng / khiếu nại đơn hàng */
export interface SupportMessage {
  id: number;
  orderCode?: string | null;
  userId?: number | null;
  senderRole: 'customer' | 'admin';
  senderName: string;
  message: string;
  isComplaint: boolean;
  status: 'open' | 'resolved';
  createdAt: string;
}

/** Món ăn được chọn bởi một thành viên trong phiên đặt hàng nhóm */
export interface GroupMemberItem {
  id: string;
  productId: number;
  productName: string;
  productImage?: string;
  price: number;
  quantity: number;
  toppings?: string | null;
  selectedToppings?: ProductTopping[];
  note?: string;
  total?: number;
}

/** Thông tin một thành viên tham gia phòng đặt nhóm */
export interface GroupMember {
  id: string;
  name: string;
  isHost: boolean;
  userId?: number | null;
  joinedAt: string;
  items: GroupMemberItem[];
}

/** Phiên đặt món theo nhóm (Group Order) cùng chia sẻ giỏ hàng và ưu đãi */
export interface GroupOrder {
  id?: number;
  code: string;
  hostName: string;
  hostUserId?: number | null;
  branchId?: number;
  status: 'active' | 'locked' | 'completed' | 'cancelled';
  orderCode?: string | null;
  members: GroupMember[];
  createdAt: string;
  updatedAt: string;
  totalMembers?: number;
  membersWithItemsCount?: number;
  totalQuantity?: number;
  subtotal?: number;
  discountPercentage?: number;
  discountAmount?: number;
  finalTotal?: number;
}

