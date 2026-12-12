import type { Product } from '../types/index.ts';
import { isProductAvailableAtBranch } from './cartUtils.ts';
import { normalizeVietnameseText } from './aiMenuUtils.ts';

export type WeatherThemeId = 'default' | 'rain' | 'hot' | 'night' | 'cold';
export type LockedThemeId = Exclude<WeatherThemeId, 'default'>;

export interface WeatherSnapshot {
  temperature: number;
  weatherCode: number;
  rain: number;
  precipitation: number;
  updatedAt: number;
}

export const HOT_TEMP_THRESHOLD_C = 35;
export const COLD_TEMP_THRESHOLD_C = 18;
export const HEAVY_RAIN_THRESHOLD_MM = 7.5;
export const NIGHT_START_MINUTES = 20 * 60; // 20:00
export const NIGHT_END_MINUTES = 7 * 60; // 07:00

const LOCKED_THEME_ROUTES: Record<string, LockedThemeId> = {
  '/cold': 'cold',
  '/hot': 'hot',
  '/night': 'night',
  '/rain': 'rain',
};

// Open-Meteo WMO codes for heavy rain, violent showers, and thunderstorm
const RAIN_WMO_CODES = new Set([65, 67, 82, 95, 96, 99]);

export interface ThemeMeta {
  id: WeatherThemeId;
  icon: string;
  label: string;
  heroBadge: string;
  heroSubtitle: string;
  sectionTitle: string;
  sectionSubtitle: string;
  cardBadge: string;
}

export const THEME_META: Record<WeatherThemeId, ThemeMeta> = {
  default: {
    id: 'default',
    icon: '',
    label: 'Mặc định',
    heroBadge: '',
    heroSubtitle: 'Bún phở, cơm tấm và đồ uống thanh mát chế biến trong ngày.',
    sectionTitle: 'Món ăn nổi bật',
    sectionSubtitle: 'Các món ăn có lượt đặt mua thực tế cao nhất tại',
    cardBadge: 'Nổi bật',
  },
  rain: {
    id: 'rain',
    icon: '🌧️',
    label: 'Trời mưa',
    heroBadge: 'Trời mưa rào, nhớ mang áo mưa nha!',
    heroSubtitle: 'Mưa rơi ngoài hiên — ở nhà gọi ngay tô phở, bún cay hay đồ nướng nóng hổi giao tận cửa.',
    sectionTitle: 'Gợi ý món ngon ngày mưa',
    sectionSubtitle: 'Tuyển chọn món nước nóng hổi, cay ấm và đồ chiên nướng cực hợp trời mưa tại',
    cardBadge: '🌧️ Hợp trời mưa',
  },
  hot: {
    id: 'hot',
    icon: '☀️',
    label: 'Trưa nắng nóng',
    heroBadge: 'Trời nắng gắt quá, có NooNee lo!',
    heroSubtitle: 'Nắng gắt ngoài trời — nạp ngay trà trái cây, nước ép tươi, chè mát và món nhẹ dễ ăn.',
    sectionTitle: 'Gợi ý giải nhiệt trưa nắng nóng',
    sectionSubtitle: 'Đồ uống mát lạnh, chè thanh ngọt và món nhẹ giải nhiệt cực đã tại',
    cardBadge: '☀️ Giải nhiệt',
  },
  night: {
    id: 'night',
    icon: '🌙',
    label: 'Buổi tối',
    heroBadge: 'Tối muộn rồi, đói bụng có NooNee lo nha!',
    heroSubtitle: 'Bụng đói buổi tối — đồ ăn vặt lai rai và món nóng nhanh gọn giao tận nơi vẫn còn nóng.',
    sectionTitle: 'Gợi ý món ngon buổi đêm',
    sectionSubtitle: 'Đồ ăn vặt đậm vị và món nóng nhanh gọn cho khung giờ tối muộn tại',
    cardBadge: '🌙 Hợp buổi đêm',
  },
  cold: {
    id: 'cold',
    icon: '❄️',
    label: 'Trời lạnh',
    heroBadge: 'Trời trở lạnh rồi, nhớ mặc ấm nha!',
    heroSubtitle: 'Se lạnh rồi — làm ấm bụng ngay với phở bò, bún bò Huế, cà ri nóng và đồ nướng thơm lừng.',
    sectionTitle: 'Gợi ý món ấm bụng trời lạnh',
    sectionSubtitle: 'Món nước đậm đà, cay ấm và cơm nóng giúp giữ ấm trọn vẹn tại',
    cardBadge: '❄️ Ấm bụng',
  },
};

export function getThemeHeroTagline(
  theme: WeatherThemeId,
  temperature?: number | null
): string {
  const hasTemp = typeof temperature === 'number' && Number.isFinite(temperature);
  const t = hasTemp ? Math.round(temperature!) : null;

  if (theme === 'hot') {
    return t !== null ? `Nóng tận ${t} độ, có NooNee lo!` : THEME_META.hot.heroBadge;
  }
  if (theme === 'cold') {
    return t !== null ? `Trời lạnh ${t} độ rồi, nhớ mặc ấm nha!` : THEME_META.cold.heroBadge;
  }
  return THEME_META[theme].heroBadge;
}

export function getLockedThemeFromPath(pathname?: string | null): LockedThemeId | null {
  if (!pathname) return null;
  const normalized = pathname.trim().toLowerCase().replace(/\/+$/, '');
  return LOCKED_THEME_ROUTES[normalized] ?? null;
}

export function isRainWeatherCode(code: number): boolean {
  return Number.isFinite(code) && RAIN_WMO_CODES.has(code);
}

