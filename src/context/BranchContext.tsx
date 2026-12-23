'use client';

/**
 * Context quản lý chi nhánh (cơ sở) mà khách hàng đang chọn đặt món tại NooNee Food.
 * Hỗ trợ chọn cơ sở thủ công, lưu lựa chọn vào localStorage và tự động định vị GPS
 * để gợi ý cơ sở gần vị trí thực khách nhất.
 */

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { Branch } from '@/types';
import { BRANCHES, getBranchById, findNearestBranch } from '@/lib/branches';

/** Kiểu dữ liệu và hàm thao tác chi nhánh được cung cấp bởi BranchContext. */
interface BranchContextType {
  currentBranch: Branch;
  allBranches: Branch[];
  userCoords: { lat: number; lng: number } | null;
  isAutoDetected: boolean;
  isLocating: boolean;
  isBranchReady: boolean;
  selectBranch: (branchId: number | string) => void;
  detectAndSelectNearest: () => Promise<Branch>;
}

const BranchContext = createContext<BranchContextType | undefined>(undefined);

/**
 * Provider quản lý chi nhánh hiện tại của khách hàng, tích hợp định vị địa lý (Geolocation)
 * và đồng bộ lựa chọn với localStorage.
 */
export function BranchProvider({ children }: { children: React.ReactNode }) {
  const [currentBranch, setCurrentBranch] = useState<Branch>(BRANCHES[0]);
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [isAutoDetected, setIsAutoDetected] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [isBranchReady, setIsBranchReady] = useState(false);

  // Chọn chi nhánh thủ công và đánh dấu ưu tiên lựa chọn tay so với tự động định vị
  const selectBranch = useCallback((branchId: number | string) => {
    const branch = getBranchById(branchId);
    setCurrentBranch(branch);
    setIsAutoDetected(false);
    try {
      localStorage.setItem('noonee_selected_branch_id', String(branch.id));
      localStorage.setItem('noonee_branch_manual_choice', 'true');
    } catch (e) {}
  }, []);

  // Định vị tọa độ GPS hiện tại và tự động chọn cơ sở gần nhất
  const detectAndSelectNearest = useCallback(async (): Promise<Branch> => {
    setIsLocating(true);
    return new Promise<Branch>((resolve) => {
      if (typeof window === 'undefined' || !navigator.geolocation) {
        setIsLocating(false);
        resolve(currentBranch);
        return;
      }

      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setIsLocating(false);
          const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          setUserCoords(coords);

          const { nearestBranch } = findNearestBranch(coords.lat, coords.lng);
          setCurrentBranch(nearestBranch);
          setIsAutoDetected(true);
          try {
            localStorage.setItem('noonee_selected_branch_id', String(nearestBranch.id));
          } catch (e) {}
          resolve(nearestBranch);
        },
        (err) => {
          console.warn('Geolocation permission denied or unavailable:', err.message);
          setIsLocating(false);
          resolve(currentBranch);
        },
        { timeout: 7000, maximumAge: 300000 }
      );
    });
  }, [currentBranch]);

  // Khi tải lần đầu: khôi phục cơ sở đã lưu hoặc âm thầm tự động dò cơ sở gần nhất nếu chưa chọn tay
  useEffect(() => {
    try {
      const savedBranchId = localStorage.getItem('noonee_selected_branch_id');
      const isManual = localStorage.getItem('noonee_branch_manual_choice') === 'true';

      if (savedBranchId) {
        setCurrentBranch(getBranchById(savedBranchId));
      }

      // Nếu khách chưa chủ động chọn chi nhánh bằng tay, thử tự động định vị để chọn cơ sở gần nhất
      if (!isManual && typeof window !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
            setUserCoords(coords);
            const { nearestBranch } = findNearestBranch(coords.lat, coords.lng);
            setCurrentBranch(nearestBranch);
            setIsAutoDetected(true);
            try {
              localStorage.setItem('noonee_selected_branch_id', String(nearestBranch.id));
            } catch (e) {}
          },
          () => {
            // Từ chối hoặc không hỗ trợ định vị: giữ nguyên cơ sở mặc định, không làm phiền người dùng
          },
          { timeout: 5000, maximumAge: 300000 }
        );
      }
    } catch (e) {}
    setIsBranchReady(true);
  }, []);

  return (
    <BranchContext.Provider
      value={{
        currentBranch,
        allBranches: BRANCHES,
        userCoords,
        isAutoDetected,
        isLocating,
        isBranchReady,
        selectBranch,
        detectAndSelectNearest,
      }}
    >
      {children}
    </BranchContext.Provider>
  );
}

/**
 * Hook truy cập thông tin cơ sở hiện tại và hàm đổi/định vị cơ sở; bắt buộc dùng bên trong BranchProvider.
 */
export function useBranch() {
  const context = useContext(BranchContext);
  if (!context) {
    throw new Error('useBranch must be used within a BranchProvider');
  }
  return context;
}

