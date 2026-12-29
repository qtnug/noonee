'use client';

/**
 * Tệp: AIChatBot.tsx
 * Mục đích: Trợ lý AI tư vấn thực đơn NooNee nổi ở góc màn hình (có thể kéo thả vị trí).
 * Hỗ trợ hội thoại theo ngữ cảnh từng cơ sở (lưu trong sessionStorage), gọi `/api/ai-chat`,
 * gợi ý món nhanh không tốn lượt API từ dữ liệu SQL Server của cơ sở hiện tại và thêm món trực tiếp vào giỏ hàng.
 * Tính năng: Trợ lý tư vấn món ăn AI cho khách hàng (Client Chatbot Widget).
 */

import React, { useState, useEffect, useRef, useMemo } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  CiStar as Sparkles,
  CiCircleRemove as X,
  CiPaperplane as Send,
  CiUndo as RotateCcw,
  CiFaceSmile as Bot,
  CiUser as User,
  CiShoppingBasket as ShoppingBag,
  CiCircleChevDown as ChevronDown,
  CiCircleCheck as Check,
  CiLocationOn as MapPin,
  CiCircleAlert as AlertCircle,
} from 'react-icons/ci';
import { Product } from '@/types';
import { formatVND } from '@/lib/utils';
import { useCart } from '@/context/CartContext';
import { useBranch } from '@/context/BranchContext';
import { isProductAvailableAtBranch } from '@/lib/cartUtils';
import ProductOptionsModal from '@/components/ProductOptionsModal';

/**
 * Cấu trúc một tin nhắn trong lịch sử trò chuyện với trợ lý NooNee.
 */
interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  recommendedProducts?: Product[];
  timestamp: string;
}

/**
 * Cấu hình một nút gợi ý nhanh theo nhóm món ăn (chọn ngẫu nhiên từ menu cơ sở, không gọi API AI).
 */
interface QuickCategory {
  id: string;
  label: string;
  filter: (p: Product, branchId: number) => boolean;
  intro: (name: string, price: string, desc: string, branchShortName: string) => string;
}

// Cấu hình các nút gợi ý nhanh: Chọn ngẫu nhiên tức thì từ thực đơn SQL Server đồng bộ theo cơ sở đang chọn
const QUICK_CATEGORIES: QuickCategory[] = [
  {
    id: 'branch_signature',
    label: '⭐ Đặc trưng cơ sở',
    filter: (p, branchId) => p.isAvailable && Number(p.branchId) === branchId,
    intro: (name, price, desc, branchShortName) =>
      `Món đặc trưng riêng tại **CS ${branchShortName}**: **${name}** (${price}). ${desc}`,
  },
  {
    id: 'best_seller',
    label: '🔥 Bán chạy nhất',
    filter: (p) => p.isAvailable && p.isFeatured,
    intro: (name, price, desc, branchShortName) =>
      `Món bán chạy hàng đầu tại **CS ${branchShortName}**: **${name}** (${price}). ${desc}`,
  },
  {
    id: 'rice',
    label: '🍱 Cơm ngon no bụng',
    filter: (p) => p.categoryId === 1 && p.isAvailable,
    intro: (name, price, desc) =>
      `Bữa cơm hôm nay, NooNee gợi ý bạn thử ngay món **${name}** (${price}). ${desc} Mời bạn thưởng thức nhé!`,
  },
  {
    id: 'noodle',
    label: '🍜 Bún & Phở nóng hổi',
    filter: (p) => (p.categoryId === 4 || p.categoryId === 5) && p.isAvailable,
    intro: (name, price, desc) =>
      `Thèm món nước nóng hổi? NooNee chọn cho bạn **${name}** (${price}) nước dùng đậm đà thơm phức! ${desc}`,
  },
  {
    id: 'tea_juice',
    label: '🥤 Trà sữa & Nước ép',
    // Chỉ chọn trà, trà sữa, nước ép, sinh tố và đồ uống đặc trưng; loại trừ cà phê, nước ngọt đóng chai, nước lọc và chè/tráng miệng
    filter: (p) => {
      if (p.categoryId !== 3 || !p.isAvailable) return false;
      const s = (p.slug || '').toLowerCase();
      if (s.includes('ca-phe') || s.includes('bac-xiu') || s.includes('americano')) return false;
      if (s.includes('coca') || s.includes('sting') || s.includes('7up') || s.includes('mirinda') || s.includes('nuoc-loc')) return false;
      if (s.includes('che-') || s.includes('sua-chua') || s.includes('tao-pho')) return false;
      return true;
    },
    intro: (name, price, desc) =>
      `Giải khát thanh mát cùng **${name}** (${price}) bạn nhé! ${desc}`,
  },
  {
    id: 'snack',
    label: '🍟 Ăn vặt giòn ngon',
    filter: (p) => p.categoryId === 2 && p.isAvailable,
    intro: (name, price, desc) =>
      `NooNee gợi ý món ăn vặt nhâm nhi cực đã: **${name}** (${price}). ${desc}`,
  },
  {
    id: 'coffee',
    label: '☕ Cà phê đậm vị',
    filter: (p) => {
      if (p.categoryId !== 3 || !p.isAvailable) return false;
      const s = (p.slug || '').toLowerCase();
      return s.includes('ca-phe') || s.includes('bac-xiu') || s.includes('americano');
    },
    intro: (name, price) =>
      `Tỉnh táo và tràn đầy năng lượng với ly **${name}** (${price}) thơm nồng đậm đà!`,
  },
  {
    id: 'dessert',
    label: '🍧 Chè & Sữa chua',
    filter: (p) => {
      if (p.categoryId !== 3 || !p.isAvailable) return false;
      const s = (p.slug || '').toLowerCase();
      return s.includes('che-') || s.includes('sua-chua') || s.includes('tao-pho');
    },
    intro: (name, price, desc) =>
      `Tráng miệng ngọt ngào thanh mát cùng **${name}** (${price}). ${desc}`,
  },
  {
    id: 'random',
    label: '🎲 Món ngẫu nhiên hôm nay',
    filter: (p) => p.isAvailable,
    intro: (name, price, desc) =>
      `Bốc thăm ngẫu nhiên hôm nay thuộc về: **${name}** (${price})! ${desc}`,
  },
];

