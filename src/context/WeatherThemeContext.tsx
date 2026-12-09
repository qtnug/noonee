'use client';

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

const LOCKED_THEME_STORAGE_KEY = 'noonee_locked_theme';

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

export function WeatherThemeProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { currentBranch, userCoords, isBranchReady } = useBranch();

  const isStandaloneRoute = pathname?.startsWith('/admin') || pathname?.startsWith('/dine-in');
  const routeLockedTheme = useMemo(() => getLockedThemeFromPath(pathname), [pathname]);

  const [sessionLockedTheme, setSessionLockedTheme] = useState<LockedThemeId | null>(routeLockedTheme);
  const [weather, setWeather] = useState<WeatherSnapshot | null>(null);
  const [autoTheme, setAutoTheme] = useState<WeatherThemeId>('default');

  // Persist locked theme across site navigation (/menu, /cart, /orders, etc.); reset when user returns to "/"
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

  const lat = userCoords?.lat ?? currentBranch.lat;
  const lng = userCoords?.lng ?? currentBranch.lng;

  // Fetch live Open-Meteo weather only when not locked and not on admin/dine-in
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
        // Keep time-based fallback silently if Open-Meteo is unreachable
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

  const theme: WeatherThemeId = isStandaloneRoute
    ? 'default'
    : lockedTheme ?? autoTheme;
  const isLocked = !isStandaloneRoute && lockedTheme !== null;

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
      <div
        data-weather-theme={theme}
        className="weather-theme-root flex flex-col min-h-screen relative"
      >
        {children}
      </div>
    </WeatherThemeContext.Provider>
  );
}

export function useWeatherTheme() {
  return useContext(WeatherThemeContext);
}
