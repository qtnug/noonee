'use client';

/**
 * Context quản lý giỏ hàng toàn cục cho ứng dụng NooNee Food.
 * Chức năng chính:
 * - Quản lý danh sách món trong giỏ theo từng tài khoản (userId) và từng cơ sở (branchId).
 * - Lưu giỏ hàng khách vãng lai vào localStorage và tự động gộp lên SQL Server khi đăng nhập.
 * - Đồng bộ trạng thái giỏ hàng lên API `/api/cart` kèm hàng đợi tuần tự, cơ chế retry và hủy request cũ.
 * - Cung cấp các thao tác thêm, xóa, cập nhật số lượng, ghi chú món, xóa toàn bộ và khôi phục giỏ hàng.
 */

import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { Product, CartItem, ProductTopping } from '@/types';
import { useAuth } from '@/context/AuthContext';
import { useBranch } from '@/context/BranchContext';
import { useToast } from '@/context/ToastContext';
import {
  generateCartItemId,
  normalizeCartItem,
  isProductAvailableAtBranch,
  normalizeBranchId,
  shouldResetCartOnBranchChange,
} from '@/lib/cartUtils';

/** Định nghĩa kiểu dữ liệu và các hàm thao tác mà CartContext cung cấp cho component con */
interface CartContextType {
  cart: CartItem[];
  addToCart: (
    product: Product,
    quantity?: number,
    selectedToppings?: ProductTopping[],
    note?: string
  ) => void;
  removeFromCart: (cartItemId: string | number) => void;
  updateQuantity: (cartItemId: string | number, quantity: number) => void;
  updateItemNote: (cartItemId: string, note: string) => void;
  clearCart: () => void;
  restoreCart: (items: CartItem[]) => void;
  totalItems: number;
  totalPrice: number;
  isCartOpen: boolean;
  setIsCartOpen: (open: boolean) => void;
  isLoaded: boolean;
  syncError: string | null;
}

/** Đại diện cho một tác vụ đồng bộ giỏ hàng chờ gửi lên server (cập nhật PUT hoặc xóa DELETE) */
type QueuedSyncOp =
  | { kind: 'put'; payload: string; scopeKey: string; epoch: number }
  | { kind: 'delete'; branchId: number | 'all'; emptyPayload: string; scopeKey: string; epoch: number };

const CartContext = createContext<CartContextType | undefined>(undefined);

/** Khóa localStorage cũ trước khi tách giỏ hàng riêng theo từng cơ sở */
const LEGACY_GUEST_CART_KEY = 'food_cart';
/** Tạo khóa localStorage giỏ hàng cho khách vãng lai theo ID cơ sở đã chuẩn hóa */
function guestCartKey(branchId: number): string {
  return `food_cart_branch_${normalizeBranchId(branchId)}`;
}

/**
 * Đọc giỏ hàng của khách vãng lai từ localStorage theo cơ sở.
 * Tự động di chuyển dữ liệu từ khóa cũ (`food_cart`) sang đúng cơ sở hợp lệ nếu tồn tại,
 * đồng thời chuẩn hóa cấu trúc item và lọc bỏ món không bán ở cơ sở hiện tại.
 */
function readGuestCart(branchId: number): CartItem[] {
  const safeBranch = normalizeBranchId(branchId);
  try {
    const key = guestCartKey(safeBranch);
    let saved = localStorage.getItem(key);

    // Di chuyển dữ liệu key cũ (nếu có) về đúng cơ sở hợp lệ rồi xóa key cũ
    if (!saved) {
      const legacy = localStorage.getItem(LEGACY_GUEST_CART_KEY);
      if (legacy) {
        const parsedLegacy = JSON.parse(legacy);
        if (Array.isArray(parsedLegacy)) {
          const validForB1 = (parsedLegacy.map(normalizeCartItem).filter(Boolean) as CartItem[]).filter(
            (i) => isProductAvailableAtBranch(i.product, 1)
          );
          const validForB2 = (parsedLegacy.map(normalizeCartItem).filter(Boolean) as CartItem[]).filter(
            (i) => isProductAvailableAtBranch(i.product, 2)
          );
          if (validForB1.length > 0) localStorage.setItem(guestCartKey(1), JSON.stringify(validForB1));
          if (validForB2.length > 0) localStorage.setItem(guestCartKey(2), JSON.stringify(validForB2));
        }
        localStorage.removeItem(LEGACY_GUEST_CART_KEY);
        saved = localStorage.getItem(key);
      }
    }

    if (!saved) return [];
    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed)) return [];
    return (parsed.map(normalizeCartItem).filter(Boolean) as CartItem[]).filter((item) =>
      isProductAvailableAtBranch(item.product, safeBranch)
    );
  } catch {
    return [];
  }
}