/**
 * Component định dạng nhẹ văn bản Markdown trong tin nhắn (in đậm, danh sách đầu dòng và trích dẫn).
 */
function MarkdownText({ content }: { content: string }) {
  const lines = content.split('\n');

  return (
    <div className="space-y-1 leading-relaxed text-sm">
      {lines.map((line, idx) => {
        const trimmed = line.trim();

        if (!trimmed) {
          return <div key={idx} className="h-1" />;
        }

        // Khối trích dẫn (Blockquote)
        if (trimmed.startsWith('>')) {
          const quoteText = trimmed.replace(/^>\s*/, '');
          return (
            <div
              key={idx}
              className="bg-amber-50 border-l-2 border-amber-400 pl-2 py-0.5 text-xs text-amber-900 rounded-r my-1"
            >
              {renderFormattedInline(quoteText)}
            </div>
          );
        }

        // Gạch đầu dòng (Bullet point)
        if (trimmed.startsWith('•') || trimmed.startsWith('-') || trimmed.startsWith('*')) {
          const bulletText = trimmed.replace(/^[•\-\*]\s*/, '');
          return (
            <div key={idx} className="flex items-start gap-1.5 pl-0.5">
              <span className="text-[#A30029] text-xs mt-0.5 shrink-0">•</span>
              <span className="flex-1">{renderFormattedInline(bulletText)}</span>
            </div>
          );
        }

        return <p key={idx}>{renderFormattedInline(trimmed)}</p>;
      })}
    </div>
  );
}

/**
 * Xử lý định dạng nội tuyến cho các đoạn `**in đậm**` và `` `mã code` `` trong một dòng văn bản.
 */
function renderFormattedInline(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);

  return parts.map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={index} className="font-semibold text-gray-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={index}
          className="bg-gray-100 text-[#A30029] px-1 py-0.5 rounded text-xs font-mono font-medium"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

/**
 * Component Chatbot AI tư vấn món ăn cho khách hàng NooNee Food.
 * Tự động ẩn trên các trang `/admin` và `/dine-in`.
 */
