'use client';

import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useBranch } from '@/context/BranchContext';
import {
  getLockedThemeFromPath,
  resolveWeatherTheme,
  WeatherSnapshot,
  WeatherThemeId,
} from '@/lib/weatherTheme';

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
  const lockedTheme = useMemo(() => getLockedThemeFromPath(pathname), [pathname]);

  const [weather, setWeather] = useState<WeatherSnapshot | null>(null);
  const [autoTheme, setAutoTheme] = useState<WeatherThemeId>('default');

  const lat = userCoords?.lat ?? currentBranch.lat;
  const lng = userCoords?.lng ?? currentBranch.lng;

  // Fetch live Open-Meteo weather only on non-locked customer pages
  useEffect(() => {
    if (isStandaloneRoute || lockedTheme || !isBranchReady) return;

    // Apply time-based rule immediately (e.g. 20:00–22:30 night window) before/without network
    setAutoTheme((prev) => (weather ? resolveWeatherTheme(weather, new Date()) : resolveWeatherTheme(null, new Date())));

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
    // Re-fetch when coordinates change or user leaves a locked route
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isStandaloneRoute, lockedTheme, isBranchReady, lat, lng]);

  const theme: WeatherThemeId = isStandaloneRoute
    ? 'default'
    : lockedTheme ?? autoTheme;
  const isLocked = lockedTheme !== null;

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
        {theme !== 'default' && (
          <div
            aria-hidden="true"
            className={`weather-ambient weather-ambient--${theme}`}
          />
        )}
        {children}
      </div>
    </WeatherThemeContext.Provider>
  );
}

export function useWeatherTheme() {
  return useContext(WeatherThemeContext);
}
