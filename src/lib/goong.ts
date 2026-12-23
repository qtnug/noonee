/**
 * Dịch vụ bản đồ, gợi ý địa chỉ và tính khoảng cách giao hàng (Goong.io) cho NooNee Food.
 * Cung cấp autocomplete địa chỉ tại Hà Nội, tra cứu tọa độ, tính phí vận chuyển theo km
 * và phát hiện chi nhánh gần khách hàng nhất (có fallback khi thiếu API key hoặc mất mạng).
 */

import { BRANCHES, calculateBranchDistanceKm, getBranchById } from '@/lib/branches';

// Bán kính giao hàng tối đa hỗ trợ (km)
const MAX_DELIVERY_DISTANCE_KM = 15;
const DEFAULT_STORE = BRANCHES[0];

/** Một gợi ý địa điểm trả về từ Goong AutoComplete */
export interface GoongPrediction {
  place_id: string;
  description: string;
  main_text: string;
  secondary_text: string;
}

/** Kết quả tính khoảng cách, thời gian dự kiến và phí giao hàng từ chi nhánh tới khách */
export interface DistanceCalculationResult {
  storeAddress: string;
  customerAddress: string;
  placeId?: string | null;
  distanceKm: number;
  distanceText: string;
  durationMinutes: number;
  durationText: string;
  deliveryEstimateText: string;
  shippingFee: number;
  isSimulated?: boolean;
  isOutOfRange?: boolean;
  branchId?: number;
  branchName?: string;
  nearestBranchId?: number;
  distanceToBranches?: { branchId: number; branchName: string; distanceKm: number }[];
}

// Danh sách địa điểm phổ biến tại Hà Nội dùng làm fallback khi thiếu GOONG_API_KEY hoặc offline
const FALLBACK_HANOI_PLACES: { name: string; address: string; lat: number; lng: number }[] = [
  { name: '120 Phố Yên Lãng', address: '120 Yên Lãng, Thịnh Quang, Đống Đa, Hà Nội', lat: 21.011467, lng: 105.816642 },
  { name: 'Đại học Thủy Lợi', address: '175 Tây Sơn, Trung Liệt, Đống Đa, Hà Nội', lat: 21.0076, lng: 105.8236 },
  { name: 'Đại học Công Đoàn', address: '169 Tây Sơn, Quang Trung, Đống Đa, Hà Nội', lat: 21.0089, lng: 105.8247 },
  { name: 'Vincom Center Phạm Ngọc Thạch', address: '02 Phạm Ngọc Thạch, Kim Liên, Đống Đa, Hà Nội', lat: 21.0072, lng: 105.8327 },
  { name: 'Hồ Hoàng Cầu', address: 'Hoàng Cầu, Ô Chợ Dừa, Đống Đa, Hà Nội', lat: 21.0182, lng: 105.8217 },
  { name: 'Đường Láng Hạ', address: 'Láng Hạ, Đống Đa, Hà Nội', lat: 21.0163, lng: 105.8144 },
  { name: 'Đường Thái Hà', address: 'Thái Hà, Trung Liệt, Đống Đa, Hà Nội', lat: 21.0124, lng: 105.8202 },
  { name: 'Đường Chùa Bộc', address: 'Chùa Bộc, Quang Trung, Đống Đa, Hà Nội', lat: 21.0078, lng: 105.8286 },
  { name: 'Royal City', address: '72A Nguyễn Trãi, Thượng Đình, Thanh Xuân, Hà Nội', lat: 20.9998, lng: 105.8152 },
  { name: 'Keangnam Landmark 72', address: 'Phạm Hùng, Mễ Trì, Nam Từ Liêm, Hà Nội', lat: 21.0173, lng: 105.7838 },
  { name: 'Hồ Hoàn Kiếm (Phố Đi Bộ)', address: 'Hàng Trống, Hoàn Kiếm, Hà Nội', lat: 21.0285, lng: 105.8542 },
  { name: 'Đại học Bách Khoa Hà Nội', address: 'Số 1 Đại Cồ Việt, Bách Khoa, Hai Bà Trưng, Hà Nội', lat: 21.0056, lng: 105.8433 },
  { name: 'Đại học Quốc Gia Hà Nội', address: '144 Xuân Thủy, Dịch Vọng Hậu, Cầu Giấy, Hà Nội', lat: 21.0368, lng: 105.7824 },
  { name: 'Lotte Center Hà Nội', address: '54 Liễu Giai, Cống Vị, Ba Đình, Hà Nội', lat: 21.0319, lng: 105.8126 },
  { name: 'Times City', address: '458 Minh Khai, Vĩnh Tuy, Hai Bà Trưng, Hà Nội', lat: 20.9954, lng: 105.8672 },
];

/**
 * Tính phí giao hàng tiêu chuẩn dựa trên khoảng cách (km), làm tròn đến hàng nghìn:
 * - Dưới hoặc bằng 2 km: 15.000 ₫ (phí cơ bản)
 * - Từ trên 2 km đến 10 km: 15.000 ₫ + 5.000 ₫/km phụ trội
 * - Trên 10 km: 55.000 ₫ (cho 10 km đầu) + 7.000 ₫/km phụ trội
 */
