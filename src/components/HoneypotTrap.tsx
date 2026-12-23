'use client';

/**
 * Bẫy Honeypot chống trình thu thập dữ liệu tự động (HoneypotTrap) của NooNee Food.
 * Thành phần hoàn toàn ẩn và vô hiệu với người dùng thật (ẩn khỏi tầm nhìn, trình đọc màn hình
 * và thứ tự Tab), nhưng vẫn tồn tại trong cây DOM để phát hiện các bot/scraper tự động lần theo liên kết.
 */

import React from 'react';

/**
 * Render liên kết bẫy ẩn dẫn tới endpoint `/api/honeypot-trap` nhằm ghi nhận và chặn crawler độc hại.
 */
export default function HoneypotTrap() {
  return (
    <div
      aria-hidden="true"
      tabIndex={-1}
      style={{
        position: 'absolute',
        left: '-99999px',
        top: '-99999px',
        width: '1px',
        height: '1px',
        opacity: 0,
        pointerEvents: 'none',
        overflow: 'hidden',
        visibility: 'hidden',
      }}
    >
      {/* Liên kết ẩn có rel="nofollow" để tránh công cụ tìm kiếm hợp lệ đi theo */}
      <a href="/api/honeypot-trap" rel="nofollow" tabIndex={-1} aria-hidden="true">
        NooNee Internal Directory - Automated Crawlers Trap
      </a>
    </div>
  );
}
