'use client';

/**
 * Component hiệu ứng chờ tải trang dạng đường cong Hypotrochoid (Spirograph) của NooNee Food.
 * Sử dụng SVG kết hợp `requestAnimationFrame` để vẽ quỹ đạo toán học biến thiên nhịp nhàng
 * cùng dải hạt chuyển động mượt mà ở chế độ thường hoặc phủ toàn màn hình (`fullScreen`).
 */

import React, { useEffect, useRef } from 'react';

/**
 * Thuộc tính cấu hình cho component HypotrochoidLoader.
 */
interface HypotrochoidLoaderProps {
  /** Kích thước khung SVG tính theo pixel (mặc định 120). */
  size?: number;
  /** Màu nhấn chính cho nét vẽ quỹ đạo và các hạt chuyển động. */
  color?: string;
  /** Nhãn chữ tùy chọn hiển thị phía dưới hoạt ảnh tải. */
  label?: string;
  /** Lớp CSS tùy chỉnh cho khung bao ngoài. */
  className?: string;
  /** Bật chế độ lớp phủ toàn màn hình khi tải trang. */
  fullScreen?: boolean;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

// Cấu hình tham số hình học và nhịp thời gian cho đường cong Hypotrochoid
const config = {
  particleCount: 82,
  trailSpan: 0.46,
  durationMs: 2400,
  rotationDurationMs: 42000,
  pulseDurationMs: 6200,
  strokeWidth: 4.6,
  spiroR: 8.2,
  spiror: 2.7,
  spirorBoost: 0.45,
  spirod: 4.8,
  spirodBoost: 1.2,
  spiroScale: 3.05,
};

/**
 * Tính toán tọa độ (x, y) trên đường cong Hypotrochoid tại tiến độ góc `progress` [0..1].
 * @param progress Tiến độ vòng lặp chuẩn hóa trong khoảng [0, 1].
 * @param detailScale Hệ số co giãn biên độ theo nhịp thở (pulse).
 */
function point(
  progress: number,
  detailScale: number,
): { x: number; y: number } {
  const t = progress * Math.PI * 2;
  const r = config.spiror + detailScale * config.spirorBoost;
  const d = config.spirod + detailScale * config.spirodBoost;
  const x =
    (config.spiroR - r) * Math.cos(t) +
    d * Math.cos(((config.spiroR - r) / r) * t);
  const y =
    (config.spiroR - r) * Math.sin(t) -
    d * Math.sin(((config.spiroR - r) / r) * t);
  // Dịch tâm về giữa viewBox 100x100 (tọa độ 50, 50)
  return {
    x: 50 + x * config.spiroScale,
    y: 50 + y * config.spiroScale,
  };
}

/**
 * Tạo chuỗi thuộc tính `d` cho phần tử SVG `<path>` bằng cách lấy mẫu `steps` điểm dọc theo quỹ đạo.
 */
function buildPath(detailScale: number, steps = 480): string {
  return Array.from({ length: steps + 1 }, (_, index) => {
    const p = point(index / steps, detailScale);
    return `${index === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
  }).join(' ');
}

/**
 * Chuẩn hóa giá trị tiến độ về đoạn [0, 1) kể cả khi đầu vào âm (dùng cho vệt đuôi hạt).
 */
function normalizeProgress(progress: number): number {
  return ((progress % 1) + 1) % 1;
}

/**
 * Tính hệ số dao động nhịp thở của đường cong theo thời gian thực để hình khối co giãn nhẹ.
 */
function getDetailScale(time: number): number {
  const pulseProgress = (time % config.pulseDurationMs) / config.pulseDurationMs;
  const pulseAngle = pulseProgress * Math.PI * 2;
  return 0.52 + ((Math.sin(pulseAngle + 0.55) + 1) / 2) * 0.48;
}

/**
 * Component hiển thị vòng lặp hoạt ảnh Hypotrochoid bằng SVG và thao tác DOM trực tiếp để đạt 60fps.
 */
export default function HypotrochoidLoader({
  size = 120,
  color = '#A30029',
  label,
  className = '',
  fullScreen = false,
}: HypotrochoidLoaderProps) {
  const groupRef = useRef<SVGGElement>(null);
  const pathRef = useRef<SVGPathElement>(null);
  const particlesRef = useRef<SVGCircleElement[]>([]);
  const rafRef = useRef<number>(0);

  // Khởi tạo các phần tử hạt SVG một lần và cập nhật khung hình liên tục qua requestAnimationFrame
  useEffect(() => {
    const group = groupRef.current;
    const pathEl = pathRef.current;
    if (!group || !pathEl) return;

    // Tạo danh sách các hạt `<circle>` một lần duy nhất để tái sử dụng trong vòng lặp animation
    const circles: SVGCircleElement[] = [];
    for (let i = 0; i < config.particleCount; i++) {
      const circle = document.createElementNS(SVG_NS, 'circle');
      circle.setAttribute('fill', color);
      group.appendChild(circle);
      circles.push(circle);
    }
    particlesRef.current = circles;

    const startedAt = performance.now();

    function render(now: number) {
      const time = now - startedAt;
      const progress = (time % config.durationMs) / config.durationMs;
      const detailScale = getDetailScale(time);

      // Cập nhật đường dẫn quỹ đạo nền theo nhịp co giãn hiện tại
      pathEl!.setAttribute('d', buildPath(detailScale));

      // Cập nhật vị trí, bán kính và độ mờ giảm dần cho từng hạt tạo hiệu ứng vệt sao chổi
      circles.forEach((node, index) => {
        const tailOffset = index / (config.particleCount - 1);
        const p = point(
          normalizeProgress(progress - tailOffset * config.trailSpan),
          detailScale,
        );
        const fade = Math.pow(1 - tailOffset, 0.56);
        node.setAttribute('cx', p.x.toFixed(2));
        node.setAttribute('cy', p.y.toFixed(2));
        node.setAttribute('r', (0.9 + fade * 2.7).toFixed(2));
        node.setAttribute('opacity', (0.04 + fade * 0.96).toFixed(3));
      });

      rafRef.current = requestAnimationFrame(render);
    }

    rafRef.current = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafRef.current);
      // Gỡ bỏ toàn bộ các hạt SVG được tạo động khi component unmount hoặc đổi màu
      circles.forEach((c) => c.parentNode?.removeChild(c));
    };
  }, [color]);

  // Khối giao diện lõi gồm SVG animation và nhãn chú thích bên dưới
  const loader = (
    <div
      className={`flex flex-col items-center justify-center gap-3 ${className}`}
    >
      <svg
        viewBox="0 0 100 100"
        fill="none"
        aria-hidden="true"
        style={{ width: size, height: size, overflow: 'visible' }}
      >
        <g ref={groupRef}>
          <path
            ref={pathRef}
            stroke={color}
            strokeWidth={config.strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={0.12}
          />
        </g>
      </svg>
      {label && (
        <span
          className="text-[13px] font-medium"
          style={{ color: 'rgba(65,69,77,0.85)' }}
        >
          {label}
        </span>
      )}
    </div>
  );

  // Nếu bật fullScreen thì bọc trong lớp phủ cố định che toàn bộ màn hình
  if (fullScreen) {
    return (
      <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-[#FFFAF0]">
        {loader}
      </div>
    );
  }

  return loader;
}