/** Xóa giỏ hàng khách vãng lai trong localStorage của một cơ sở cụ thể (và xóa khóa cũ nếu còn) */
function clearGuestCartForBranch(branchId: number) {
  try {
    localStorage.removeItem(guestCartKey(branchId));
    localStorage.removeItem(LEGACY_GUEST_CART_KEY);
  } catch {
    // Bỏ qua lỗi khi trình duyệt chặn hoặc không hỗ trợ localStorage
  }
}

/** Xóa toàn bộ giỏ hàng khách vãng lai của cả 2 cơ sở và khóa cũ */
function clearAllGuestCarts() {
  try {
    localStorage.removeItem(guestCartKey(1));
    localStorage.removeItem(guestCartKey(2));
    localStorage.removeItem(LEGACY_GUEST_CART_KEY);
  } catch {
    // Bỏ qua lỗi khi trình duyệt chặn hoặc không hỗ trợ localStorage
  }
}

/** Đóng gói danh sách món thành chuỗi JSON payload gửi lên server kèm branchId */
function toServerPayload(items: CartItem[], branchId: number): string {
  return JSON.stringify({
    branchId: normalizeBranchId(branchId),
    items: items.map((i) => ({
      productId: i.product.id,
      quantity: i.quantity,
      selectedToppings: (i.selectedToppings || []).map((t) => ({
        id: t.id,
        name: t.name,
        price: t.price,
      })),
      note: i.note || '',
    })),
  });
}

/** Phân tích và chuẩn hóa dữ liệu giỏ hàng trả về từ server, chỉ giữ lại món phục vụ tại cơ sở branchId */
function parseServerItems(data: unknown, branchId: number): CartItem[] {
  if (!Array.isArray(data)) return [];
  return (data.map(normalizeCartItem).filter(Boolean) as CartItem[]).filter((item) =>
    isProductAvailableAtBranch(item.product, branchId)
  );
}

/**
 * Provider bao bọc ứng dụng để cung cấp trạng thái và hành động giỏ hàng.
 * Tự động phân tách phạm vi giỏ hàng theo `userId` và `branchId` thông qua `scopeKey`.
 */