export function calculateShippingFeeByKm(distanceKm: number): number {
  const d = Math.max(0.1, distanceKm);
  if (d <= 2) return 15000;
  const fee = d <= 10 ? 15000 + (d - 2) * 5000 : 55000 + (d - 10) * 7000;
  return Math.round(fee / 1000) * 1000;
}

/**
 * Lấy Goong API Key từ biến môi trường máy chủ.
 */
export function getGoongApiKey(): string {
  return (process.env.GOONG_API_KEY || '').trim();
}

/**
 * Truy vấn Goong Place AutoComplete API để gợi ý địa chỉ giao hàng.
 * Tự động chuyển sang danh sách địa điểm Hà Nội cục bộ nếu không có key hoặc API lỗi.
 */
export async function searchGoongPlaces(input: string): Promise<GoongPrediction[]> {
  const query = (input || '').trim();
  if (!query) return [];

  const apiKey = getGoongApiKey();

  if (apiKey) {
    try {
      // Ưu tiên tìm kiếm quanh trung tâm khu vực quán tại Hà Nội (tọa độ Yên Lãng)
      const url = `https://rsapi.goong.io/Place/AutoComplete?api_key=${apiKey}&input=${encodeURIComponent(
        query
      )}&location=${DEFAULT_STORE.lat},${DEFAULT_STORE.lng}&limit=7`;

      const res = await fetch(url, { next: { revalidate: 60 }, signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const data = await res.json();

        if (data.status === 'OK' && Array.isArray(data.predictions)) {
          return data.predictions.map((p: any) => ({
            place_id: p.place_id,
            description: p.description,
            main_text: p.structured_formatting?.main_text || p.description,
            secondary_text: p.structured_formatting?.secondary_text || '',
          }));
        }
      }
    } catch (err) {
      console.warn('Goong AutoComplete API error, using intelligent fallback:', err);
    }
  }

  // Fallback: khớp từ khóa với từ điển địa điểm Hà Nội cục bộ
  const qLower = query.toLowerCase();
  const matched = FALLBACK_HANOI_PLACES.filter(
    (p) =>
      p.name.toLowerCase().includes(qLower) ||
      p.address.toLowerCase().includes(qLower)
  ).slice(0, 6);

  if (matched.length > 0) {
    return matched.map((p, idx) => ({
      place_id: `fallback_${idx}_${p.lat}_${p.lng}`,
      description: p.address,
      main_text: p.name,
      secondary_text: p.address,
    }));
  }

  // Fallback cuối cùng: trả về gợi ý địa chỉ tự nhập gắn hậu tố Hà Nội
  return [
    {
      place_id: `custom_${Date.now()}`,
      description: `${query}, Hà Nội, Việt Nam`,
      main_text: query,
      secondary_text: 'Hà Nội, Việt Nam',
    },
  ];
}

/**
 * Truy vấn Goong Place Detail API để lấy tọa độ (lat, lng) từ `place_id`.
 */
export async function getGoongPlaceDetail(
  placeId: string
): Promise<{ lat: number; lng: number; formattedAddress: string } | null> {
  if (placeId.startsWith('fallback_')) {
    const parts = placeId.split('_');
    const lat = parseFloat(parts[2]);
    const lng = parseFloat(parts[3]);
    const found = FALLBACK_HANOI_PLACES.find((p) => p.lat === lat && p.lng === lng);
    return {
      lat: lat || DEFAULT_STORE.lat,
      lng: lng || DEFAULT_STORE.lng,
      formattedAddress: found?.address || DEFAULT_STORE.address,
    };
  }

  const apiKey = getGoongApiKey();
  if (apiKey) {
    try {
      const url = `https://rsapi.goong.io/Place/Detail?place_id=${encodeURIComponent(placeId)}&api_key=${apiKey}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const data = await res.json();

        if (data.status === 'OK' && data.result?.geometry?.location) {
          return {
            lat: data.result.geometry.location.lat,
            lng: data.result.geometry.location.lng,
            formattedAddress: data.result.formatted_address || data.result.name,
          };
        }
      }
    } catch (err) {
      console.warn('Goong Place Detail error:', err);
    }
  }

  return null;
}

/**
 * Tính khoảng cách, thời gian giao dự kiến và phí ship từ chi nhánh đang chọn tới điểm nhận hàng.
 * Đồng thời đo khoảng cách tới tất cả chi nhánh để gợi ý chi nhánh gần nhất cho khách.
 */
export async function calculateDistanceFromStore(params: {
  placeId?: string | null;
  address?: string;
  lat?: number;
  lng?: number;
  branchId?: number;
}): Promise<DistanceCalculationResult> {
  const selectedBranch = getBranchById(params.branchId || 1);
  const branchCoords = { lat: selectedBranch.lat, lng: selectedBranch.lng };
  const storeAddress = selectedBranch.address;

  const apiKey = getGoongApiKey();
  let destLat = params.lat;
  let destLng = params.lng;
  let destAddress = params.address || '';

  // 1. Phân giải tọa độ nếu người dùng chọn gợi ý có sẵn placeId
  if (params.placeId && (!destLat || !destLng)) {
    const detail = await getGoongPlaceDetail(params.placeId);
    if (detail) {
      destLat = detail.lat;
      destLng = detail.lng;
      if (!destAddress) destAddress = detail.formattedAddress;
    }
  }

  // 2. Geocode chuỗi địa chỉ sang tọa độ nếu chưa có lat/lng
  if ((!destLat || !destLng) && destAddress && apiKey) {
    try {
      const geoUrl = `https://rsapi.goong.io/Geocode?address=${encodeURIComponent(
        destAddress
      )}&api_key=${apiKey}`;
      const geoRes = await fetch(geoUrl, { signal: AbortSignal.timeout(5000) });
      if (geoRes.ok) {
        const geoData = await geoRes.json();
        if (geoData.status === 'OK' && geoData.results?.[0]?.geometry?.location) {
          destLat = geoData.results[0].geometry.location.lat;
          destLng = geoData.results[0].geometry.location.lng;
        }
      }
    } catch (e) {}
  }

  // Nếu vẫn chưa có tọa độ, đối chiếu địa điểm fallback hoặc ước lượng theo tên quận nội thành Hà Nội
  if (!destLat || !destLng) {
    const addrLower = (destAddress || '').toLowerCase();
    const matched = FALLBACK_HANOI_PLACES.find(
      (p) =>
        addrLower.includes(p.name.toLowerCase()) ||
        addrLower.includes(p.address.toLowerCase())
    );

    if (matched) {
      destLat = matched.lat;
      destLng = matched.lng;
    } else if (addrLower.includes('đống đa')) {
      destLat = 21.015;
      destLng = 105.825;
    } else if (addrLower.includes('thanh xuân')) {
      destLat = 20.995;
      destLng = 105.812;
    } else if (addrLower.includes('cầu giấy')) {
      destLat = 21.031;
      destLng = 105.795;
    } else if (addrLower.includes('ba đình')) {
      destLat = 21.035;
      destLng = 105.825;
    } else if (addrLower.includes('hoàn kiếm')) {
      destLat = 21.028;
      destLng = 105.854;
    } else if (addrLower.includes('hai bà trưng')) {
      destLat = 21.006;
      destLng = 105.855;
    } else {
      // Mặc định quãng đường trung bình nội thành Hà Nội (~3.5 km)
      destLat = 21.025;
      destLng = 105.835;
    }
  }

  // Tính khoảng cách đường chim bay tới tất cả chi nhánh để xác định chi nhánh gần nhất
  const distanceToBranches = BRANCHES.map((b) => ({
    branchId: b.id,
    branchName: b.name,
    distanceKm: calculateBranchDistanceKm(b.lat, b.lng, destLat!, destLng!),
  })).sort((a, b) => a.distanceKm - b.distanceKm);

  const nearestBranchId = distanceToBranches[0].branchId;

  const buildResult = (distanceKm: number, durationMinutes: number, isSimulated: boolean): DistanceCalculationResult => {
    const totalMin = durationMinutes + 12; // Tổng thời gian gồm chuẩn bị món (12 phút) + di chuyển
    return {
      storeAddress,
      customerAddress: destAddress || `${distanceKm} km từ ${selectedBranch.shortName}`,
      placeId: params.placeId ?? null,
      distanceKm,
      distanceText: `${distanceKm} km`,
      durationMinutes,
      durationText: `${durationMinutes} phút`,
      deliveryEstimateText: `${totalMin - 5} - ${totalMin + 5} phút`,
      shippingFee: calculateShippingFeeByKm(distanceKm),
      isSimulated,
      isOutOfRange: distanceKm > MAX_DELIVERY_DISTANCE_KM,
      branchId: selectedBranch.id,
      branchName: selectedBranch.name,
      nearestBranchId,
      distanceToBranches,
    };
  };

  // 3. Gọi Goong Distance Matrix API để lấy quãng đường di chuyển thực tế bằng xe máy
  if (apiKey && destLat && destLng) {
    try {
      const dmUrl = `https://rsapi.goong.io/DistanceMatrix?origins=${branchCoords.lat},${branchCoords.lng}&destinations=${destLat},${destLng}&vehicle=bike&api_key=${apiKey}`;
      const res = await fetch(dmUrl, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const data = await res.json();

        if (data.rows?.[0]?.elements?.[0]?.status === 'OK') {
          const elem = data.rows[0].elements[0];
          const distanceKm = Math.round(((elem.distance?.value || 3000) / 1000) * 10) / 10;
          const durationMinutes = Math.max(5, Math.round((elem.duration?.value || 720) / 60));
          return buildResult(distanceKm, durationMinutes, false);
        }
      }
    } catch (err) {
      console.warn('Goong Distance Matrix API error, calculating via coordinates:', err);
    }
  }

  // 4. Fallback ước lượng theo tọa độ (tốc độ xe máy nội thành ~20 km/h => ~3 phút/km)
  const distanceKm = calculateBranchDistanceKm(branchCoords.lat, branchCoords.lng, destLat, destLng);
  return buildResult(distanceKm, Math.max(5, Math.round(distanceKm * 3)), true);
}