export function isNightWindow(now: Date): boolean {
  const minutes = now.getHours() * 60 + now.getMinutes();
  return minutes >= NIGHT_START_MINUTES || minutes < NIGHT_END_MINUTES;
}

export function resolveWeatherTheme(
  weather: Partial<WeatherSnapshot> | null | undefined,
  now: Date = new Date()
): WeatherThemeId {
  // Night (20:00–07:00) always takes top priority
  if (isNightWindow(now)) {
    return 'night';
  }

  if (weather) {
    if (typeof weather.temperature === 'number' && weather.temperature > HOT_TEMP_THRESHOLD_C) {
      return 'hot';
    }
    if (typeof weather.temperature === 'number' && weather.temperature < COLD_TEMP_THRESHOLD_C) {
      return 'cold';
    }
    const code = typeof weather.weatherCode === 'number' ? weather.weatherCode : -1;
    const rain = typeof weather.rain === 'number' ? weather.rain : 0;
    const precipitation = typeof weather.precipitation === 'number' ? weather.precipitation : 0;
    if (isRainWeatherCode(code) && Math.max(rain, precipitation) >= HEAVY_RAIN_THRESHOLD_MM) {
      return 'rain';
    }
  }

  return 'default';
}

function scoreProductForTheme(product: Product, theme: LockedThemeId): number {
  const text = normalizeVietnameseText(
    `${product.name || ''} ${product.description || ''} ${product.categoryName || ''}`
  );
  const catId = Number(product.categoryId);
  let score = 0;

  const hasAny = (keywords: string[]) => keywords.some((kw) => text.includes(kw));

  if (theme === 'rain') {
    if (catId === 5) score += 20; // Phở
    if (catId === 4) score += 16; // Bún & Mì
    if (hasAny(['pho', 'bun bo', 'bun ca', 'bun rieu', 'bun moc', 'banh canh', 'mi van than', 'ca ri'])) {
      score += 14;
    }
    if (hasAny(['nuong', 'chien', 'cay', 'nong', 'xao me', 'lap xuong', 'doi sun', 'nem chua', 'pho mai que'])) {
      score += 10;
    }
    if (catId === 1) score += 8; // Cơm nóng
    if (hasAny(['bun dau'])) score -= 6;
    if (catId === 3 && hasAny(['da bao', 'tra chanh', 'nuoc ep', 'nuoc mia', 'che '])) score -= 12;
  } else if (theme === 'hot') {
    if (catId === 3) score += 24; // Đồ uống & Tráng miệng
    if (hasAny(['tra dao', 'tra chanh', 'nuoc ep', 'sinh to', 'che ', 'sua chua', 'tra thai', 'tra sua', 'milo', 'nuoc mia', 'mat lanh', 'giai khat', 'giai nhiet'])) {
      score += 15;
    }
    if (hasAny(['bun dau', 'banh trang tron', 'chan ga', 'salad', 'thanh mat'])) {
      score += 10;
    }
    if (catId === 5 || hasAny(['ca ri', 'bun bo hue', 'bun ca cay', 'nong hoi'])) {
      score -= 10;
    }
  } else if (theme === 'night') {
    if (catId === 2) score += 22; // Đồ ăn vặt lai rai buổi tối
    if (hasAny(['chan ga', 'banh trang', 'nem chua', 'pho mai que', 'ga popcorn', 'lap xuong', 'doi sun', 'cut lon', 'khoai tay', 'xuc xich'])) {
      score += 12;
    }
    if (hasAny(['mi xao', 'pho', 'bun bo', 'com rang'])) {
      score += 10;
    }
    if (hasAny(['ca phe', 'americano', 'espresso', 'bac xiu'])) {
      score -= 18;
    }
  } else if (theme === 'cold') {
    if (catId === 5) score += 24; // Phở
    if (hasAny(['pho', 'bun bo hue', 'bun ca cay', 'bun hai san', 'bun rieu', 'bun moc', 'banh canh', 'mi van than'])) {
      score += 16;
    }
    if (hasAny(['ca ri', 'sot tieu', 'cay nong', 'nong hoi', 'nuong', 'xao me', 'lap xuong', 'doi sun'])) {
      score += 12;
    }
    if (catId === 1) score += 10;
    if (hasAny(['cacao', 'ca phe'])) score += 6;
    if (catId === 3 && hasAny(['che ', 'nuoc ep', 'da bao', 'sua chua', 'tra chanh', 'nuoc mia'])) {
      score -= 14;
    }
  }

  // Gentle popularity tie-breaker without overriding weather relevance
  if (product.isFeatured) score += 2;
  score += Math.min(3, (product.soldCount || 0) / 20);
  return score;
}

export function pickWeatherRecommendedProducts(
  products: Product[],
  theme: WeatherThemeId,
  branchId: number,
  limit = 8
): Product[] {
  const availableAtBranch = (products || []).filter(
    (p) => p.isAvailable !== false && isProductAvailableAtBranch(p, branchId)
  );

  if (theme === 'default') {
    return availableAtBranch
      .filter((p) => (p.soldCount || 0) > 0)
      .sort((a, b) => (b.soldCount || 0) - (a.soldCount || 0))
      .slice(0, limit)
      .map((p) => ({ ...p, isFeatured: true }));
  }

  return availableAtBranch
    .map((product) => ({ product, score: scoreProductForTheme(product, theme) }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (b.product.soldCount || 0) - (a.product.soldCount || 0);
    })
    .slice(0, limit)
    .map(({ product }) => ({ ...product, isFeatured: true }));
}