export function CartProvider({ children }: { children: React.ReactNode }) {
  const { user, isLoading: authLoading } = useAuth();
  const { currentBranch, isBranchReady, isAutoDetected } = useBranch();
  const toast = useToast();
  const userId = user?.id ?? null;
  const branchId = normalizeBranchId(currentBranch?.id);
  const scopeKey = `${userId ?? 'guest'}_${branchId}`;

  const [cart, setCart] = useState<CartItem[]>([]);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const [serverSyncReady, setServerSyncReady] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  // Các ref theo dõi scope hiện tại, tránh race condition khi đổi tài khoản/cơ sở hoặc đồng bộ liên tiếp
  const loadedScopeRef = useRef<string | undefined>(undefined);
  const prevUserIdRef = useRef<number | null | undefined>(undefined);
  const prevBranchIdRef = useRef<number | undefined>(undefined);
  const skipNextSaveRef = useRef<boolean>(false);
  const lastSyncedPayloadRef = useRef<string>('');
  const inFlightSyncRef = useRef<boolean>(false);
  const queuedSyncRef = useRef<QueuedSyncOp | null>(null);
  const syncEpochRef = useRef<number>(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  /**
   * Thực thi tuần tự hàng đợi đồng bộ giỏ hàng lên API `/api/cart`.
   * Có cơ chế thử lại (tối đa 2 lần với lỗi mạng/5xx), bỏ qua kết quả nếu epoch/scope đã thay đổi,
   * và thông báo lỗi cho người dùng qua toast khi đồng bộ thất bại hoàn toàn.
   */
  async function flushSyncQueue() {
    if (inFlightSyncRef.current) return;
    const next = queuedSyncRef.current;
    if (!next) return;

    queuedSyncRef.current = null;
    inFlightSyncRef.current = true;
    const MAX_RETRIES = 2;

    try {
      for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        if (syncEpochRef.current !== next.epoch || loadedScopeRef.current !== next.scopeKey) {
          return;
        }

        const controller = new AbortController();
        abortControllerRef.current = controller;

        try {
          const res =
            next.kind === 'delete'
              ? await fetch(`/api/cart?branchId=${next.branchId}`, {
                  method: 'DELETE',
                  keepalive: true,
                  signal: controller.signal,
                })
              : await fetch('/api/cart', {
                  method: 'PUT',
                  headers: { 'Content-Type': 'application/json' },
                  body: next.payload,
                  keepalive: true,
                  signal: controller.signal,
                });

          const data = await res.json().catch(() => null);
          if (res.ok && data?.success) {
            if (syncEpochRef.current === next.epoch && loadedScopeRef.current === next.scopeKey) {
              lastSyncedPayloadRef.current = next.kind === 'put' ? next.payload : next.emptyPayload;
              setSyncError(null);
            }
            return;
          }

          // Không thử lại với lỗi client/phân quyền (400/401/403) hoặc khi đã hết số lần retry
          if (res.status === 400 || res.status === 401 || res.status === 403 || attempt === MAX_RETRIES) {
            if (syncEpochRef.current === next.epoch && loadedScopeRef.current === next.scopeKey) {
              const msg =
                data?.message ||
                (next.kind === 'delete'
                  ? 'Không thể xóa giỏ hàng trên máy chủ. Vui lòng thử lại.'
                  : 'Không thể đồng bộ giỏ hàng lên máy chủ. Vui lòng kiểm tra kết nối.');
              setSyncError(msg);
              toast.error(msg);
            }
            return;
          }
        } catch (err: any) {
          if (err?.name === 'AbortError') {
            return;
          }
          if (attempt === MAX_RETRIES) {
            console.error('Không thể đồng bộ giỏ hàng lên tài khoản:', err);
            if (syncEpochRef.current === next.epoch && loadedScopeRef.current === next.scopeKey) {
              const msg =
                next.kind === 'delete'
                  ? 'Không thể xóa giỏ hàng trên máy chủ. Vui lòng thử lại.'
                  : 'Không thể đồng bộ giỏ hàng lên máy chủ. Vui lòng kiểm tra kết nối.';
              setSyncError(msg);
              toast.error(msg);
            }
            return;
          }
        }

        // Đợi một khoảng ngắn trước khi thử lại nếu chưa có thao tác mới hơn thay thế epoch này
        await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
        if (queuedSyncRef.current) {
          return;
        }
      }
    } finally {
      abortControllerRef.current = null;
      inFlightSyncRef.current = false;
      if (queuedSyncRef.current) {
        void flushSyncQueue();
      }
    }
  }

  /** Lên lịch đồng bộ giỏ hàng lên server: tăng epoch, hủy request đang chạy và ghi vào hàng đợi */
  function scheduleServerSync(payload: string, targetScopeKey: string) {
    syncEpochRef.current += 1;
    const epoch = syncEpochRef.current;
    abortControllerRef.current?.abort();
    queuedSyncRef.current = { kind: 'put', payload, scopeKey: targetScopeKey, epoch };
    void flushSyncQueue();
  }

  // 1. Nạp giỏ hàng khi đổi tài khoản; làm mới giỏ hàng khi người dùng chủ động chuyển cơ sở
  useEffect(() => {
    if (authLoading || !isBranchReady) return;
    if (loadedScopeRef.current === scopeKey) return;

    const hadLoadedScope = loadedScopeRef.current !== undefined;
    const prevUserId = prevUserIdRef.current;
    const prevBranchId = prevBranchIdRef.current;
    prevUserIdRef.current = userId;
    prevBranchIdRef.current = branchId;
    loadedScopeRef.current = scopeKey;
    if (hadLoadedScope) {
      // Ngăn Effect 2 trong cùng lần commit lưu lại trạng thái giỏ hàng cũ của scope trước đó
      skipNextSaveRef.current = true;
    }
    syncEpochRef.current += 1;
    abortControllerRef.current?.abort();
    lastSyncedPayloadRef.current = '';
    queuedSyncRef.current = null;
    setSyncError(null);
    setServerSyncReady(false);

    // Nếu người dùng chuyển cơ sở thủ công, reset giỏ hàng ở cả localStorage lẫn server
    if (shouldResetCartOnBranchChange(prevBranchId, branchId, isAutoDetected)) {
      setCart([]);
      clearAllGuestCarts();
      if (typeof userId === 'number') {
        const emptyPayload = toServerPayload([], branchId);
        lastSyncedPayloadRef.current = emptyPayload;
        queuedSyncRef.current = {
          kind: 'delete',
          branchId: 'all',
          emptyPayload,
          scopeKey,
          epoch: syncEpochRef.current,
        };
        setServerSyncReady(true);
        void flushSyncQueue();
      }
      setIsLoaded(true);
      return;
    }

    // Khách vãng lai: nếu vừa đăng xuất từ tài khoản thì xóa sạch giỏ, ngược lại đọc từ localStorage
    if (userId === null) {
      if (typeof prevUserId === 'number') {
        setCart([]);
        clearAllGuestCarts();
      } else {
        setCart(readGuestCart(branchId));
      }
      setIsLoaded(true);
      return;
    }

    // Đã đăng nhập: nếu có món khách vãng lai thì gộp lên server, ngược lại tải giỏ từ server
    setIsLoaded(false);
    const guestItems = readGuestCart(branchId);

    (async () => {
      try {
        const res =
          guestItems.length > 0
            ? await fetch('/api/cart/merge', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: toServerPayload(guestItems, branchId),
              })
            : await fetch(`/api/cart?branchId=${branchId}`, { cache: 'no-store' });
        const data = await res.json().catch(() => null);

        if (loadedScopeRef.current !== scopeKey) return;

        if (res.ok && data?.success) {
          const items = parseServerItems(data.data, branchId);
          lastSyncedPayloadRef.current = toServerPayload(items, branchId);
          setCart(items);
          clearGuestCartForBranch(branchId);
          setServerSyncReady(true);
        } else {
          setCart(guestItems);
        }
      } catch (err) {
        console.error('Không thể tải giỏ hàng của tài khoản:', err);
        if (loadedScopeRef.current === scopeKey) setCart(guestItems);
      } finally {
        if (loadedScopeRef.current === scopeKey) setIsLoaded(true);
      }
    })();
  }, [authLoading, isBranchReady, scopeKey, userId, branchId, isAutoDetected]);

  // 2. Lưu giỏ hàng mỗi khi state thay đổi: khách vãng lai lưu localStorage, đã đăng nhập đồng bộ server
  useEffect(() => {
    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false;
      return;
    }
    if (!isLoaded || !isBranchReady) return;
    if (loadedScopeRef.current !== scopeKey) return;

    if (userId === null) {
      try {
        localStorage.setItem(guestCartKey(branchId), JSON.stringify(cart));
      } catch {
        // Bỏ qua lỗi khi không ghi được vào localStorage
      }
      return;
    }

    if (!serverSyncReady) return;
    const payload = toServerPayload(cart, branchId);
    if (payload === lastSyncedPayloadRef.current) return;

    scheduleServerSync(payload, scopeKey);
  }, [cart, userId, branchId, scopeKey, isLoaded, isBranchReady, serverSyncReady]);

  /** Thêm món vào giỏ hàng; nếu trùng món + topping + ghi chú thì cộng dồn số lượng (tối đa 99) */
  const addToCart = (
    product: Product,
    quantity = 1,
    selectedToppings: ProductTopping[] = [],
    note = ''
  ) => {
    if (!isProductAvailableAtBranch(product, branchId)) {
      return;
    }
    const toppingsPrice = selectedToppings.reduce((sum, t) => sum + (t.price || 0), 0);
    const itemPrice = product.price + toppingsPrice;
    const cleanNote = note.trim();
    const cartItemId = generateCartItemId(product.id, selectedToppings, cleanNote);

    setCart((prev) => {
      const existingIndex = prev.findIndex((item) => item.cartItemId === cartItemId);
      if (existingIndex > -1) {
        return prev.map((item, idx) =>
          idx === existingIndex
            ? { ...item, quantity: Math.min(99, item.quantity + quantity) }
            : item
        );
      }
      return [
        ...prev,
        {
          cartItemId,
          product,
          quantity: Math.min(99, quantity),
          selectedToppings,
          note: cleanNote,
          itemPrice,
        },
      ];
    });
  };

  /** Xóa một dòng khỏi giỏ hàng theo `cartItemId` (hoặc `product.id` để tương thích ngược) */
  const removeFromCart = (cartItemId: string | number) => {
    setCart((prev) =>
      prev.filter(
        (item) =>
          item.cartItemId !== String(cartItemId) &&
          item.product.id !== Number(cartItemId)
      )
    );
  };

  /** Cập nhật số lượng của một dòng giỏ hàng (tối đa 99); nếu <= 0 thì xóa dòng đó */
  const updateQuantity = (cartItemId: string | number, quantity: number) => {
    if (quantity <= 0) {
      removeFromCart(cartItemId);
      return;
    }
    setCart((prev) =>
      prev.map((item) => {
        if (
          item.cartItemId === String(cartItemId) ||
          item.product.id === Number(cartItemId)
        ) {
          return { ...item, quantity: Math.min(99, quantity) };
        }
        return item;
      })
    );
  };

  /**
   * Cập nhật ghi chú cho một dòng giỏ hàng và tính lại `cartItemId`.
   * Nếu ghi chú mới trùng với một dòng khác đang có trong giỏ thì gộp số lượng hai dòng lại.
   */
  const updateItemNote = (cartItemId: string, note: string) => {
    const cleanNote = note.trim();
    setCart((prev) => {
      const targetIndex = prev.findIndex((item) => item.cartItemId === cartItemId);
      if (targetIndex === -1) return prev;
      const target = prev[targetIndex];
      const nextCartItemId = generateCartItemId(
        target.product.id,
        target.selectedToppings || [],
        cleanNote
      );
      if (nextCartItemId === target.cartItemId) {
        return prev.map((item, idx) =>
          idx === targetIndex ? { ...item, note: cleanNote } : item
        );
      }
      const duplicateIndex = prev.findIndex(
        (item, idx) => idx !== targetIndex && item.cartItemId === nextCartItemId
      );
      if (duplicateIndex > -1) {
        return prev
          .map((item, idx) =>
            idx === duplicateIndex
              ? { ...item, quantity: Math.min(99, item.quantity + target.quantity) }
              : item
          )
          .filter((_, idx) => idx !== targetIndex);
      }
      return prev.map((item, idx) =>
        idx === targetIndex
          ? { ...item, cartItemId: nextCartItemId, note: cleanNote }
          : item
      );
    });
  };

  /** Xóa toàn bộ giỏ hàng của cơ sở hiện tại và gửi lệnh DELETE lên server nếu đã đăng nhập */
  const clearCart = () => {
    setCart([]);
    if (typeof userId === 'number' && serverSyncReady) {
      const emptyPayload = toServerPayload([], branchId);
      lastSyncedPayloadRef.current = emptyPayload;
      syncEpochRef.current += 1;
      const epoch = syncEpochRef.current;
      abortControllerRef.current?.abort();
      queuedSyncRef.current = {
        kind: 'delete',
        branchId,
        emptyPayload,
        scopeKey,
        epoch,
      };
      void flushSyncQueue();
    }
  };

  /** Khôi phục danh sách món vào giỏ hàng (dùng cho tính năng đặt lại đơn cũ), chỉ giữ món hợp lệ tại cơ sở hiện tại */
  const restoreCart = (items: CartItem[]) => {
    const valid = (items.map(normalizeCartItem).filter(Boolean) as CartItem[]).filter((item) =>
      isProductAvailableAtBranch(item.product, branchId)
    );
    setCart(valid);
  };

  // Tổng số lượng tất cả món và tổng tạm tính (đã bao gồm giá topping)
  const totalItems = cart.reduce((sum, item) => sum + item.quantity, 0);
  const totalPrice = cart.reduce(
    (sum, item) => sum + (item.itemPrice || item.product.price) * item.quantity,
    0
  );

  return (
    <CartContext.Provider
      value={{
        cart,
        addToCart,
        removeFromCart,
        updateQuantity,
        updateItemNote,
        clearCart,
        restoreCart,
        totalItems,
        totalPrice,
        isCartOpen,
        setIsCartOpen,
        isLoaded,
        syncError,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

/** Hook truy cập CartContext; bắt buộc phải được gọi bên trong CartProvider */
export function useCart() {
  const context = useContext(CartContext);
  if (!context) {
    throw new Error('useCart must be used within a CartProvider');
  }
  return context;
}
