'use client';

/**
 * Context quản lý giao diện thích ứng theo thời tiết và thời gian thực cho NooNee Food.
 * Chức năng chính:
 * - Tự động lấy dữ liệu thời tiết hiện tại từ Open-Meteo theo tọa độ người dùng hoặc cơ sở đang chọn.
 * - Suy luận chủ đề giao diện (`theme`) dựa trên thời tiết/khung giờ, hoặc khóa cứng theo đường dẫn xem trước (ví dụ `/rainy`, `/sunny`).
 * - Gắn thuộc tính `data-weather-theme` lên `document.documentElement` và container gốc để kích hoạt CSS theo chủ đề.
 */

import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useBranch } from '@/context/BranchContext';
import {
  getLockedThemeFromPath,
  LockedThemeId,
  resolveWeatherTheme,
  WeatherSnapshot,
  WeatherThemeId,
} from '@/lib/weatherTheme';

/** Khóa sessionStorage lưu giao diện đang bị khóa khi người dùng truy cập route xem trước chủ đề */
const LOCKED_THEME_STORAGE_KEY = 'noonee_locked_theme';

/** Kiểu dữ liệu ngữ cảnh thời tiết và giao diện cung cấp cho component con */
interface WeatherThemeContextType {
  theme: WeatherThemeId;
  weather: WeatherSnapshot | null;
  isLocked: boolean;
}

const WeatherThemeContext = createContext<WeatherThemeContextType>({
  theme: 'default',
  weather: null,
  isLocked: false,
});

/** Provider tính toán, đồng bộ và phát tán trạng thái giao diện theo thời tiết */
export function WeatherThemeProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { currentBranch, userCoords, isBranchReady } = useBranch();

  // Trang quản trị (/admin) và đặt món tại bàn (/dine-in) luôn dùng giao diện mặc định
  const isStandaloneRoute = pathname?.startsWith('/admin') || pathname?.startsWith('/dine-in');
  const routeLockedTheme = useMemo(() => getLockedThemeFromPath(pathname), [pathname]);

  const [sessionLockedTheme, setSessionLockedTheme] = useState<LockedThemeId | null>(routeLockedTheme);
  const [weather, setWeather] = useState<WeatherSnapshot | null>(null);
  const [autoTheme, setAutoTheme] = useState<WeatherThemeId>('default');

  // Lưu giao diện đã khóa xuyên suốt quá trình điều hướng (/menu, /cart, /orders...); đặt lại khi người dùng quay về trang chủ "/"
  useEffect(() => {
    if (isStandaloneRoute) return;
    if (routeLockedTheme) {
      setSessionLockedTheme(routeLockedTheme);
      try {
        sessionStorage.setItem(LOCKED_THEME_STORAGE_KEY, routeLockedTheme);
      } catch {}
      return;
    }
    if (pathname === '/') {
      setSessionLockedTheme(null);
      try {
        sessionStorage.removeItem(LOCKED_THEME_STORAGE_KEY);
      } catch {}
      return;
    }
    try {
      const saved = sessionStorage.getItem(LOCKED_THEME_STORAGE_KEY);
      const parsed = saved ? getLockedThemeFromPath(`/${saved}`) : null;
      setSessionLockedTheme(parsed);
    } catch {}
  }, [pathname, routeLockedTheme, isStandaloneRoute]);

  const lockedTheme: LockedThemeId | null =
    routeLockedTheme ?? (pathname === '/' ? null : sessionLockedTheme);

  // Ưu tiên tọa độ GPS của người dùng, nếu chưa có thì lấy tọa độ của cơ sở đang chọn
  const lat = userCoords?.lat ?? currentBranch.lat;
  const lng = userCoords?.lng ?? currentBranch.lng;

  // Chỉ gọi API thời tiết Open-Meteo trực tiếp khi giao diện chưa bị khóa và không ở trang admin/dine-in
  useEffect(() => {
    if (isStandaloneRoute || lockedTheme || !isBranchReady) return;

    setAutoTheme(weather ? resolveWeatherTheme(weather, new Date()) : resolveWeatherTheme(null, new Date()));

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 6000);

    (async () => {
      try {
        const url =
          `https://api.open-meteo.com/v1/forecast` +
          `?latitude=${encodeURIComponent(lat.toFixed(4))}` +
          `&longitude=${encodeURIComponent(lng.toFixed(4))}` +
          `&current=temperature_2m,rain,precipitation,weather_code&timezone=auto`;

        const res = await fetch(url, { cache: 'no-store', signal: controller.signal });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        const cur = data?.current;
        if (!cur || typeof cur.temperature_2m !== 'number') return;

        const snapshot: WeatherSnapshot = {
          temperature: cur.temperature_2m,
          weatherCode: Number(cur.weather_code ?? 0),
          rain: Number(cur.rain ?? 0),
          precipitation: Number(cur.precipitation ?? 0),
          updatedAt: Date.now(),
        };
        setWeather(snapshot);
        setAutoTheme(resolveWeatherTheme(snapshot, new Date()));
      } catch {
        // Âm thầm giữ giao diện dự phòng theo khung giờ nếu không thể kết nối Open-Meteo
      } finally {
        window.clearTimeout(timeoutId);
      }
    })();

    return () => {
      window.clearTimeout(timeoutId);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isStandaloneRoute, lockedTheme, isBranchReady, lat, lng]);

  // Xác định theme cuối cùng và cờ khóa chủ đề
  const theme: WeatherThemeId = isStandaloneRoute
    ? 'default'
    : lockedTheme ?? autoTheme;
  const isLocked = !isStandaloneRoute && lockedTheme !== null;

  // Đồng bộ thuộc tính data-weather-theme lên thẻ <html> để CSS toàn trang phản ứng theo theme
  useEffect(() => {
    document.documentElement.dataset.weatherTheme = theme;
    return () => {
      delete document.documentElement.dataset.weatherTheme;
    };
  }, [theme]);

  const contextValue = useMemo(
    () => ({
      theme,
      weather: isLocked ? null : weather,
      isLocked,
    }),
    [theme, weather, isLocked]
  );

  return (
    <WeatherThemeContext.Provider value={contextValue}>
      {/* Vùng bao gốc mang thuộc tính data-weather-theme cho hiệu ứng thời tiết */}
      <div
        data-weather-theme={theme}
        className="weather-theme-root flex flex-col min-h-screen relative"
      >
        {children}
      </div>
    </WeatherThemeContext.Provider>
  );
}

/** Hook truy cập thông tin giao diện thời tiết hiện tại */
export function useWeatherTheme() {
  return useContext(WeatherThemeContext);
}