export default function AIChatBot() {
  const pathname = usePathname();
  const { addToCart } = useCart();
  const { currentBranch, isBranchReady } = useBranch();
  const activeBranchId = currentBranch.id;
  // Lưu lịch sử chat tách riêng theo từng cơ sở trong sessionStorage
  const chatStorageKey = `noonee_ai_messages_branch_${activeBranchId}`;

  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputMessage, setInputMessage] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [showTooltip, setShowTooltip] = useState(true);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const [modalProduct, setModalProduct] = useState<Product | null>(null);
  const [menuProducts, setMenuProducts] = useState<Product[]>([]);
  const activeBranchIdRef = useRef(activeBranchId);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Cập nhật ref cơ sở hiện tại để kiểm tra chống ghi đè khi người dùng đổi cơ sở giữa chừng
  useEffect(() => {
    activeBranchIdRef.current = activeBranchId;
  }, [activeBranchId]);

  // Dọn dẹp timer hiển thị thông báo toast khi component bị hủy
  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Hiển thị thông báo nhanh ở đầu cửa sổ chat và tự ẩn sau vài giây
  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ message, type });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, type === 'error' ? 3200 : 2500);
  };

  // Trạng thái và ref phục vụ kéo thả vị trí nút Chatbot trên màn hình
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const buttonContainerRef = useRef<HTMLDivElement>(null);
  const isDraggingRef = useRef(false);
  const hasMovedRef = useRef(false);
  const dragStartRef = useRef<{ startX: number; startY: number; btnX: number; btnY: number }>({
    startX: 0,
    startY: 0,
    btnX: 0,
    btnY: 0,
  });

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Xử lý kéo thả nút chatbot cho cả chuột và cảm ứng (Pointer Events)
  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    isDraggingRef.current = true;
    hasMovedRef.current = false;
    setShowTooltip(false);

    const el = buttonContainerRef.current;
    const rect = el
      ? el.getBoundingClientRect()
      : { left: window.innerWidth - 72, top: window.innerHeight - 80 };

    dragStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      btnX: rect.left,
      btnY: rect.top,
    };

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch { }
  };

  // Cập nhật tọa độ nút theo chuyển động con trỏ, giới hạn trong vùng hiển thị trình duyệt
  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!isDraggingRef.current) return;
    const dx = e.clientX - dragStartRef.current.startX;
    const dy = e.clientY - dragStartRef.current.startY;

    // Phân biệt giữa thao tác kéo (> 4px) và bấm mở cửa sổ chat
    if (Math.hypot(dx, dy) > 4) {
      hasMovedRef.current = true;
    }

    if (hasMovedRef.current) {
      const btnSize = 56;
      const margin = 12;
      const newX = Math.max(
        margin,
        Math.min(window.innerWidth - btnSize - margin, dragStartRef.current.btnX + dx)
      );
      const newY = Math.max(
        margin,
        Math.min(window.innerHeight - btnSize - margin, dragStartRef.current.btnY + dy)
      );
      setPosition({ x: newX, y: newY });
    }
  };

  // Kết thúc thao tác kéo hoặc đóng/mở popup nếu người dùng chỉ bấm nhẹ
  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch { }

    if (!hasMovedRef.current) {
      setIsOpen((prev) => !prev);
    }
  };

  // Tính toán vị trí hiển thị cửa sổ popup tương đối theo vị trí nút sau khi người dùng kéo thả
  const popupStyle = useMemo(() => {
    if (!position) return undefined;
    const winW = typeof window !== 'undefined' ? window.innerWidth : 400;
    const winH = typeof window !== 'undefined' ? window.innerHeight : 700;
    const isRight = position.x > winW / 2;
    const isBottom = position.y > winH / 2;
    const popupW = Math.min(winW - 24, 410);
    const popupH = Math.min(winH - 100, 590);

    const left = isRight
      ? Math.max(12, position.x + 56 - popupW)
      : Math.min(winW - popupW - 12, position.x);
    const top = isBottom
      ? Math.max(12, position.y - popupH - 12)
      : Math.min(winH - popupH - 12, position.y + 68);

    return {
      position: 'fixed' as const,
      left: `${left}px`,
      top: `${top}px`,
      width: `${popupW}px`,
      height: `${popupH}px`,
      right: 'auto',
      bottom: 'auto',
    };
  }, [position]);

  // Cuộn khung chat xuống tin nhắn mới nhất
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  // Tự động cuộn xuống cuối và focus ô nhập tin nhắn mỗi khi mở hộp thoại hoặc có tin nhắn mới
  useEffect(() => {
    if (isOpen) {
      scrollToBottom();
      setShowTooltip(false);
      setTimeout(() => {
        inputRef.current?.focus();
      }, 150);
    }
  }, [isOpen, messages]);

  // Tạo lời chào mở đầu gắn với tên cơ sở đang được chọn
  const createWelcomeMessage = (branchId: number, branchShortName: string): Message => ({
    id: `welcome_b${branchId}_${Date.now()}`,
    role: 'assistant',
    content: `Xin chào bạn! Mình là **NooNee** 🍽️ — đang tư vấn thực đơn tại **CS ${branchShortName}**.\n\nBạn đang thèm món gì, muốn ăn trong tầm giá nào hay muốn thử món đặc trưng của cơ sở này?`,
    timestamp: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
  });

  // Tải thực đơn trực tiếp từ SQL Server đồng bộ theo cơ sở đang chọn
  useEffect(() => {
    if (!isBranchReady) return;
    const controller = new AbortController();
    setMenuProducts([]);

    fetch(`/api/food-menu?branchId=${activeBranchId}`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then((res) => res.json())
      .then((res) => {
        if (res.success && Array.isArray(res.data)) {
          setMenuProducts(res.data);
        }
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          console.error('Error fetching branch menu for chatbot:', err);
        }
      });

    return () => controller.abort();
  }, [activeBranchId, isBranchReady]);

  // Nạp lịch sử hội thoại theo cơ sở từ sessionStorage và lọc bỏ món không còn bán tại cơ sở đó
  useEffect(() => {
    if (!isBranchReady) return;
    setIsLoading(false);
    try {
      const saved = sessionStorage.getItem(chatStorageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const sanitized: Message[] = parsed.map((m: Message) => ({
            ...m,
            recommendedProducts: Array.isArray(m.recommendedProducts)
              ? m.recommendedProducts.filter(
                  (p) => p?.isAvailable !== false && isProductAvailableAtBranch(p, activeBranchId)
                )
              : m.recommendedProducts,
          }));
          setMessages(sanitized);
          return;
        }
      }
    } catch {
      // Bỏ qua lỗi đọc sessionStorage (ví dụ chế độ ẩn danh bị chặn lưu trữ)
    }
    setMessages([createWelcomeMessage(activeBranchId, currentBranch.shortName)]);
  }, [activeBranchId, chatStorageKey, currentBranch.shortName, isBranchReady]);

  // Cập nhật danh sách tin nhắn lên state và đồng bộ vào sessionStorage
  const updateMessages = (newMessages: Message[], targetStorageKey = chatStorageKey) => {
    if (targetStorageKey === chatStorageKey) {
      setMessages(newMessages);
    }
    try {
      sessionStorage.setItem(targetStorageKey, JSON.stringify(newMessages));
    } catch {
      // Bỏ qua lỗi ghi sessionStorage nếu dung lượng đầy hoặc bị chặn
    }
  };

  // Xóa lịch sử hội thoại hiện tại và đặt lại lời chào mặc định của cơ sở
  const handleResetChat = () => {
    const defaultWelcome = createWelcomeMessage(activeBranchId, currentBranch.shortName);
    updateMessages([defaultWelcome]);
  };

  /**
   * Xử lý khi người dùng nhập câu hỏi tùy chỉnh:
   * Gửi lịch sử hội thoại và `branchId` lên API `/api/ai-chat` để tư vấn món theo thực đơn SQL Server.
   */
  const handleSendMessage = async () => {
    const query = inputMessage.trim();
    if (!query || isLoading) return;

    const reqBranchId = activeBranchId;
    const reqStorageKey = chatStorageKey;

    setInputMessage('');

    const userMessage: Message = {
      id: `user_${Date.now()}`,
      role: 'user',
      content: query,
      timestamp: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
    };

    const nextHistory = [...messages, userMessage];
    updateMessages(nextHistory, reqStorageKey);
    setIsLoading(true);

    // Lưu phản hồi vào đúng sessionStorage của cơ sở lúc gửi request và chỉ cập nhật UI nếu cơ sở chưa đổi
    const commitReply = (botMessage: Message) => {
      const finalHistory = [...nextHistory, botMessage];
      try {
        sessionStorage.setItem(reqStorageKey, JSON.stringify(finalHistory));
      } catch {
        // Bỏ qua lỗi ghi sessionStorage
      }
      if (activeBranchIdRef.current === reqBranchId) {
        setMessages(finalHistory);
      }
    };

    try {
      const res = await fetch('/api/ai-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: nextHistory.map(({ role, content }) => ({ role, content })),
          branchId: reqBranchId,
        }),
      });

      const data = await res.json();
      const timestamp = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });

      if (data.success) {
        // Lọc an toàn chỉ giữ các món gợi ý đang phục vụ tại cơ sở gửi yêu cầu
        const validRecommended: Product[] = Array.isArray(data.recommendedProducts)
          ? data.recommendedProducts.filter(
              (p: Product) => p?.isAvailable !== false && isProductAvailableAtBranch(p, reqBranchId)
            )
          : [];
        commitReply({
          id: `bot_${Date.now()}`,
          role: 'assistant',
          content: data.reply || 'Dạ NooNee gợi ý bạn các món ngon bên dưới nhé!',
          recommendedProducts: validRecommended,
          timestamp,
        });
      } else {
        commitReply({
          id: `bot_err_${Date.now()}`,
          role: 'assistant',
          content: data.message || 'NooNee đang bận chút xíu. Bạn hãy thử lại hoặc xem thực đơn nhé!',
          timestamp,
        });
      }
    } catch (err) {
      console.error('AIChatBot fetch error:', err);
      commitReply({
        id: `bot_err_${Date.now()}`,
        role: 'assistant',
        content: 'Không thể kết nối lúc này. Vui lòng thử lại sau ít giây nhé!',
        timestamp: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
      });
    } finally {
      if (activeBranchIdRef.current === reqBranchId) {
        setIsLoading(false);
      }
    }
  };

  /**
   * Xử lý bấm nút gợi ý danh mục nhanh: KHÔNG GỌI API AI!
   * Chọn ngẫu nhiên một món đang phục vụ từ dữ liệu SQL Server khớp với danh mục và cơ sở hiện tại.
   */
  const handleQuickCategoryClick = (category: QuickCategory) => {
    if (isLoading) return;

    const branchAvailableMenu = menuProducts.filter(
      (p) => p.isAvailable && isProductAvailableAtBranch(p, activeBranchId)
    );
    const candidates = branchAvailableMenu.filter((p) => category.filter(p, activeBranchId));

    let picked: Product | null = null;
    if (candidates.length > 0) {
      const randomIndex = Math.floor(Math.random() * candidates.length);
      picked = candidates[randomIndex];
    } else if (branchAvailableMenu.length > 0) {
      // Fallback sang món ngẫu nhiên khác của cơ sở nếu nhóm lọc chưa có món phù hợp
      picked = branchAvailableMenu[Math.floor(Math.random() * branchAvailableMenu.length)];
    }

    const userMessage: Message = {
      id: `user_${Date.now()}`,
      role: 'user',
      content: category.label,
      timestamp: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
    };

    let replyText = '';
    if (picked) {
      const formattedPrice = formatVND(picked.price);
      replyText = category.intro(
        picked.name,
        formattedPrice,
        picked.description || '',
        currentBranch.shortName
      );
    } else {
      replyText = `Dạ thực đơn tại **CS ${currentBranch.shortName}** đang được tải, bạn thử lại sau giây lát nhé!`;
    }

    const botMessage: Message = {
      id: `bot_${Date.now()}`,
      role: 'assistant',
      content: replyText,
      recommendedProducts: picked ? [picked] : [],
      timestamp: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
    };

    updateMessages([...messages, userMessage, botMessage]);
  };

  // Xử lý thêm món từ thẻ gợi ý vào giỏ hàng (mở modal chọn topping nếu món có topping đi kèm)
  const handleProductCardAddToCart = (product: Product) => {
    if (!product.isAvailable || !isProductAvailableAtBranch(product, activeBranchId)) {
      showToast(
        `Món "${product.name}" hiện không phục vụ tại CS ${currentBranch.shortName}.`,
        'error'
      );
      return;
    }

    if (product.toppings && product.toppings.length > 0) {
      setModalProduct(product);
      return;
    }

    addToCart(product, 1);
    showToast(`Đã thêm "${product.name}" vào giỏ hàng (${currentBranch.shortName})!`, 'success');
  };

  // Ẩn nút AI và cửa sổ chat trên các trang quản trị (/admin), đặt món tại bàn QR (/dine-in) và trang CSKH trực tuyến (/contact)
  if (pathname?.startsWith('/admin') || pathname?.startsWith('/dine-in') || pathname?.startsWith('/contact')) {
    return null;
  }

  return (
    <>
      {/* ================= NÚT TRÒ CHUYỆN NỔI CÓ THỂ KÉO THẢ Ở GÓC MÀN HÌNH ================= */}
      <div
        ref={buttonContainerRef}
        style={
          position
            ? {
              position: 'fixed',
              left: `${position.x}px`,
              top: `${position.y}px`,
              zIndex: 40,
            }
            : undefined
        }
        className={`${position ? '' : 'fixed bottom-20 md:bottom-6 right-4 md:right-6'
          } z-40 flex items-center select-none touch-none`}
      >
        {/* Bong bóng gợi ý chào hỏi (tự ẩn khi đã mở chat hoặc kéo nút ra khỏi vị trí mặc định) */}
        {!isOpen && showTooltip && !position && (
          <div className="hidden sm:flex items-center gap-2 mr-3 bg-white text-[#1f2937] text-xs font-medium px-3.5 py-2 rounded-full shadow-lg border border-[#fecdd3] animate-bounce duration-1000">
            <Sparkles className="w-3.5 h-3.5 text-[#A30029] shrink-0" />
            <span>Hôm nay ăn gì? Bấm để hỏi quán nhé!</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setShowTooltip(false);
              }}
              className="text-gray-400 hover:text-gray-600 ml-1 p-0.5"
              aria-label="Đóng gợi ý"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* Nút bấm nổi hỗ trợ kéo thả vị trí */}
        <button
          type="button"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          aria-label={isOpen ? 'Đóng tư vấn' : 'Mở tư vấn món ăn (Kéo để di chuyển)'}
          title={isOpen ? 'Đóng tư vấn' : 'NooNee (Bấm để mở, kéo để di chuyển vị trí)'}
          className={`relative group flex items-center justify-center rounded-full shadow-xl transition-shadow cursor-grab active:cursor-grabbing select-none touch-none ${isOpen
            ? 'w-11 h-11 md:w-12 md:h-12 bg-gray-800 text-white hover:bg-gray-900'
            : 'w-12 h-12 md:w-14 md:h-14 bg-gradient-to-tr from-[#A30029] via-[#f03d52] to-[#ff5b4f] text-white hover:scale-105 active:scale-95 shadow-[#A30029]/30'
            }`}
        >
          {!isOpen && (
            <span className="absolute -inset-1 rounded-full bg-[#A30029] opacity-30 animate-ping pointer-events-none" />
          )}

          {isOpen ? (
            <ChevronDown className="w-5 h-5 md:w-6 md:h-6 transition-transform group-hover:translate-y-0.5" />
          ) : (
            <div className="relative flex items-center justify-center">
              <Bot className="w-6 h-6 md:w-7 md:h-7" />
              <Sparkles className="w-3 h-3 md:w-3.5 md:h-3.5 absolute -top-1.5 -right-1.5 text-amber-300" />
            </div>
          )}

          {!isOpen && (
            <span className="absolute bottom-0 right-0 w-3.5 h-3.5 bg-emerald-500 border-2 border-white rounded-full" />
          )}
        </button>
      </div>

      {/* ================= CỬA SỔ POPUP HỘI THOẠI CHATBOT ================= */}
      {isOpen && (
        <div
          style={popupStyle}
          className={`${popupStyle
            ? ''
            : 'fixed bottom-24 md:bottom-20 right-4 md:right-6 w-[calc(100vw-2rem)] sm:w-[410px] h-[590px] max-h-[calc(100dvh-7.5rem)]'
            } z-50 bg-white rounded-2xl shadow-2xl border border-[#fed7aa]/60 sm:border-[#fecdd3] flex flex-col overflow-hidden transition-all duration-300 animate-in fade-in slide-in-from-bottom-5`}
          role="dialog"
          aria-label="NooNee"
        >
          {/* Phần đầu cửa sổ chat - Ẩn hoàn toàn thông tin nguồn model / API */}
          <div className="bg-gradient-to-r from-[#A30029] via-[#e52844] to-[#f43f5e] text-white px-4 py-3 flex items-center justify-between shrink-0 shadow-xs">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-full bg-white/15 backdrop-blur-xs flex items-center justify-center border border-white/20 relative shrink-0">
                <Bot className="w-5 h-5 text-white" />
                <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 bg-emerald-400 border border-[#A30029] rounded-full" />
              </div>
              <div>
                <h3 className="font-bold text-sm leading-tight">NooNee</h3>
                <p className="text-[11px] text-white/90 flex items-center gap-1 mt-0.5 leading-none">
                  <MapPin className="w-3 h-3 shrink-0" />
                  <span className="truncate max-w-[210px]">CS {currentBranch.shortName}</span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleResetChat}
                title="Bắt đầu lại cuộc trò chuyện"
                aria-label="Xóa lịch sử chat"
                className="p-1.5 text-white/80 hover:text-white hover:bg-white/15 rounded-lg transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                title="Thu nhỏ"
                aria-label="Đóng cửa sổ chat"
                className="p-1.5 text-white/80 hover:text-white hover:bg-white/15 rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Thông báo Toast khi thêm món vào giỏ hoặc có lỗi */}
          {toast && (
            <div
              className={`${
                toast.type === 'error' ? 'bg-amber-600' : 'bg-emerald-600'
              } text-white text-xs px-3 py-1.5 flex items-center justify-center gap-1.5 animate-in fade-in slide-in-from-top-2 duration-200`}
            >
              {toast.type === 'error' ? (
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Check className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{toast.message}</span>
            </div>
          )}

          {/* Khung hiển thị lịch sử tin nhắn */}
          <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-3 bg-[#fdfcfb]">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex gap-2.5 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                {msg.role === 'assistant' && (
                  <div className="w-7 h-7 rounded-full bg-[#fdf2f2] border border-[#fecdd3] flex items-center justify-center text-[#A30029] shrink-0 mt-0.5">
                    <Bot className="w-4 h-4" />
                  </div>
                )}

                <div
                  className={`flex flex-col ${msg.role === 'user' ? 'items-end max-w-[82%]' : 'items-start max-w-[88%]'
                    }`}
                >
                  <div
                    className={`px-3.5 py-2.5 rounded-2xl shadow-xs text-sm ${msg.role === 'user'
                      ? 'bg-[#A30029] text-white rounded-tr-xs'
                      : 'bg-white border border-[#eaeaea] text-[#1f2937] rounded-tl-xs'
                      }`}
                  >
                    <MarkdownText content={msg.content} />

                    {/* Danh sách thẻ món ăn được NooNee gợi ý kèm nút thêm vào giỏ */}
                    {msg.recommendedProducts && msg.recommendedProducts.length > 0 && (
                      <div className="mt-2.5 pt-2 border-t border-gray-100 space-y-2 w-full">
                        <div className="grid grid-cols-1 gap-2">
                          {msg.recommendedProducts.map((product) => (
                            <div
                              key={product.id}
                              className="bg-[#fafafa] hover:bg-white rounded-xl border border-gray-200 p-2 flex items-center gap-2.5 transition-all duration-200 hover:border-[#fecdd3] hover:shadow-xs group/item"
                            >
                              <Link
                                href={`/product/${product.slug}`}
                                className="relative w-14 h-14 min-w-[56px] min-h-[56px] max-w-[56px] max-h-[56px] rounded-lg overflow-hidden shrink-0 bg-gray-100 border border-gray-200 block"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={product.image}
                                  alt={product.name}
                                  className="w-full h-full object-cover object-center group-hover/item:scale-105 transition-transform duration-300"
                                  loading="lazy"
                                />
                              </Link>

                              <div className="flex-1 min-w-0">
                                <Link
                                  href={`/product/${product.slug}`}
                                  className="font-semibold text-xs text-gray-900 truncate block hover:text-[#A30029] transition-colors"
                                  title={product.name}
                                >
                                  {product.name}
                                </Link>
                                <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                                  <span className="text-[#A30029] font-bold text-xs">
                                    {formatVND(product.price)}
                                  </span>
                                  {product.rating > 0 && (
                                    <span className="text-[10px] text-amber-600 flex items-center gap-0.5">
                                      <Sparkles className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
                                      {product.rating}
                                    </span>
                                  )}
                                  {Number(product.branchId) === activeBranchId && (
                                    <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-rose-50 text-[#A30029] border border-rose-200 leading-none">
                                      Riêng CS này
                                    </span>
                                  )}
                                </div>
                                <span className="text-[10px] text-gray-500 truncate block">
                                  {product.categoryName}
                                  {(product.soldCount || 0) > 0 ? ` • Đã bán ${product.soldCount}` : ''}
                                </span>
                              </div>

                              <button
                                type="button"
                                onClick={() => handleProductCardAddToCart(product)}
                                className="shrink-0 bg-[#A30029] hover:bg-[#c9142e] text-white p-2 rounded-lg text-xs font-medium flex items-center gap-1 shadow-xs transition-colors cursor-pointer"
                                title="Thêm vào giỏ hàng"
                              >
                                <ShoppingBag className="w-3.5 h-3.5" />
                                <span className="hidden sm:inline text-[11px]">Thêm</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <span className="text-[10px] text-gray-400 mt-1 px-1">
                    {msg.timestamp}
                  </span>
                </div>

                {msg.role === 'user' && (
                  <div className="w-7 h-7 rounded-full bg-gray-200 flex items-center justify-center text-gray-600 shrink-0 mt-0.5">
                    <User className="w-4 h-4" />
                  </div>
                )}
              </div>
            ))}

            {/* Hiệu ứng đang gõ khi chờ phản hồi từ API */}
            {isLoading && (
              <div className="flex gap-2.5 justify-start items-center">
                <div className="w-7 h-7 rounded-full bg-[#fdf2f2] border border-[#fecdd3] flex items-center justify-center text-[#A30029] shrink-0">
                  <Bot className="w-4 h-4" />
                </div>
                <div className="bg-white border border-[#eaeaea] rounded-2xl rounded-tl-xs px-3.5 py-2.5 shadow-xs flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#A30029] animate-bounce" style={{ animationDelay: '0ms' }} />
                  <span className="w-1.5 h-1.5 rounded-full bg-[#A30029] animate-bounce" style={{ animationDelay: '150ms' }} />
                  <span className="w-1.5 h-1.5 rounded-full bg-[#A30029] animate-bounce" style={{ animationDelay: '300ms' }} />
                  <span className="text-xs text-gray-500 ml-1">NooNee đang tìm món ngon...</span>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Thanh gợi ý danh mục nhanh (Không gọi API - chọn ngẫu nhiên trực tiếp từ thực đơn cơ sở) */}
          <div className="px-3 py-2 bg-gray-50/90 border-t border-gray-100 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
            {QUICK_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => handleQuickCategoryClick(cat)}
                disabled={isLoading}
                className="whitespace-nowrap bg-white hover:bg-[#fff1f2] text-gray-700 hover:text-[#A30029] text-[11px] font-medium px-2.5 py-1 rounded-full border border-gray-200 hover:border-[#fecdd3] transition-colors shrink-0 cursor-pointer disabled:opacity-50"
              >
                {cat.label}
              </button>
            ))}
          </div>

          {/* Thanh nhập nội dung trò chuyện và nút gửi tin nhắn */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSendMessage();
            }}
            className="p-2.5 bg-white border-t border-gray-200 flex items-center gap-2 shrink-0"
          >
            <input
              ref={inputRef}
              type="text"
              value={inputMessage}
              onChange={(e) => setInputMessage(e.target.value)}
              placeholder="Nhập món bạn muốn tìm kiếm hoặc hỏi NooNee..."
              disabled={isLoading}
              className="flex-1 bg-gray-100 hover:bg-gray-100/80 focus:bg-white text-sm text-gray-900 rounded-xl px-3.5 py-2.5 outline-hidden focus:ring-2 focus:ring-[#A30029]/30 border border-transparent focus:border-[#A30029] transition-all"
            />
            <button
              type="submit"
              disabled={!inputMessage.trim() || isLoading}
              className="w-10 h-10 rounded-xl bg-[#A30029] hover:bg-[#c9142e] text-white flex items-center justify-center shrink-0 disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-xs cursor-pointer active:scale-95"
              aria-label="Gửi tin nhắn"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}

      {/* Modal chọn topping cho các món gợi ý có tùy chọn đi kèm */}
      {modalProduct && (
        <ProductOptionsModal
          product={modalProduct}
          isOpen={!!modalProduct}
          onClose={() => setModalProduct(null)}
        />
      )}
    </>
  );
}
