'use client';

/**
 * Component hiệu ứng xuất hiện khi cuộn trang (Scroll Reveal) dùng chung cho NooNee Food.
 * Sử dụng IntersectionObserver để kích hoạt hiệu ứng trượt/mờ dần một lần hoặc lặp lại,
 * đồng thời tôn trọng tùy chọn giảm chuyển động (prefers-reduced-motion) của trình duyệt.
 */

import React, { useEffect, useRef, useState } from 'react';

/** Các kiểu hiệu ứng xuất hiện được hỗ trợ. */
export type RevealAnimation =
  | 'fade-up'
  | 'fade-down'
  | 'fade-left'
  | 'fade-right'
  | 'fade-in'
  | 'zoom-in';

/** Props cấu hình hiệu ứng xuất hiện cho ScrollReveal. */
export interface ScrollRevealProps {
  children: React.ReactNode;
  animation?: RevealAnimation;
  delay?: number; // Độ trễ trước khi chạy hiệu ứng (tính bằng mili-giây)
  duration?: number; // Thời lượng hiệu ứng (tính bằng mili-giây)
  threshold?: number; // Ngưỡng hiển thị trong viewport của IntersectionObserver (0 đến 1)
  className?: string;
  style?: React.CSSProperties;
  once?: boolean;
  as?: React.ElementType;
}

/**
 * Bọc nội dung con và kích hoạt hiệu ứng chuyển động mượt khi phần tử đi vào vùng nhìn thấy.
 */
export default function ScrollReveal({
  children,
  animation = 'fade-up',
  delay = 0,
  duration = 650,
  threshold = 0.08,
  className = '',
  style: customStyle = {},
  once = true,
  as: Component = 'div',
}: ScrollRevealProps) {
  const [isRevealed, setIsRevealed] = useState(false);
  const elementRef = useRef<HTMLDivElement>(null);

  // Theo dõi phần tử trong viewport bằng IntersectionObserver để kích hoạt hiển thị
  useEffect(() => {
    // Tôn trọng tùy chọn giảm chuyển động (Reduced Motion) của hệ điều hành/trình duyệt
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setIsRevealed(true);
      return;
    }

    const node = elementRef.current;
    if (!node) return;

    // Fallback: hiển thị ngay nếu trình duyệt không hỗ trợ IntersectionObserver
    if (!('IntersectionObserver' in window)) {
      setIsRevealed(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setIsRevealed(true);
            // Ngừng theo dõi nếu chỉ chạy hiệu ứng một lần
            if (once) {
              observer.unobserve(entry.target);
            }
          } else if (!once) {
            setIsRevealed(false);
          }
        });
      },
      {
        threshold,
        rootMargin: '0px 0px -25px 0px',
      }
    );

    observer.observe(node);

    return () => {
      observer.disconnect();
    };
  }, [threshold, once]);

  // Tính giá trị CSS transform ban đầu trước khi phần tử xuất hiện theo từng loại animation
  const getInitialTransform = (): string => {
    switch (animation) {
      case 'fade-up':
        return 'translate3d(0, 28px, 0)';
      case 'fade-down':
        return 'translate3d(0, -28px, 0)';
      case 'fade-left':
        return 'translate3d(-28px, 0, 0)';
      case 'fade-right':
        return 'translate3d(28px, 0, 0)';
      case 'zoom-in':
        return 'scale3d(0.94, 0.94, 1)';
      case 'fade-in':
      default:
        return 'none';
    }
  };

  // Gộp style động cho độ mờ, biến đổi vị trí và đường cong chuyển động cubic-bezier
  const dynamicStyle: React.CSSProperties = {
    opacity: isRevealed ? 1 : 0,
    transform: isRevealed ? 'none' : getInitialTransform(),
    transition: `opacity ${duration}ms cubic-bezier(0.16, 1, 0.3, 1) ${delay}ms, transform ${duration}ms cubic-bezier(0.16, 1, 0.3, 1) ${delay}ms`,
    willChange: 'opacity, transform',
    ...customStyle,
  };

  const Tag = Component as any;

  return (
    <Tag ref={elementRef} style={dynamicStyle} className={className}>
      {children}
    </Tag>
  );
}
