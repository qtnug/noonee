/**
 * Tầng lõi truy xuất dữ liệu (Database Core) của hệ thống NooNee Food.
 *
 * Chức năng chính:
 * - Quản lý kết nối SQL Server (ConnectionPool singleton, tự động retry khi lỗi kết nối tạm thời).
 * - Tự động kiểm tra và đồng bộ schema/cột bảng (migration an toàn khi khởi động).
 * - Cung cấp cơ chế dữ liệu dự phòng trong bộ nhớ (In-Memory Fallback) cho môi trường dev khi chưa cấu hình DB.
 * - Quản lý bộ nhớ đệm (Cache TTL) cho danh mục và sản phẩm nhằm tối ưu hiệu năng đọc.
 * - Cung cấp toàn bộ hàm CRUD & Transaction cho các phân hệ: Danh mục, Món ăn, Đơn hàng,
 *   Ví ảo & Hủy/Hoàn tiền, Thống kê Admin, Người dùng & Phân quyền, Đánh giá, Chat CSKH,
 *   Đặt đơn nhóm (Group Order), Mã giảm giá (Coupon), Giỏ hàng theo chi nhánh và Quản lý bàn tại quán.
 */
import sql from 'mssql';
import bcrypt from 'bcryptjs';
import { Category, Product, Order, User, UserRole, Review, SupportMessage, GroupOrder, GroupMember, GroupMemberItem, Coupon } from '@/types';
import { calculateGroupDiscount, generateGroupCode, computeGroupOrderStats, MIN_GROUP_MEMBERS, MAX_GROUP_MEMBERS } from '@/lib/groupOrder';
import { isOrderLocked, canUserReviewOrder, matchActiveTableByQr } from '@/lib/orderRules';
import { getBranchById } from '@/lib/branches';
import { normalizeBranchId } from '@/lib/cartUtils';
import {
  buildSqlPoolConfig,
  getDatabaseConfig,
  DatabaseUnavailableError,
  isDatabaseError,
  isDatabaseConfigured,
  isTransientConnectionError,
} from '@/lib/dbConfig';

export {
  buildSqlPoolConfig,
  getDatabaseConfig,
  DatabaseUnavailableError,
  isDatabaseError,
  isDatabaseConfigured,
  isTransientConnectionError,
};

/**
 * Lỗi xác thực dữ liệu đầu vào khi xử lý đơn hàng (ví dụ: mã giảm giá không hợp lệ).
 * Mặc định trả về HTTP status 400.
 */
export class OrderValidationError extends Error {
  status: number;
  constructor(message: string, status: number = 400) {
    super(message);
    this.name = 'OrderValidationError';
    this.status = status;
  }
}

/**
 * Lỗi xung đột trạng thái nghiệp vụ khi tạo hoặc xử lý đơn hàng
 * (ví dụ: số dư ví không đủ, mã giảm giá hết lượt, đơn nhóm chưa khóa phòng).
 * Mặc định trả về HTTP status 409.
 */
export class OrderConflictError extends Error {
  status: number;
  constructor(message: string, status: number = 409) {
    super(message);
    this.name = 'OrderConflictError';
    this.status = status;
  }
}

/**
 * Chuyển đổi dữ liệu toppings dạng chuỗi JSON hoặc mảng thô từ CSDL thành mảng an toàn.
 * Trả về mảng rỗng nếu dữ liệu trống hoặc JSON bị lỗi định dạng.
 */
function parseToppingsField(raw: any): any[] {
  if (!raw) return [];
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch { return []; }
}

if (!isDatabaseConfigured()) {
  console.warn('⚠️ Database credentials not configured. Set SQLSERVER_USER, SQLSERVER_PASSWORD, SQLSERVER_DATABASE in .env.local');
}

// Khai báo các biến singleton toàn cục (pool & cờ kiểm tra schema) để tái sử dụng qua hot-reload và tách chunk trong Next.js
declare global {
  var _sqlPool: any;
  var _sqlPoolPromise: Promise<any> | null | undefined;
  var _sqlSchemaPromise: Promise<void> | null | undefined;
  var _sqlSchemaEnsured: boolean | undefined;
  var _sqlGroupSchemaPromise: Promise<void> | null | undefined;
  var _sqlGroupSchemaEnsured: boolean | undefined;
  var _sqlCartTablesPromise: Promise<void> | null | undefined;
  var _sqlDineInSchemaPromise: Promise<void> | null | undefined;
  var _sqlDineInSchemaEnsured: boolean | undefined;
}

/**
 * Kiểm tra hệ thống có bắt buộc dùng SQL Server hay không:
 * - Bắt buộc nếu đã cấu hình thông tin kết nối DB hoặc đang chạy ở môi trường production.
 */
function mustUseDatabase(): boolean {
  return isDatabaseConfigured() || process.env.NODE_ENV === 'production';
}

/**
 * Đảm bảo các cột và bảng bổ sung luôn tồn tại trong SQL Server (tự động migrate một lần).
 * Bao gồm: cột toppings/prepTime/branchId, ví ảo Users, hoàn tiền & chi nhánh Orders,
 * bảng GroupOrders, tách danh mục Bún mì/Phở, bảng RestaurantTables, AdminLogs và Combo ưu đãi.
 */
async function ensureSchemaColumns(pool: any) {
  if (!pool || globalThis._sqlSchemaEnsured) return;
  if (globalThis._sqlSchemaPromise) return globalThis._sqlSchemaPromise;
  globalThis._sqlSchemaPromise = (async () => {
    try {
      await pool.request().query(`
      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Products') AND name = 'toppings')
        ALTER TABLE Products ADD toppings NVARCHAR(MAX) NULL;

      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Products') AND name = 'prepTime')
        ALTER TABLE Products ADD prepTime INT DEFAULT 15;

      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Users') AND name = 'walletBalance')
        ALTER TABLE Users ADD walletBalance DECIMAL(18, 0) DEFAULT 0;
      ELSE
      BEGIN
        IF EXISTS (
          SELECT * FROM sys.columns c
          JOIN sys.types t ON c.user_type_id = t.user_type_id
          WHERE c.object_id = OBJECT_ID('Users') AND c.name = 'walletBalance' AND t.name IN ('int', 'smallint', 'tinyint')
        )
        BEGIN
          ALTER TABLE Users ALTER COLUMN walletBalance DECIMAL(18, 0);
        END
      END;

      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Orders') AND name = 'cancelReason')
        ALTER TABLE Orders ADD cancelReason NVARCHAR(500) NULL;

      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Orders') AND name = 'walletAmountUsed')
        ALTER TABLE Orders ADD walletAmountUsed DECIMAL(18, 0) DEFAULT 0;
      ELSE
      BEGIN
        IF EXISTS (
          SELECT * FROM sys.columns c
          JOIN sys.types t ON c.user_type_id = t.user_type_id
          WHERE c.object_id = OBJECT_ID('Orders') AND c.name = 'walletAmountUsed' AND t.name IN ('int', 'smallint', 'tinyint')
        )
        BEGIN
          ALTER TABLE Orders ALTER COLUMN walletAmountUsed DECIMAL(18, 0);
        END
      END;

      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Orders') AND name = 'refundStatus')
        ALTER TABLE Orders ADD refundStatus NVARCHAR(50) DEFAULT 'None';

      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Orders') AND name = 'groupCode')
        ALTER TABLE Orders ADD groupCode NVARCHAR(50) NULL;

      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Orders') AND name = 'shippingFee')
        ALTER TABLE Orders ADD shippingFee DECIMAL(18, 0) DEFAULT 0;

      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Products') AND name = 'branchId')
        ALTER TABLE Products ADD branchId INT NULL;

      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Orders') AND name = 'branchId')
        ALTER TABLE Orders ADD branchId INT DEFAULT 1;

      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Orders') AND name = 'branchName')
        ALTER TABLE Orders ADD branchName NVARCHAR(150) DEFAULT N'NooNee - Cơ sở 120 Yên Lãng';

      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Users') AND name = 'branchId')
        ALTER TABLE Users ADD branchId INT NULL;

      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Users') AND name = 'isActive')
        ALTER TABLE Users ADD isActive BIT DEFAULT 1 WITH VALUES;

      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Users') AND name = 'tokenVersion')
        ALTER TABLE Users ADD tokenVersion INT NOT NULL DEFAULT 1 WITH VALUES;

      DECLARE @roleCheckConstraint NVARCHAR(200);
      SELECT TOP 1 @roleCheckConstraint = cc.name
      FROM sys.check_constraints cc
      INNER JOIN sys.columns col ON cc.parent_object_id = col.object_id AND cc.parent_column_id = col.column_id
      WHERE cc.parent_object_id = OBJECT_ID('Users') AND col.name = 'role';
      IF @roleCheckConstraint IS NOT NULL
        EXEC('ALTER TABLE Users DROP CONSTRAINT [' + @roleCheckConstraint + ']');

      IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'GroupOrders')
      BEGIN
        CREATE TABLE GroupOrders (
          id INT IDENTITY(1,1) PRIMARY KEY,
          code NVARCHAR(50) UNIQUE NOT NULL,
          hostName NVARCHAR(150) NOT NULL,
          hostUserId INT NULL,
          branchId INT NOT NULL DEFAULT 1,
          status NVARCHAR(50) DEFAULT 'active',
          orderCode NVARCHAR(50) NULL,
          membersData NVARCHAR(MAX) NULL,
          createdAt DATETIME DEFAULT GETDATE(),
          updatedAt DATETIME DEFAULT GETDATE()
        );
      END;

      IF COL_LENGTH('GroupOrders', 'branchId') IS NULL
        ALTER TABLE GroupOrders ADD branchId INT NOT NULL DEFAULT 1 WITH VALUES;

      -- Split Cơm & Món chính into Cơm, Bún mì, Phở
      IF EXISTS (SELECT * FROM Categories WHERE name = N'Cơm & Món chính')
      BEGIN
        UPDATE Categories SET name = N'Cơm', slug = 'com', description = N'Các món cơm tấm, cơm rang thơm ngon nóng hổi' WHERE name = N'Cơm & Món chính';
      END

      IF NOT EXISTS (SELECT * FROM Categories WHERE slug = 'bun-mi')
      BEGIN
        INSERT INTO Categories (name, slug, description, icon) VALUES (N'Bún mì', 'bun-mi', N'Các món bún bò Huế, bún trộn, mì xào đậm đà hấp dẫn', 'Soup');
      END

      IF NOT EXISTS (SELECT * FROM Categories WHERE slug = 'pho')
      BEGIN
        INSERT INTO Categories (name, slug, description, icon) VALUES (N'Phở', 'pho', N'Phở bò, phở gà gia truyền nước dùng ngọt thanh', 'Soup');
      END

      DECLARE @bunMiId INT = (SELECT TOP 1 id FROM Categories WHERE slug = 'bun-mi');
      DECLARE @phoId INT = (SELECT TOP 1 id FROM Categories WHERE slug = 'pho');
      DECLARE @comId INT = (SELECT TOP 1 id FROM Categories WHERE slug = 'com');

      IF @bunMiId IS NOT NULL
      BEGIN
        UPDATE Products SET categoryId = @bunMiId WHERE (LOWER(name) LIKE N'%bún%' OR LOWER(name) LIKE N'%mì%' OR LOWER(name) LIKE N'%miến%') AND (categoryId = @comId OR categoryId = 1);
      END

      IF @phoId IS NOT NULL
      BEGIN
        UPDATE Products SET categoryId = @phoId WHERE LOWER(name) LIKE N'%phở%' AND (categoryId = @comId OR categoryId = 1);
      END

      -- Dine-in tables, Admin audit logs & Order channel columns
      IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'RestaurantTables')
      BEGIN
        CREATE TABLE RestaurantTables (
          id INT IDENTITY(1,1) PRIMARY KEY,
          branchId INT NOT NULL DEFAULT 1,
          tableNumber NVARCHAR(20) NOT NULL,
          tableName NVARCHAR(100) NOT NULL,
          capacity INT NOT NULL DEFAULT 4,
          qrToken NVARCHAR(64) NOT NULL,
          isActive BIT NOT NULL DEFAULT 1,
          createdAt DATETIME NOT NULL DEFAULT GETDATE()
        );
      END

      IF NOT EXISTS (SELECT TOP 1 1 FROM RestaurantTables)
      BEGIN
        INSERT INTO RestaurantTables (branchId, tableNumber, tableName, capacity, qrToken, isActive) VALUES
          (1, N'B01', N'Bàn 01 - Tầng 1', 4, LOWER(REPLACE(CAST(NEWID() AS NVARCHAR(36)), '-', '')), 1),
          (1, N'B02', N'Bàn 02 - Tầng 1', 4, LOWER(REPLACE(CAST(NEWID() AS NVARCHAR(36)), '-', '')), 1),
          (1, N'B03', N'Bàn 03 - Cửa sổ', 2, LOWER(REPLACE(CAST(NEWID() AS NVARCHAR(36)), '-', '')), 1),
          (2, N'B01', N'Bàn 01 - Cầu Giấy', 4, LOWER(REPLACE(CAST(NEWID() AS NVARCHAR(36)), '-', '')), 1),
          (2, N'B02', N'Bàn 02 - Cầu Giấy', 6, LOWER(REPLACE(CAST(NEWID() AS NVARCHAR(36)), '-', '')), 1);
      END
      ELSE
      BEGIN
        UPDATE RestaurantTables
        SET qrToken = LOWER(REPLACE(CAST(NEWID() AS NVARCHAR(36)), '-', ''))
        WHERE qrToken LIKE 'nn-b[12]-t0[1-9]';
      END

      IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'AdminLogs')
      BEGIN
        CREATE TABLE AdminLogs (
          id INT IDENTITY(1,1) PRIMARY KEY,
          adminId INT NULL,
          adminName NVARCHAR(150) NOT NULL,
          adminRole NVARCHAR(50) NOT NULL,
          branchId INT NULL,
          action NVARCHAR(80) NOT NULL,
          targetType NVARCHAR(50) NOT NULL,
          targetId NVARCHAR(80) NULL,
          details NVARCHAR(MAX) NULL,
          createdAt DATETIME NOT NULL DEFAULT GETDATE()
        );
      END

      IF COL_LENGTH('Orders', 'orderType') IS NULL
        ALTER TABLE Orders ADD orderType NVARCHAR(20) NOT NULL DEFAULT 'online' WITH VALUES;
      IF COL_LENGTH('Orders', 'tableId') IS NULL
        ALTER TABLE Orders ADD tableId INT NULL;
      IF COL_LENGTH('Orders', 'tableName') IS NULL
        ALTER TABLE Orders ADD tableName NVARCHAR(100) NULL;
      IF COL_LENGTH('Orders', 'freeshipCouponCode') IS NULL
        ALTER TABLE Orders ADD freeshipCouponCode NVARCHAR(50) NULL;

      -- Combo giá ưu đãi category + starter discounted combos
      IF NOT EXISTS (SELECT * FROM Categories WHERE slug = 'combo-gia-uu-dai')
      BEGIN
        INSERT INTO Categories (name, slug, description, icon)
        VALUES (N'Combo giá ưu đãi', 'combo-gia-uu-dai', N'Combo tiết kiệm đến 20% so với gọi lẻ từng món', N'🎁');
      END

      DECLARE @comboCatId INT = (SELECT TOP 1 id FROM Categories WHERE slug = 'combo-gia-uu-dai');
      IF @comboCatId IS NOT NULL AND NOT EXISTS (SELECT TOP 1 1 FROM Products WHERE categoryId = @comboCatId)
      BEGIN
        INSERT INTO Products (categoryId, name, slug, description, price, image, isAvailable, isFeatured, rating, prepTime)
        VALUES
          (@comboCatId, N'Combo Trưa Năng Lượng (1 Người)', 'combo-trua-nang-luong', N'1 Cơm tấm Sài Gòn sườn nướng + 1 Trà đào cam sả mát lạnh (Giá lẻ 63.000đ, tiết kiệm 14.000đ).', 49000, 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=800&q=80', 1, 1, 5.0, 12),
          (@comboCatId, N'Combo Đôi Bạn No Bụng (2 Người)', 'combo-doi-ban-no-bung', N'1 Cơm rang Dương Châu + 1 Phở bò tái nạm + 2 Nước ngọt/Trà tắc (Giá lẻ 111.000đ, tiết kiệm 22.000đ).', 89000, 'https://images.unsplash.com/photo-1603133872878-684f208fb84b?auto=format&fit=crop&w=800&q=80', 1, 1, 5.0, 15),
          (@comboCatId, N'Combo Hội Nhóm Tiết Kiệm (4 Người)', 'combo-hoi-nhom-4-nguoi', N'2 Cơm tấm sườn bì chả + 2 Bún/Phở tự chọn + 1 Bánh tráng trộn + 4 Trà đá/Trà tắc (Giá lẻ 210.000đ, tiết kiệm 41.000đ).', 169000, 'https://images.unsplash.com/photo-1582878826629-29b7ad1cdc43?auto=format&fit=crop&w=800&q=80', 1, 1, 5.0, 18);
      END
    `);
      globalThis._sqlSchemaEnsured = true;
    } catch (err: any) {
      globalThis._sqlSchemaPromise = null;
      console.warn('Schema check note:', err.message);
    }
  })();
  return globalThis._sqlSchemaPromise;
}

/**
 * Hủy tham chiếu và đóng ConnectionPool hiện tại khi kết nối bị lỗi hoặc ngắt quãng,
 * giúp lần truy vấn kế tiếp tự khởi tạo lại pool mới.
 */
async function invalidateCloudPool(targetPool?: any): Promise<void> {
  const current = globalThis._sqlPool;
  if (targetPool && current && current !== targetPool) return;
  globalThis._sqlPool = null;
  globalThis._sqlPoolPromise = null;
  const toClose = targetPool || current;
  if (toClose && typeof toClose.close === 'function') {
    try {
      await toClose.close();
    } catch {
      // Bỏ qua lỗi khi đóng pool cũ đã mất kết nối
    }
  }
}

/**
 * Lấy SQL Server ConnectionPool đang hoạt động (singleton).
 * Nếu chưa kết nối hoặc pool đã bị hủy sẽ tự động tạo kết nối mới và chạy kiểm tra schema bất đồng bộ.
 */
async function getCloudPool(): Promise<any> {
  const config = buildSqlPoolConfig();
  if (!config) {
    return null;
  }

  if (globalThis._sqlPool) {
    if (globalThis._sqlPool.connected && !globalThis._sqlPool.pool?.destroyed) {
      return globalThis._sqlPool;
    }
    // Pool đã ngắt kết nối hoặc bị hủy: xóa tham chiếu cũ trước khi kết nối lại
    globalThis._sqlPool = null;
    globalThis._sqlPoolPromise = null;
  }

  if (!globalThis._sqlPoolPromise) {
    try {
      const pool = new sql.ConnectionPool(config);
      pool.on('error', (err: any) => {
        console.warn('⚠️ SQL Server pool error, invalidating pool:', err?.message || err);
        void invalidateCloudPool(pool);
      });

      globalThis._sqlPoolPromise = pool
        .connect()
        .then((connectedPool: any) => {
          globalThis._sqlPool = connectedPool;
          // Chạy kiểm tra schema không chặn luồng chính để các API auth/health không bị treo khi cold-start
          if (!globalThis._sqlSchemaEnsured) {
            void ensureSchemaColumns(connectedPool).catch(() => {});
          }
          return connectedPool;
        })
        .catch(async (err: any) => {
          console.warn('⚠️ SQL Server connection failed:', err?.message || err);
          globalThis._sqlPool = null;
          globalThis._sqlPoolPromise = null;
          try {
            await pool.close();
          } catch {
            // Bỏ qua lỗi đóng pool khi kết nối thất bại
          }
          return null;
        });
    } catch (err: any) {
      console.warn('⚠️ SQL Server sync connect error:', err?.message || err);
      globalThis._sqlPool = null;
      globalThis._sqlPoolPromise = null;
      return null;
    }
  }

  return globalThis._sqlPoolPromise;
}

/**
 * Thực thi thao tác truy vấn SQL Server kèm cơ chế tự động thử lại (retry + backoff)
 * khi gặp lỗi kết nối tạm thời (mạng chập chờn, timeout pool).
 */
async function withCloudRetry<T>(
  operation: (pool: any) => Promise<T>,
  options: { maxRetries?: number; backoffMs?: number; throwIfUnavailable?: boolean } = {}
): Promise<T | null> {
  if (!isDatabaseConfigured()) {
    return null;
  }

  const maxRetries = options.maxRetries ?? 1;
  const backoffMs = options.backoffMs ?? 300;
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const pool = await getCloudPool();
    if (!pool) {
      if (attempt < maxRetries) {
        await invalidateCloudPool();
        await new Promise((resolve) => setTimeout(resolve, backoffMs * (attempt + 1)));
        continue;
      }
      if (options.throwIfUnavailable) {
        throw new DatabaseUnavailableError();
      }
      return null;
    }

    try {
      return await operation(pool);
    } catch (err: any) {
      lastError = err;
      if (isTransientConnectionError(err)) {
        console.warn(
          `⚠️ Transient SQL connection error (attempt ${attempt + 1}/${maxRetries + 1}):`,
          err?.code || err?.message
        );
        await invalidateCloudPool(pool);
        if (attempt < maxRetries) {
          await new Promise((resolve) => setTimeout(resolve, backoffMs * (attempt + 1)));
          continue;
        }
        if (options.throwIfUnavailable) {
          throw new DatabaseUnavailableError(undefined, err?.code || err?.name);
        }
      }
      throw err;
    }
  }

  if (options.throwIfUnavailable) {
    throw lastError instanceof DatabaseUnavailableError
      ? lastError
      : new DatabaseUnavailableError();
  }
  return null;
}

/**
 * Bọc `withCloudRetry` với chế độ bắt buộc có kết nối CSDL:
 * nếu không kết nối được SQL Server sẽ ném ra `DatabaseUnavailableError`.
 */
async function withRequiredCloudPool<T>(
  operation: (pool: any) => Promise<T>,
  options: { maxRetries?: number; backoffMs?: number } = {}
): Promise<T> {
  if (!isDatabaseConfigured()) {
    throw new DatabaseUnavailableError();
  }
  return (await withCloudRetry(operation, {
    maxRetries: options.maxRetries ?? 1,
    backoffMs: options.backoffMs ?? 300,
    throwIfUnavailable: true,
  })) as T;
}

/**
 * Đảm bảo bảng `GroupOrders` và cột `branchId` đã tồn tại trước khi xử lý đặt đơn nhóm.
 */
async function ensureGroupSchema(pool: any): Promise<void> {
  if (!pool || globalThis._sqlSchemaEnsured || globalThis._sqlGroupSchemaEnsured) return;
  if (globalThis._sqlGroupSchemaPromise) return globalThis._sqlGroupSchemaPromise;
  globalThis._sqlGroupSchemaPromise = (async () => {
    try {
      await pool.request().query(`
        IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'GroupOrders')
        BEGIN
          CREATE TABLE GroupOrders (
            id INT IDENTITY(1,1) PRIMARY KEY,
            code NVARCHAR(50) UNIQUE NOT NULL,
            hostName NVARCHAR(150) NOT NULL,
            hostUserId INT NULL,
            branchId INT NOT NULL DEFAULT 1,
            status NVARCHAR(50) DEFAULT 'active',
            orderCode NVARCHAR(50) NULL,
            membersData NVARCHAR(MAX) NULL,
            createdAt DATETIME DEFAULT GETDATE(),
            updatedAt DATETIME DEFAULT GETDATE()
          );
        END;
        IF COL_LENGTH('GroupOrders', 'branchId') IS NULL
          ALTER TABLE GroupOrders ADD branchId INT NOT NULL DEFAULT 1 WITH VALUES;
      `);
      globalThis._sqlGroupSchemaEnsured = true;
    } catch (err: any) {
      globalThis._sqlGroupSchemaPromise = null;
      console.warn('Group schema check note:', err?.message || err);
      throw err;
    }
  })();
  return globalThis._sqlGroupSchemaPromise;
}

/**
 * Chạy danh sách các tác vụ bất đồng bộ theo từng nhóm giới hạn song song (concurrency),
 * tránh làm quá tải kết nối SQL Server khi chạy nhiều câu truy vấn thống kê cùng lúc.
 */
async function runInBatches<T>(
  tasks: Array<() => Promise<T>>,
  concurrency: number = 3
): Promise<T[]> {
  const results: T[] = [];
  for (let i = 0; i < tasks.length; i += concurrency) {
    const chunk = tasks.slice(i, i + concurrency);
    const chunkResults = await Promise.all(chunk.map((fn) => fn()));
    results.push(...chunkResults);
  }
  return results;
}

// Bộ nhớ đệm dự phòng (In-memory fallback) dùng khi môi trường dev chưa kết nối SQL Server
let inMemoryCategories: Category[] = [
  { id: 6, name: 'Combo giá ưu đãi', slug: 'combo-gia-uu-dai', description: 'Combo tiết kiệm đến 20% so với gọi lẻ từng món', icon: '🎁' },
  { id: 1, name: 'Cơm', slug: 'com', description: 'Các món cơm tấm, cơm rang thơm ngon nóng hổi, chuẩn vị truyền thống', icon: 'Utensils' },
  { id: 4, name: 'Bún mì', slug: 'bun-mi', description: 'Các món bún bò Huế, bún trộn, mì xào đậm đà hấp dẫn', icon: 'Soup' },
  { id: 5, name: 'Phở', slug: 'pho', description: 'Phở bò, phở gà gia truyền nước dùng thanh ngọt thơm lừng', icon: 'Soup' },
  { id: 2, name: 'Đồ ăn vặt', slug: 'do-an-vat', description: 'Các món ăn vặt đường phố hấp dẫn, nóng giòn rụm thơm ngon', icon: 'Sandwich' },
  { id: 3, name: 'Đồ uống', slug: 'do-uong', description: 'Trà sữa, cà phê, sinh tố, nước ép và các món chè thanh mát', icon: 'Coffee' }
];

let inMemoryProducts: Product[] = [
  {
    id: 101,
    categoryId: 6,
    categoryName: 'Combo giá ưu đãi',
    name: 'Combo Trưa Năng Lượng (1 Người)',
    slug: 'combo-trua-nang-luong',
    description: '1 Cơm tấm Sài Gòn sườn nướng + 1 Trà đào cam sả mát lạnh (Giá lẻ 63.000đ, tiết kiệm 14.000đ).',
    price: 49000,
    image: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=800&q=80',
    isAvailable: true,
    isFeatured: true,
    rating: 5.0,
    prepTime: 12,
    toppings: []
  },
  {
    id: 102,
    categoryId: 6,
    categoryName: 'Combo giá ưu đãi',
    name: 'Combo Đôi Bạn No Bụng (2 Người)',
    slug: 'combo-doi-ban-no-bung',
    description: '1 Cơm rang Dương Châu + 1 Phở bò tái nạm + 2 Nước ngọt/Trà tắc (Giá lẻ 111.000đ, tiết kiệm 22.000đ).',
    price: 89000,
    image: 'https://images.unsplash.com/photo-1603133872878-684f208fb84b?auto=format&fit=crop&w=800&q=80',
    isAvailable: true,
    isFeatured: true,
    rating: 5.0,
    prepTime: 15,
    toppings: []
  },
  {
    id: 103,
    categoryId: 6,
    categoryName: 'Combo giá ưu đãi',
    name: 'Combo Hội Nhóm Tiết Kiệm (4 Người)',
    slug: 'combo-hoi-nhom-4-nguoi',
    description: '2 Cơm tấm sườn bì chả + 2 Bún/Phở tự chọn + 1 Bánh tráng trộn + 4 Trà tắc (Giá lẻ 210.000đ, tiết kiệm 41.000đ).',
    price: 169000,
    image: 'https://images.unsplash.com/photo-1582878826629-29b7ad1cdc43?auto=format&fit=crop&w=800&q=80',
    isAvailable: true,
    isFeatured: true,
    rating: 5.0,
    prepTime: 18,
    toppings: []
  },
  {
    id: 1,
    categoryId: 1,
    categoryName: 'Cơm',
    name: 'Cơm rang dương châu',
    slug: 'com-rang-duong-chau',
    description: 'Cơm rang giòn tơi hạt vàng ruộm cùng xá xíu, lạp xưởng, đậu Hà Lan, cà rốt và trứng gà béo ngậy.',
    price: 35000,
    image: 'https://images.unsplash.com/photo-1603133872878-684f208fb84b?auto=format&fit=crop&w=800&q=80',
    isAvailable: true,
    isFeatured: true,
    rating: 5.0,
    toppings: [
      { id: 1, name: 'Trứng ốp la', price: 5000 },
      { id: 2, name: 'Chả lụa / Chả trứng', price: 7000 },
      { id: 3, name: 'Sườn nướng thêm', price: 15000 },
      { id: 4, name: 'Dưa chua / Kim chi', price: 3000 },
      { id: 5, name: 'Canh rong biển thịt bằm', price: 5000 }
    ]
  },
  {
    id: 4,
    categoryId: 1,
    categoryName: 'Cơm',
    name: 'Cơm tấm Sài Gòn',
    slug: 'com-tam-sai-gon',
    description: 'Cơm tấm hạt nhuyễn truyền thống, sườn cốt lết nướng than hoa thơm lừng, bì sợi dai giòn, chả trứng béo ngậy kèm mỡ hành tóp mỡ.',
    price: 38000,
    image: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=800&q=80',
    isAvailable: true,
    isFeatured: true,
    rating: 5.0,
    toppings: [
      { id: 1, name: 'Trứng ốp la', price: 5000 },
      { id: 2, name: 'Chả lụa / Chả trứng', price: 7000 },
      { id: 3, name: 'Sườn nướng thêm', price: 15000 },
      { id: 4, name: 'Dưa chua / Kim chi', price: 3000 },
      { id: 5, name: 'Canh rong biển thịt bằm', price: 5000 }
    ]
  },
  {
    id: 9,
    categoryId: 5,
    categoryName: 'Phở',
    name: 'Phở bò',
    slug: 'pho-bo',
    description: 'Bánh phở tươi mềm mướt, nước dùng hầm xương bò 12 tiếng thơm lừng quế hồi, nạm gầu ngọt mềm đậm vị.',
    price: 40000,
    image: 'https://images.unsplash.com/photo-1582878826629-29b7ad1cdc43?auto=format&fit=crop&w=800&q=80',
    isAvailable: true,
    isFeatured: true,
    rating: 5.0,
    toppings: [
      { id: 1, name: 'Trứng chần', price: 5000 },
      { id: 2, name: 'Quẩy giòn (3 cái)', price: 5000 },
      { id: 3, name: 'Thịt bò thêm', price: 15000 },
      { id: 4, name: 'Mọc / Chả viên thêm', price: 10000 },
      { id: 5, name: 'Tiết luộc mềm', price: 5000 }
    ]
  },
  {
    id: 21,
    categoryId: 2,
    categoryName: 'Đồ ăn vặt',
    name: 'Bánh tráng trộn',
    slug: 'banh-trang-tron',
    description: 'Bánh tráng dai mềm ngấm đều sốt me chua ngọt cay bùi, bò khô cay xé sợi, xoài xanh, trứng cút, đậu phộng rang giòn và rau răm.',
    price: 20000,
    image: 'https://images.unsplash.com/photo-1626804475297-41608ea09aeb?auto=format&fit=crop&w=800&q=80',
    isAvailable: true,
    isFeatured: true,
    rating: 5.0,
    toppings: [
      { id: 1, name: 'Sốt phô mai béo ngậy', price: 5000 },
      { id: 2, name: 'Sốt bơ trứng me cay', price: 5000 },
      { id: 3, name: 'Lắc bột phô mai', price: 4000 },
      { id: 4, name: 'Thêm xúc xích rán', price: 6000 },
      { id: 5, name: 'Trứng cút luộc/chiên (3 quả)', price: 5000 }
    ]
  },
  {
    id: 38,
    categoryId: 3,
    categoryName: 'Đồ uống',
    name: 'Trà sữa (tự chọn topping)',
    slug: 'tra-sua-tu-chon-topping',
    description: 'Trà sữa truyền thống ủ từ lá trà đen thơm đậm vị trà, quyện sữa tươi béo thơm dịu mát, dễ dàng tùy chọn topping yêu thích.',
    price: 25000,
    image: 'https://images.unsplash.com/photo-1558857563-b371033873b8?auto=format&fit=crop&w=800&q=80',
    isAvailable: true,
    isFeatured: true,
    rating: 5.0,
    toppings: [
      { id: 1, name: 'Trân châu đen dẻo', price: 5000 },
      { id: 2, name: 'Trân châu trắng 3Q', price: 6000 },
      { id: 3, name: 'Pudding trứng béo mềm', price: 6000 },
      { id: 4, name: 'Kem Cheese Macchiato', price: 8000 },
      { id: 5, name: 'Thạch nha đam thanh mát', price: 5000 }
    ]
  },
  {
    id: 44,
    categoryId: 3,
    categoryName: 'Đồ uống',
    name: 'Trà đào',
    slug: 'tra-dao',
    description: 'Trà thanh nhẹ mát rượi hòa quyện miếng đào ngâm giòn sần sật chua ngọt dịu mát.',
    price: 22000,
    image: 'https://images.unsplash.com/photo-1513558161293-cdaf765ed2fd?auto=format&fit=crop&w=800&q=80',
    isAvailable: true,
    isFeatured: true,
    rating: 5.0,
    toppings: [
      { id: 1, name: 'Đào ngâm (2 miếng)', price: 7000 },
      { id: 2, name: 'Thạch nha đam', price: 5000 },
      { id: 3, name: 'Hạt chia', price: 4000 },
      { id: 4, name: 'Trân châu trắng 3Q', price: 6000 }
    ]
  },
  {
    id: 45,
    categoryId: 4,
    categoryName: 'Bún mì',
    name: 'Bún bò Huế',
    slug: 'bun-bo-hue',
    description: 'Bún bò Huế đậm đà chuẩn vị cố đô, nước dùng hầm xương ngọt thanh cay nồng sả ớt, chả cua, thịt bắp bò hoa và tiết mềm thơm ngon.',
    price: 42000,
    image: 'https://res.cloudinary.com/h2776qfi/image/upload/c_fill,f_auto,g_auto,h_800,q_auto,w_800/v1/noonee_products/m25oftxzunntaud56peg?_a=BAMAAAeE0',
    isAvailable: true,
    isFeatured: true,
    rating: 5.0,
    toppings: [
      { id: 1, name: 'Thêm bắp bò hoa', price: 15000 },
      { id: 2, name: 'Thêm chả cua Huế', price: 10000 },
      { id: 3, name: 'Thêm móng giò giòn', price: 15000 },
      { id: 4, name: 'Thêm tiết luộc mềm', price: 5000 },
      { id: 5, name: 'Quẩy giòn (3 cái)', price: 5000 }
    ]
  }
];

let inMemoryOrders: Order[] = [];

let inMemoryUsers: User[] = [];

// Bộ nhớ đệm (Cache) trong RAM giúp đọc danh mục và thực đơn siêu nhanh
interface CacheEntry<T> {
  data: T;
  timestamp: number;
}
let categoriesCache: CacheEntry<Category[]> | null = null;
let productsCache: CacheEntry<Product[]> | null = null;
const CACHE_TTL_MS = 120000; // Thời gian sống của cache: 2 phút để tối ưu hiệu năng truy vấn DB

/** Xóa cache danh sách món ăn (gọi sau khi thêm/sửa/xóa món hoặc phát sinh đơn hàng mới). */
export function invalidateProductsCache() {
  productsCache = null;
}

/** Xóa cache danh mục (gọi sau khi thêm/sửa/xóa danh mục). */
export function invalidateCategoriesCache() {
  categoriesCache = null;
}

// ==========================================
// CÁC API CSDL CÔNG KHAI (Kiến trúc ưu tiên Cloud SQL Server)
// ==========================================

/**
 * Lấy toàn bộ danh mục món ăn, ưu tiên đọc từ cache trong RAM (TTL 2 phút),
 * sau đó truy vấn bảng Categories trên SQL Server hoặc fallback về in-memory.
 */
export async function getCategories(): Promise<Category[]> {
  const now = Date.now();
  if (categoriesCache && (now - categoriesCache.timestamp) < CACHE_TTL_MS) {
    return categoriesCache.data;
  }

  try {
    const pool = await getCloudPool();
    if (pool) {
      const result = await pool.request().query('SELECT id, name, slug, description, icon, createdAt FROM Categories WITH (NOLOCK) ORDER BY id ASC');
      if (result.recordset && result.recordset.length > 0) {
        categoriesCache = { data: result.recordset, timestamp: now };
        return result.recordset;
      }
    }
  } catch (err) {
    console.error('Error fetching categories from cloud:', err);
  }

  categoriesCache = { data: inMemoryCategories, timestamp: now };
  return inMemoryCategories;
}

/**
 * Tạo mới một danh mục món ăn vào bảng Categories và làm mới cache danh mục.
 */
export async function createCategory(data: { name: string; slug: string; description?: string; icon?: string }): Promise<Category> {
  if (mustUseDatabase()) {
    return await withRequiredCloudPool(async (pool) => {
      const req = pool.request();
      req.input('name', sql.NVarChar(100), data.name);
      req.input('slug', sql.NVarChar(100), data.slug);
      req.input('desc', sql.NVarChar(255), data.description || '');
      req.input('icon', sql.NVarChar(50), data.icon || 'Utensils');
      const res = await req.query(`
        INSERT INTO Categories (name, slug, description, icon) 
        OUTPUT INSERTED.id, INSERTED.name, INSERTED.slug, INSERTED.description, INSERTED.icon, INSERTED.createdAt
        VALUES (@name, @slug, @desc, @icon)
      `);
      if (!res.recordset || !res.recordset[0]) {
        throw new Error('Không thể tạo danh mục trong cơ sở dữ liệu');
      }
      invalidateCategoriesCache();
      return res.recordset[0];
    });
  }

  invalidateCategoriesCache();
  const nextId = inMemoryCategories.reduce((m, c) => Math.max(m, c.id), 0) + 1;
  const newCat: Category = {
    id: nextId,
    name: data.name,
    slug: data.slug,
    description: data.description || '',
    icon: data.icon || 'Utensils',
    createdAt: new Date().toISOString(),
  };
  inMemoryCategories.push(newCat);
  return newCat;
}

/**
 * Cập nhật thông tin danh mục theo ID; tự động làm mới cache sản phẩm nếu tên danh mục thay đổi.
 */
export async function updateCategory(id: number, data: { name?: string; slug?: string; description?: string; icon?: string }): Promise<boolean> {
  if (mustUseDatabase()) {
    return await withRequiredCloudPool(async (pool) => {
      const req = pool.request();
      req.input('id', sql.Int, id);
      const setClauses: string[] = [];

      if (data.name !== undefined) {
        req.input('name', sql.NVarChar(100), data.name);
        setClauses.push('name = @name');
      }
      if (data.slug !== undefined) {
        req.input('slug', sql.NVarChar(100), data.slug);
        setClauses.push('slug = @slug');
      }
      if (data.description !== undefined) {
        req.input('desc', sql.NVarChar(255), data.description);
        setClauses.push('description = @desc');
      }
      if (data.icon !== undefined) {
        req.input('icon', sql.NVarChar(50), data.icon);
        setClauses.push('icon = @icon');
      }

      if (setClauses.length === 0) {
        return false;
      }

      const res = await req.query(`UPDATE Categories SET ${setClauses.join(', ')} WHERE id = @id`);
      const updated = (res.rowsAffected?.[0] || 0) > 0;
      if (updated) {
        invalidateCategoriesCache();
        if (data.name !== undefined) invalidateProductsCache();
        const idx = inMemoryCategories.findIndex((c) => c.id === id);
        if (idx !== -1) {
          inMemoryCategories[idx] = { ...inMemoryCategories[idx], ...data };
        }
      }
      return updated;
    });
  }

  const idx = inMemoryCategories.findIndex((c) => c.id === id);
  if (idx === -1) return false;
  const hasFields =
    data.name !== undefined ||
    data.slug !== undefined ||
    data.description !== undefined ||
    data.icon !== undefined;
  if (!hasFields) return false;

  inMemoryCategories[idx] = { ...inMemoryCategories[idx], ...data };
  invalidateCategoriesCache();
  if (data.name !== undefined) invalidateProductsCache();
  return true;
}

/**
 * Xóa danh mục theo ID trong transaction:
 * - Gỡ liên kết `categoryId = NULL` cho các món thuộc danh mục đó trước để không bị lỗi khóa ngoại.
 * - Xóa bản ghi danh mục và làm mới cả cache danh mục lẫn sản phẩm.
 */
export async function deleteCategory(id: number): Promise<boolean> {
  if (mustUseDatabase()) {
    return await withRequiredCloudPool(async (pool) => {
      const tx = new sql.Transaction(pool);
      await tx.begin();
      try {
        const req1 = new sql.Request(tx);
        req1.input('id', sql.Int, id);
        await req1.query('UPDATE Products SET categoryId = NULL WHERE categoryId = @id');

        const req2 = new sql.Request(tx);
        req2.input('id', sql.Int, id);
        const delRes = await req2.query('DELETE FROM Categories WHERE id = @id');
        const deleted = (delRes.rowsAffected?.[0] || 0) > 0;

        if (!deleted) {
          await tx.rollback();
          return false;
        }

        await tx.commit();
        invalidateCategoriesCache();
        invalidateProductsCache();
        inMemoryCategories = inMemoryCategories.filter((c) => c.id !== id);
        return true;
      } catch (err) {
        try {
          await tx.rollback();
        } catch {
          // Bỏ qua lỗi rollback khi transaction đã tự đóng
        }
        throw err;
      }
    });
  }

  const exists = inMemoryCategories.some((c) => c.id === id);
  if (!exists) return false;
  inMemoryCategories = inMemoryCategories.filter((c) => c.id !== id);
  invalidateCategoriesCache();
  invalidateProductsCache();
  return true;
}

/** Số lượng món nổi bật tối đa được gắn cờ "Bán chạy / Nổi bật" dựa trên lượt mua thực tế. */
export const TOP_FEATURED_LIMIT = 8;

/**
 * Sắp xếp danh sách món ăn theo lượt bán thực tế (`soldCount`) giảm dần,
 * sau đó theo điểm đánh giá (`rating`) và ID; gắn `isFeatured = true` cho tối đa TOP_FEATURED_LIMIT món có lượt bán > 0.
 */
function applyRealSalesRanking(items: Product[]): Product[] {
  const sorted = [...items].sort((a, b) => {
    const diff = (b.soldCount || 0) - (a.soldCount || 0);
    if (diff !== 0) return diff;
    const ratingDiff = (b.rating || 0) - (a.rating || 0);
    if (ratingDiff !== 0) return ratingDiff;
    return a.id - b.id;
  });

  let featuredAssigned = 0;
  return sorted.map((p) => {
    const sold = Number(p.soldCount) || 0;
    const isTopPurchased = sold > 0 && featuredAssigned < TOP_FEATURED_LIMIT;
    if (isTopPurchased) featuredAssigned++;
    return {
      ...p,
      soldCount: sold,
      isFeatured: isTopPurchased,
    };
  });
}

/**
 * Lấy toàn bộ danh sách món ăn (kèm tên danh mục và lượt bán thực tế từ OrderItems chưa hủy).
 * Sử dụng cache RAM với TTL 2 phút để giảm tải truy vấn SQL Server.
 */
export async function getAllProductsCached(): Promise<Product[]> {
  const now = Date.now();
  if (productsCache && (now - productsCache.timestamp) < CACHE_TTL_MS) {
    return productsCache.data;
  }

  try {
    const pool = await getCloudPool();
    if (pool) {
      const query = `
        SELECT p.id, p.categoryId, c.name AS categoryName, p.name, p.slug, p.description, 
               CAST(p.price AS INT) AS price, p.image, p.isAvailable, p.isFeatured, 
               CAST(p.rating AS FLOAT) AS rating, ISNULL(p.prepTime, 15) AS prepTime, p.toppings, p.branchId, p.createdAt,
               ISNULL(s.soldCount, 0) AS soldCount
        FROM Products p WITH (NOLOCK)
        LEFT JOIN Categories c WITH (NOLOCK) ON p.categoryId = c.id
        LEFT JOIN (
          SELECT oi.productId, CAST(SUM(oi.quantity) AS INT) AS soldCount
          FROM OrderItems oi WITH (NOLOCK)
          INNER JOIN Orders o WITH (NOLOCK) ON oi.orderId = o.id
          WHERE o.status <> 'Cancelled'
          GROUP BY oi.productId
        ) s ON p.id = s.productId
        ORDER BY ISNULL(s.soldCount, 0) DESC, p.rating DESC, p.id ASC
      `;
      const result = await pool.request().query(query);
      if (result.recordset && result.recordset.length > 0) {
        const rawMapped: Product[] = result.recordset.map((r: any) => ({
          ...r,
          prepTime: r.prepTime || 15,
          branchId: r.branchId !== undefined && r.branchId !== null ? Number(r.branchId) : null,
          toppings: parseToppingsField(r.toppings),
          isAvailable: Boolean(r.isAvailable),
          soldCount: Number(r.soldCount) || 0,
          isFeatured: false,
        }));
        const ranked = applyRealSalesRanking(rawMapped);
        productsCache = { data: ranked, timestamp: now };
        return ranked;
      }
    }
  } catch (err) {
    console.error('Error querying products from cloud:', err);
  }

  // Fallback in-memory: tính lượt mua thật từ inMemoryOrders chưa hủy
  const memSoldMap = new Map<number, number>();
  for (const ord of inMemoryOrders) {
    if (ord.status === 'Cancelled' || !Array.isArray(ord.items)) continue;
    for (const it of ord.items) {
      if (it.productId) {
        memSoldMap.set(it.productId, (memSoldMap.get(it.productId) || 0) + (Number(it.quantity) || 0));
      }
    }
  }
  const rankedMem = applyRealSalesRanking(
    inMemoryProducts.map((p) => ({ ...p, soldCount: memSoldMap.get(p.id) || 0 }))
  );
  productsCache = { data: rankedMem, timestamp: now };
  return rankedMem;
}

/**
 * Lọc và phân trang danh sách món ăn theo chi nhánh, danh mục, trạng thái nổi bật hoặc từ khóa tìm kiếm.
 * Quy tắc chi nhánh: món có `branchId = null` phục vụ cho tất cả các chi nhánh.
 */
export async function getProducts(options?: {
  categoryId?: number;
  search?: string;
  isFeatured?: boolean;
  branchId?: number | 'all' | null;
  page?: number;
  limit?: number;
}): Promise<Product[]> {
  const allProducts = await getAllProductsCached();
  let result = [...allProducts];

  // Lọc theo chi nhánh: nếu chọn branchId cụ thể (1 hoặc 2), lấy các món của chi nhánh đó + món dùng chung toàn hệ thống (branchId === null)
  if (options?.branchId && options.branchId !== 'all') {
    const bId = Number(options.branchId);
    result = result.filter(p => p.branchId === null || p.branchId === undefined || p.branchId === bId);
  }

  if (options?.categoryId) {
    result = result.filter(p => p.categoryId === options.categoryId);
  }
  if (options?.isFeatured) {
    result = result.filter(p => p.isFeatured);
  }
  if (options?.search) {
    const q = options.search.toLowerCase();
    result = result.filter(p => p.name.toLowerCase().includes(q) || (p.description && p.description.toLowerCase().includes(q)));
  }

  const rawPage = options?.page;
  const page = typeof rawPage === 'number' && Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const rawLimit = options?.limit;
  const limit =
    typeof rawLimit === 'number' && Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(200, Math.floor(rawLimit))
      : 200;
  return result.slice((page - 1) * limit, page * limit);
}

/** Tìm thông tin chi tiết một món ăn theo ID từ danh sách cache. */
export async function getProductById(id: number): Promise<Product | null> {
  const all = await getAllProductsCached();
  return all.find((p) => p.id === id) || null;
}

/** Tìm thông tin chi tiết một món ăn theo đường dẫn slug từ danh sách cache. */
export async function getProductBySlug(slug: string): Promise<Product | null> {
  const all = await getAllProductsCached();
  const cached = all.find((p) => p.slug === slug);
  if (cached) return cached;
  return null;
}

/**
 * Thêm món ăn mới vào bảng Products và làm mới cache sản phẩm.
 */
export async function createProduct(data: Omit<Product, 'id'>): Promise<Product> {
  if (mustUseDatabase()) {
    return await withRequiredCloudPool(async (pool) => {
      const req = pool.request();
      req.input('catId', sql.Int, data.categoryId);
      req.input('name', sql.NVarChar(150), data.name);
      req.input('slug', sql.NVarChar(150), data.slug);
      req.input('desc', sql.NVarChar(sql.MAX), data.description || '');
      req.input('price', sql.Decimal(18, 0), data.price);
      req.input('img', sql.NVarChar(500), data.image);
      req.input('avail', sql.Bit, data.isAvailable ? 1 : 0);
      req.input('feat', sql.Bit, data.isFeatured ? 1 : 0);
      req.input('rat', sql.Decimal(3, 1), data.rating || 5.0);
      const topStr = data.toppings ? (typeof data.toppings === 'string' ? data.toppings : JSON.stringify(data.toppings)) : null;
      req.input('toppings', sql.NVarChar(sql.MAX), topStr);
      req.input('prepTime', sql.Int, data.prepTime ? Number(data.prepTime) : 15);
      req.input('branchId', sql.Int, data.branchId ? Number(data.branchId) : null);

      const res = await req.query(`
        INSERT INTO Products (categoryId, name, slug, description, price, image, isAvailable, isFeatured, rating, toppings, prepTime, branchId)
        OUTPUT INSERTED.id, INSERTED.categoryId, INSERTED.name, INSERTED.slug, INSERTED.description, 
               CAST(INSERTED.price AS INT) AS price, INSERTED.image, INSERTED.isAvailable, INSERTED.isFeatured, 
               CAST(INSERTED.rating AS FLOAT) AS rating, ISNULL(INSERTED.prepTime, 15) AS prepTime, INSERTED.toppings, INSERTED.branchId, INSERTED.createdAt
        VALUES (@catId, @name, @slug, @desc, @price, @img, @avail, @feat, @rat, @toppings, @prepTime, @branchId)
      `);
      if (!res.recordset || !res.recordset[0]) {
        throw new Error('Không thể tạo món ăn trong cơ sở dữ liệu');
      }
      invalidateProductsCache();
      const row = res.recordset[0];
      return {
        ...row,
        prepTime: row.prepTime || 15,
        branchId: row.branchId !== undefined && row.branchId !== null ? Number(row.branchId) : null,
        toppings: data.toppings || [],
        isAvailable: Boolean(row.isAvailable),
        isFeatured: Boolean(row.isFeatured),
      };
    });
  }

  invalidateProductsCache();
  const nextId = inMemoryProducts.reduce((m, p) => Math.max(m, p.id), 0) + 1;
  const newProduct: Product = {
    ...data,
    id: nextId,
    createdAt: new Date().toISOString(),
  };
  inMemoryProducts.push(newProduct);
  return newProduct;
}

/**
 * Cập nhật từng phần thông tin món ăn theo ID (chỉ cập nhật các trường được truyền vào)
 * và làm mới cache sản phẩm khi có thay đổi.
 */
export async function updateProduct(id: number, data: Partial<Product>): Promise<boolean> {
  if (mustUseDatabase()) {
    return await withRequiredCloudPool(async (pool) => {
      const req = pool.request();
      req.input('id', sql.Int, id);
      const setClauses: string[] = [];

      if (data.categoryId !== undefined) {
        req.input('catId', sql.Int, Number(data.categoryId));
        setClauses.push('categoryId = @catId');
      }
      if (data.name !== undefined) {
        req.input('name', sql.NVarChar(150), data.name);
        setClauses.push('name = @name');
      }
      if (data.slug !== undefined) {
        req.input('slug', sql.NVarChar(150), data.slug);
        setClauses.push('slug = @slug');
      }
      if (data.description !== undefined) {
        req.input('desc', sql.NVarChar(sql.MAX), data.description);
        setClauses.push('description = @desc');
      }
      if (data.price !== undefined) {
        req.input('price', sql.Decimal(18, 0), data.price);
        setClauses.push('price = @price');
      }
      if (data.image !== undefined) {
        req.input('image', sql.NVarChar(500), data.image);
        setClauses.push('image = @image');
      }
      if (data.isAvailable !== undefined) {
        req.input('avail', sql.Bit, data.isAvailable ? 1 : 0);
        setClauses.push('isAvailable = @avail');
      }
      if (data.isFeatured !== undefined) {
        req.input('feat', sql.Bit, data.isFeatured ? 1 : 0);
        setClauses.push('isFeatured = @feat');
      }
      if (data.prepTime !== undefined) {
        req.input('prepTime', sql.Int, Number(data.prepTime));
        setClauses.push('prepTime = @prepTime');
      }
      if (data.branchId !== undefined) {
        req.input('branchId', sql.Int, data.branchId ? Number(data.branchId) : null);
        setClauses.push('branchId = @branchId');
      }
      if (data.toppings !== undefined) {
        const topStr = typeof data.toppings === 'string' ? data.toppings : JSON.stringify(data.toppings);
        req.input('toppings', sql.NVarChar(sql.MAX), topStr);
        setClauses.push('toppings = @toppings');
      }

      if (setClauses.length === 0) {
        return false;
      }

      const res = await req.query(`UPDATE Products SET ${setClauses.join(', ')} WHERE id = @id`);
      const updated = (res.rowsAffected?.[0] || 0) > 0;
      if (updated) {
        invalidateProductsCache();
        const idx = inMemoryProducts.findIndex((p) => p.id === id);
        if (idx !== -1) {
          inMemoryProducts[idx] = { ...inMemoryProducts[idx], ...data };
        }
      }
      return updated;
    });
  }

  const idx = inMemoryProducts.findIndex((p) => p.id === id);
  if (idx === -1) return false;
  const hasFields =
    data.categoryId !== undefined ||
    data.name !== undefined ||
    data.slug !== undefined ||
    data.description !== undefined ||
    data.price !== undefined ||
    data.image !== undefined ||
    data.isAvailable !== undefined ||
    data.isFeatured !== undefined ||
    data.prepTime !== undefined ||
    data.branchId !== undefined ||
    data.toppings !== undefined;
  if (!hasFields) return false;

  inMemoryProducts[idx] = { ...inMemoryProducts[idx], ...data };
  invalidateProductsCache();
  return true;
}

/**
 * Xóa món ăn theo ID khỏi bảng Products và làm mới cache sản phẩm.
 */
export async function deleteProduct(id: number): Promise<boolean> {
  if (mustUseDatabase()) {
    return await withRequiredCloudPool(async (pool) => {
      const req = pool.request();
      req.input('id', sql.Int, id);
      const res = await req.query('DELETE FROM Products WHERE id = @id');
      const deleted = (res.rowsAffected?.[0] || 0) > 0;
      if (deleted) {
        invalidateProductsCache();
        inMemoryProducts = inMemoryProducts.filter((p) => p.id !== id);
      }
      return deleted;
    });
  }

  const exists = inMemoryProducts.some((p) => p.id === id);
  if (!exists) return false;
  inMemoryProducts = inMemoryProducts.filter((p) => p.id !== id);
  invalidateProductsCache();
  return true;
}

/**
 * Tạo đơn hàng mới trong một transaction nguyên tử (atomic):
 * - Chuẩn hóa chi nhánh, khóa dòng tài khoản Users để trừ tiền ví ảo (nếu dùng ví).
 * - Kiểm tra điều kiện & khóa dòng mã giảm giá (hiệu lực, lượt dùng, dùng 1 lần, khách mới) rồi tăng `usedCount`.
 * - Lưu bản ghi vào `Orders`, chèn chi tiết món vào `OrderItems`.
 * - Nếu là đơn nhóm (`groupCode`), chuyển trạng thái phòng sang `completed` và gắn `orderCode`.
 * - Tự động rollback nếu bất kỳ bước nào thất bại và ném lỗi `OrderValidationError` / `OrderConflictError`.
 */
export async function createOrder(data: {
  orderCode: string;
  userId?: number | null;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  notes?: string;
  totalAmount: number;
  shippingFee?: number;
  discountAmount?: number;
  couponCode?: string | null;
  freeshipCouponCode?: string | null;
  groupCode?: string | null;
  paymentMethod?: 'Sepay' | 'COD' | 'Wallet';
  paymentStatus?: 'Unpaid' | 'Paid';
  walletAmountUsed?: number;
  branchId?: number;
  branchName?: string;
  orderType?: 'online' | 'dinein';
  tableId?: number | null;
  tableName?: string | null;
  items: {
    productId: number;
    productName: string;
    price: number;
    quantity: number;
    toppings?: string | null;
    note?: string | null;
  }[];
}): Promise<Order> {
  const chosenBranchId = normalizeBranchId(data.branchId);
  const chosenBranchName = getBranchById(chosenBranchId).name;

  const newOrder: Order = {
    id: inMemoryOrders.length + 1,
    orderCode: data.orderCode,
    userId: data.userId || null,
    customerName: data.customerName,
    customerPhone: data.customerPhone,
    deliveryAddress: data.deliveryAddress,
    notes: data.notes || '',
    totalAmount: data.totalAmount,
    shippingFee: data.shippingFee !== undefined ? data.shippingFee : 0,
    discountAmount: data.discountAmount || 0,
    couponCode: data.couponCode || null,
    freeshipCouponCode: data.freeshipCouponCode || null,
    groupCode: data.groupCode || null,
    status: 'Pending',
    paymentMethod: data.paymentMethod || 'Sepay',
    paymentStatus: data.paymentStatus || 'Unpaid',
    walletAmountUsed: data.walletAmountUsed || 0,
    refundStatus: 'None',
    cancelReason: null,
    branchId: chosenBranchId,
    branchName: chosenBranchName,
    orderType: data.orderType || 'online',
    tableId: data.tableId || null,
    tableName: data.tableName || null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    items: data.items.map(item => ({
      ...item,
      total: item.price * item.quantity
    }))
  };

  // Gom danh sách mã giảm giá duy nhất (mã giảm món + mã freeship) để kiểm tra và trừ lượt trong transaction
  const uniqueCoupons = Array.from(
    new Set(
      [data.couponCode, data.freeshipCouponCode]
        .filter((c): c is string => Boolean(c && c.trim()))
        .map((c) => c.trim().toUpperCase())
    )
  );

  if (mustUseDatabase()) {
    return await withRequiredCloudPool(async (pool) => {
      await ensureDineInAndLogSchema();
      if (data.groupCode) {
        await ensureGroupSchema(pool);
      }
      const transaction = new sql.Transaction(pool);
      await transaction.begin();
      try {
        // Khóa bản ghi người dùng để đảm bảo trừ ví và kiểm tra mã 1 lần không bị race condition
        if (data.userId) {
          const lockUserReq = new sql.Request(transaction);
          lockUserReq.input('userId', sql.Int, data.userId);
          await lockUserReq.query(`SELECT id FROM Users WITH (UPDLOCK, HOLDLOCK) WHERE id = @userId`);
        }

        // Trừ số dư ví ảo nếu khách có sử dụng tiền ví
        if (data.walletAmountUsed && data.walletAmountUsed > 0 && data.userId) {
          const wReq = new sql.Request(transaction);
          wReq.input('userId', sql.Int, data.userId);
          wReq.input('amount', sql.Decimal(18, 0), data.walletAmountUsed);
          const wRes = await wReq.query(`
            UPDATE Users SET walletBalance = walletBalance - @amount 
            OUTPUT INSERTED.walletBalance
            WHERE id = @userId AND walletBalance >= @amount
          `);
          if (!wRes.recordset || wRes.recordset.length === 0) {
            throw new OrderConflictError('Số dư ví không đủ để hoàn tất thanh toán đơn hàng');
          }
        }

        // Kiểm tra tính hợp lệ và tăng lượt sử dụng cho từng mã coupon áp dụng
        for (const couponCode of uniqueCoupons) {
          const cLookup = new sql.Request(transaction);
          cLookup.input('couponCode', sql.NVarChar(50), couponCode);
          const cLookupRes = await cLookup.query(`
            SELECT TOP 1 code, isOneTimeUse, forNewUserOnly, usageLimit, ISNULL(usedCount, 0) AS usedCount, isActive
            FROM Coupons WITH (UPDLOCK, HOLDLOCK)
            WHERE UPPER(code) = UPPER(@couponCode)
          `);
          const cRow = cLookupRes.recordset?.[0];
          if (!cRow) {
            throw new OrderValidationError(`Mã giảm giá "${couponCode}" không tồn tại hoặc đã hết hiệu lực`);
          }
          if (cRow.isActive === false || cRow.isActive === 0) {
            throw new OrderConflictError(`Mã giảm giá "${cRow.code}" đang tạm dừng áp dụng`);
          }
          if (cRow.usageLimit !== null && cRow.usageLimit !== undefined && Number(cRow.usedCount) >= Number(cRow.usageLimit)) {
            throw new OrderConflictError(`Mã giảm giá "${cRow.code}" đã hết lượt sử dụng`);
          }

          if (cRow.isOneTimeUse && data.userId) {
            const oneTimeReq = new sql.Request(transaction);
            oneTimeReq.input('userId', sql.Int, data.userId);
            oneTimeReq.input('code', sql.NVarChar(50), cRow.code);
            const oneTimeRes = await oneTimeReq.query(`
              SELECT TOP 1 1 AS used
              FROM Orders WITH (UPDLOCK, HOLDLOCK)
              WHERE userId = @userId
                AND status <> 'Cancelled'
                AND (
                  UPPER(ISNULL(couponCode, '')) = UPPER(@code)
                  OR UPPER(ISNULL(freeshipCouponCode, '')) = UPPER(@code)
                )
            `);
            if (oneTimeRes.recordset && oneTimeRes.recordset.length > 0) {
              throw new OrderConflictError(`Mã "${cRow.code}" chỉ được sử dụng 1 lần cho mỗi tài khoản`);
            }
          }

          if (cRow.forNewUserOnly && data.userId) {
            const newUserReq = new sql.Request(transaction);
            newUserReq.input('userId', sql.Int, data.userId);
            newUserReq.input('code', sql.NVarChar(50), cRow.code);
            const newUserRes = await newUserReq.query(`
              SELECT TOP 1 1 AS used
              FROM Orders WITH (UPDLOCK, HOLDLOCK)
              WHERE userId = @userId
                AND status <> 'Cancelled'
                AND (
                  (paymentStatus = 'Paid' AND (paymentMethod = 'Sepay' OR UPPER(ISNULL(couponCode, '')) = 'VIETQR20'))
                  OR UPPER(ISNULL(couponCode, '')) = UPPER(@code)
                  OR UPPER(ISNULL(freeshipCouponCode, '')) = UPPER(@code)
                )
            `);
            if (newUserRes.recordset && newUserRes.recordset.length > 0) {
              throw new OrderConflictError(`Mã "${cRow.code}" chỉ áp dụng cho đơn hàng đầu tiên của khách hàng mới`);
            }
          }

          const couponReq = new sql.Request(transaction);
          couponReq.input('couponCode', sql.NVarChar(50), cRow.code);
          const couponRes = await couponReq.query(`
            UPDATE Coupons SET usedCount = ISNULL(usedCount, 0) + 1
            WHERE UPPER(code) = UPPER(@couponCode)
              AND (usageLimit IS NULL OR ISNULL(usedCount, 0) < usageLimit)
              AND (isActive = 1 OR isActive IS NULL)
          `);
          if ((couponRes.rowsAffected?.[0] || 0) !== 1) {
            throw new OrderConflictError(`Mã giảm giá "${cRow.code}" đã hết lượt sử dụng hoặc không khả dụng`);
          }
        }

        const req = new sql.Request(transaction);
        req.input('code', sql.NVarChar(50), data.orderCode);
        req.input('userId', sql.Int, data.userId || null);
        req.input('name', sql.NVarChar(100), data.customerName);
        req.input('phone', sql.NVarChar(20), data.customerPhone);
        req.input('address', sql.NVarChar(255), data.deliveryAddress);
        req.input('notes', sql.NVarChar(500), data.notes || '');
        req.input('amount', sql.Decimal(18, 0), data.totalAmount);
        req.input('shippingFee', sql.Decimal(18, 0), data.shippingFee || 0);
        req.input('discount', sql.Decimal(18, 2), data.discountAmount || 0);
        req.input('coupon', sql.NVarChar(50), data.couponCode || null);
        req.input('freeshipCoupon', sql.NVarChar(50), data.freeshipCouponCode || null);
        req.input('groupCode', sql.NVarChar(50), data.groupCode || null);
        req.input('method', sql.NVarChar(50), data.paymentMethod || 'Sepay');
        req.input('payStatus', sql.NVarChar(50), data.paymentStatus || 'Unpaid');
        req.input('walletAmount', sql.Decimal(18, 0), data.walletAmountUsed || 0);
        req.input('branchId', sql.Int, chosenBranchId);
        req.input('branchName', sql.NVarChar(150), chosenBranchName);
        req.input('orderType', sql.NVarChar(20), data.orderType || 'online');
        req.input('tableId', sql.Int, data.tableId || null);
        req.input('tableName', sql.NVarChar(100), data.tableName || null);

        const orderRes = await req.query(`
          INSERT INTO Orders (orderCode, userId, customerName, customerPhone, deliveryAddress, notes, totalAmount, shippingFee, discountAmount, couponCode, freeshipCouponCode, groupCode, status, paymentMethod, paymentStatus, walletAmountUsed, branchId, branchName, orderType, tableId, tableName)
          OUTPUT INSERTED.id
          VALUES (@code, @userId, @name, @phone, @address, @notes, @amount, @shippingFee, @discount, @coupon, @freeshipCoupon, @groupCode, 'Pending', @method, @payStatus, @walletAmount, @branchId, @branchName, @orderType, @tableId, @tableName)
        `);

        if (data.groupCode) {
          const groupReq = new sql.Request(transaction);
          groupReq.input('groupCode', sql.NVarChar(50), data.groupCode);
          groupReq.input('orderCode', sql.NVarChar(50), data.orderCode);
          const groupRes = await groupReq.query(`
            UPDATE GroupOrders SET status = 'completed', orderCode = @orderCode, updatedAt = GETDATE()
            WHERE code = @groupCode AND status = 'locked' AND orderCode IS NULL
          `);
          if ((groupRes.rowsAffected?.[0] || 0) !== 1) {
            throw new OrderConflictError('Đơn nhóm đã được hoàn tất thanh toán hoặc chưa khóa phòng');
          }
        }

        const orderId = orderRes.recordset[0]?.id;
        if (orderId) {
          newOrder.id = orderId;
          for (const it of data.items) {
            const itemReq = new sql.Request(transaction);
            itemReq.input('orderId', sql.Int, orderId);
            itemReq.input('prodId', sql.Int, it.productId);
            itemReq.input('prodName', sql.NVarChar(150), it.productName);
            itemReq.input('price', sql.Decimal(18, 0), it.price);
            itemReq.input('qty', sql.Int, it.quantity);
            itemReq.input('total', sql.Decimal(18, 0), it.price * it.quantity);
            itemReq.input('note', sql.NVarChar(500), it.note || null);
            itemReq.input('toppings', sql.NVarChar(1000), it.toppings || null);

            await itemReq.query(`
              INSERT INTO OrderItems (orderId, productId, productName, price, quantity, total, note, toppings)
              VALUES (@orderId, @prodId, @prodName, @price, @qty, @total, @note, @toppings)
            `);
          }
        }
        await transaction.commit();
        invalidateProductsCache();
        inMemoryOrders.unshift(newOrder);

        if (data.groupCode) {
          const grp = inMemoryGroupOrders.find((g) => g.code === data.groupCode);
          if (grp) {
            grp.status = 'completed';
            grp.orderCode = data.orderCode;
            grp.updatedAt = new Date().toISOString();
          }
        }

        if (data.walletAmountUsed && data.walletAmountUsed > 0 && data.userId) {
          const u = inMemoryUsers.find((u) => u.id === data.userId);
          if (u && (u.walletBalance || 0) >= data.walletAmountUsed) {
            u.walletBalance = (u.walletBalance || 0) - data.walletAmountUsed;
          }
        }
        return newOrder;
      } catch (err) {
        try {
          await transaction.rollback();
        } catch {
          // Bỏ qua lỗi rollback nếu transaction đã bị hủy trước đó
        }
        console.error('Error inserting order in cloud, transaction rolled back:', err);
        throw err;
      }
    });
  }

  // Kiểm tra và cập nhật dữ liệu trong bộ nhớ (chế độ dev không có SQL Server)
  if (data.walletAmountUsed && data.walletAmountUsed > 0 && data.userId) {
    const u = inMemoryUsers.find((user) => user.id === data.userId);
    if (!u || (u.walletBalance || 0) < data.walletAmountUsed) {
      throw new OrderConflictError('Số dư ví không đủ để hoàn tất thanh toán đơn hàng');
    }
  }
  for (const code of uniqueCoupons) {
    const alreadyUsed = inMemoryOrders.some(
      (o) =>
        o.userId === data.userId &&
        o.status !== 'Cancelled' &&
        (String(o.couponCode || '').toUpperCase() === code ||
          String(o.freeshipCouponCode || '').toUpperCase() === code)
    );
    if (alreadyUsed && data.userId) {
      // Bảo vệ trường hợp mã dành riêng cho khách hàng mới trong chế độ in-memory
      if (code === 'VIETQR20') {
        throw new OrderConflictError(`Mã "${code}" chỉ áp dụng cho đơn hàng đầu tiên của khách hàng mới`);
      }
    }
  }
  if (data.groupCode) {
    const grp = inMemoryGroupOrders.find((g) => g.code === data.groupCode);
    if (!grp || grp.status !== 'locked' || grp.orderCode) {
      throw new OrderConflictError('Đơn nhóm đã được hoàn tất thanh toán hoặc chưa khóa phòng');
    }
    grp.status = 'completed';
    grp.orderCode = data.orderCode;
    grp.updatedAt = new Date().toISOString();
  }
  if (data.walletAmountUsed && data.walletAmountUsed > 0 && data.userId) {
    const u = inMemoryUsers.find((user) => user.id === data.userId);
    if (u) u.walletBalance = (u.walletBalance || 0) - data.walletAmountUsed;
  }
  inMemoryOrders.unshift(newOrder);
  return newOrder;
}

/**
 * Lấy chi tiết đơn hàng (kèm danh sách món `items`) theo mã đơn `orderCode`.
 * Tự động chuẩn hóa ký tự `#` ở đầu mã đơn nếu có.
 */
export async function getOrderByCode(code: string): Promise<Order | null> {
  const cleanCode = code.trim().replace(/^#+/, '');
  if (mustUseDatabase()) {
    return await withRequiredCloudPool(async (pool) => {
      await ensureDineInAndLogSchema();
      const req = pool.request();
      req.input('code', sql.NVarChar(50), cleanCode);
      const res = await req.query(`
        SELECT o.id, o.orderCode, o.userId, o.customerName, o.customerPhone, o.deliveryAddress, 
               o.notes, CAST(o.totalAmount AS BIGINT) AS totalAmount, 
               CAST(ISNULL(o.shippingFee, 0) AS BIGINT) AS shippingFee,
               CAST(ISNULL(o.discountAmount, 0) AS BIGINT) AS discountAmount, o.couponCode, o.freeshipCouponCode,
               o.status, o.paymentMethod, o.paymentStatus,
               o.cancelReason, CAST(ISNULL(o.walletAmountUsed, 0) AS BIGINT) AS walletAmountUsed,
               ISNULL(o.refundStatus, 'None') AS refundStatus,
               o.groupCode,
               ISNULL(o.branchId, 1) AS branchId,
               ISNULL(o.branchName, N'NooNee - Cơ sở 120 Yên Lãng') AS branchName,
               ISNULL(o.orderType, 'online') AS orderType,
               o.tableId,
               o.tableName,
               o.createdAt, o.updatedAt
        FROM Orders o
        WHERE o.orderCode = @code
      `);
      if (res.recordset && res.recordset[0]) {
        const order = res.recordset[0];
        const itemsReq = pool.request();
        itemsReq.input('orderId', sql.Int, order.id);
        const itemsRes = await itemsReq.query(`
          SELECT oi.id, oi.orderId, oi.productId, oi.productName, CAST(oi.price AS INT) AS price, 
                 oi.quantity, CAST(oi.total AS INT) AS total, oi.note, oi.toppings
          FROM OrderItems oi
          WHERE oi.orderId = @orderId
        `);
        order.items = itemsRes.recordset || [];
        return order;
      }
      return null;
    });
  }
  return inMemoryOrders.find((o) => o.orderCode === cleanCode) || null;
}

/**
 * Lấy danh sách đơn hàng có lọc theo trạng thái, tìm kiếm, người dùng (bao gồm cả đơn nhóm đã tham gia),
 * chi nhánh, hình thức đặt (`online`/`dinein`) và phân trang; tùy chọn lấy kèm danh sách món (`includeItems`).
 */
export async function getOrders(filter?: {
  status?: string;
  search?: string;
  userId?: number;
  branchId?: number | 'all';
  orderType?: 'online' | 'dinein' | 'all';
  includeItems?: boolean;
  page?: number;
  limit?: number;
}): Promise<Order[]> {
  const cleanSearch = (filter?.search || '').trim().replace(/^#+/, '');
  const rawPage = filter?.page;
  const page = typeof rawPage === 'number' && Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const rawLimit = filter?.limit;
  const limit =
    typeof rawLimit === 'number' && Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(200, Math.floor(rawLimit))
      : 50;
  const offset = (page - 1) * limit;

  if (mustUseDatabase()) {
    return await withRequiredCloudPool(async (pool) => {
      await ensureDineInAndLogSchema();
      let query = `
        SELECT o.id, o.orderCode, o.userId, o.customerName, o.customerPhone, o.deliveryAddress, 
               o.notes, CAST(o.totalAmount AS BIGINT) AS totalAmount,
               CAST(ISNULL(o.shippingFee, 0) AS BIGINT) AS shippingFee,
               CAST(ISNULL(o.discountAmount, 0) AS BIGINT) AS discountAmount, o.couponCode, o.freeshipCouponCode,
               o.status, o.paymentMethod, o.paymentStatus,
               o.cancelReason, CAST(ISNULL(o.walletAmountUsed, 0) AS BIGINT) AS walletAmountUsed,
               ISNULL(o.refundStatus, 'None') AS refundStatus,
               o.groupCode,
               ISNULL(o.branchId, 1) AS branchId,
               ISNULL(o.branchName, N'NooNee - Cơ sở 120 Yên Lãng') AS branchName,
               ISNULL(o.orderType, 'online') AS orderType,
               o.tableId,
               o.tableName,
               o.createdAt, o.updatedAt
        FROM Orders o
        WHERE 1=1
      `;
      const req = pool.request();
      if (filter?.userId) {
        req.input('userId', sql.Int, filter.userId);
        query += ` AND (
          o.userId = @userId 
          OR (o.groupCode IS NOT NULL AND o.groupCode IN (
            SELECT code FROM GroupOrders 
            WHERE membersData LIKE '%"userId":' + CAST(@userId AS NVARCHAR) + '[^0-9]%'
          ))
        )`;
      }
      if (filter?.status && filter.status !== 'all') {
        req.input('status', sql.NVarChar(50), filter.status);
        query += ` AND o.status = @status`;
      }
      if (filter?.orderType && filter.orderType !== 'all') {
        req.input('orderType', sql.NVarChar(20), filter.orderType);
        query += ` AND ISNULL(o.orderType, 'online') = @orderType`;
      }
      if (filter?.branchId && filter.branchId !== 'all') {
        req.input('branchId', sql.Int, Number(filter.branchId));
        if (Number(filter.branchId) === 1) {
          query += ` AND (o.branchId = 1 OR o.branchId IS NULL)`;
        } else {
          query += ` AND o.branchId = @branchId`;
        }
      }
      if (cleanSearch) {
        req.input('search', sql.NVarChar(100), `%${cleanSearch}%`);
        query += ` AND (o.orderCode LIKE @search OR o.customerName LIKE @search OR o.customerPhone LIKE @search OR o.tableName LIKE @search)`;
      }
      query += ` ORDER BY o.id DESC`;

      req.input('offset', sql.Int, offset);
      req.input('limit', sql.Int, limit);
      query += ` OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`;

      const result = await req.query(query);
      const orders: Order[] = result.recordset || [];
      if (filter?.includeItems && orders.length > 0) {
        const ids = orders.map((o) => Number(o.id)).filter((n) => Number.isInteger(n) && n > 0);
        if (ids.length > 0) {
          const itemsRes = await pool.request().query(`
            SELECT id, orderId, productId, productName, CAST(price AS INT) AS price,
                   quantity, CAST(total AS INT) AS total, note, toppings
            FROM OrderItems
            WHERE orderId IN (${ids.join(',')})
          `);
          const byOrder = new Map<number, any[]>();
          for (const it of itemsRes.recordset || []) {
            const arr = byOrder.get(it.orderId) || [];
            arr.push(it);
            byOrder.set(it.orderId, arr);
          }
          for (const o of orders) {
            o.items = byOrder.get(o.id) || [];
          }
        }
      }
      return orders;
    });
  }

  let res = [...inMemoryOrders];
  if (filter?.userId) {
    res = res.filter(o => {
      if (o.userId === filter.userId) return true;
      if (o.groupCode) {
        const grp = inMemoryGroupOrders.find(g => g.code === o.groupCode);
        if (grp && grp.members?.some(m => m.userId === filter.userId)) {
          return true;
        }
      }
      return false;
    });
  }
  if (filter?.status && filter.status !== 'all') {
    res = res.filter(o => o.status === filter.status);
  }
  if (filter?.orderType && filter.orderType !== 'all') {
    res = res.filter(o => (o.orderType || 'online') === filter.orderType);
  }
  if (filter?.branchId && filter.branchId !== 'all') {
    res = res.filter(o => (o.branchId || 1) === Number(filter.branchId));
  }
  if (cleanSearch) {
    const s = cleanSearch.toLowerCase();
    res = res.filter(o =>
      o.orderCode.toLowerCase().includes(s) ||
      o.customerName.toLowerCase().includes(s) ||
      o.customerPhone.includes(s) ||
      (o.tableName || '').toLowerCase().includes(s)
    );
  }
  return res.slice(offset, offset + limit);
}

/**
 * Kiểm tra người dùng đã từng thanh toán thành công đơn đầu tiên qua VietQR (Sepay) hoặc dùng mã `VIETQR20` hay chưa
 * (dùng để giới hạn ưu đãi dành riêng cho đơn VietQR đầu tiên của khách mới).
 */
export async function hasUserPaidFirstVietqr(userId: number): Promise<boolean> {
  if (!userId) return false;
  try {
    const pool = await getCloudPool();
    if (pool) {
      const req = pool.request();
      req.input('userId', sql.Int, userId);
      const res = await req.query(`
        SELECT TOP 1 id FROM Orders
        WHERE userId = @userId
          AND paymentStatus = 'Paid'
          AND status != 'Cancelled'
          AND (paymentMethod = 'Sepay' OR couponCode = 'VIETQR20')
      `);
      return Boolean(res.recordset && res.recordset.length > 0);
    }
  } catch (err) {
    console.error('Error checking user paid VietQR status in cloud:', err);
  }
  return inMemoryOrders.some(
    (o) => o.userId === userId && o.status !== 'Cancelled' && o.paymentStatus === 'Paid' && (o.paymentMethod === 'Sepay' || o.couponCode === 'VIETQR20')
  );
}

/**
 * Kiểm tra người dùng đã từng sử dụng mã giảm giá (hoặc mã freeship) này ở một đơn chưa bị hủy hay chưa.
 */
export async function hasUserUsedCoupon(userId: number, couponCode: string): Promise<boolean> {
  const cleanCode = (couponCode || '').trim().toUpperCase();
  if (!userId || !cleanCode) return false;
  try {
    const pool = await getCloudPool();
    if (pool) {
      await ensureDineInAndLogSchema();
      const req = pool.request();
      req.input('userId', sql.Int, userId);
      req.input('code', sql.NVarChar(50), cleanCode);
      const res = await req.query(`
        SELECT TOP 1 1 AS used
        FROM Orders
        WHERE userId = @userId
          AND status <> 'Cancelled'
          AND (
            UPPER(ISNULL(couponCode, '')) = UPPER(@code)
            OR UPPER(ISNULL(freeshipCouponCode, '')) = UPPER(@code)
          )
      `);
      return Boolean(res.recordset && res.recordset.length > 0);
    }
  } catch (err) {
    console.error('Error checking coupon usage for user:', err);
  }
  return inMemoryOrders.some(
    (o: any) =>
      o.userId === userId &&
      o.status !== 'Cancelled' &&
      (String(o.couponCode || '').toUpperCase() === cleanCode ||
        String(o.freeshipCouponCode || '').toUpperCase() === cleanCode)
  );
}

/**
 * Đếm số đơn ăn tại bàn (`dinein`) đang chờ xử lý (`Pending`) và chưa thanh toán (`Unpaid`) của một bàn cụ thể
 * nhằm chống spam tạo nhiều đơn chưa thanh toán liên tiếp từ QR tại bàn.
 */
export async function countPendingUnpaidDineInOrdersForTable(tableId: number): Promise<number> {
  if (!tableId) return 0;
  try {
    const pool = await getCloudPool();
    if (pool) {
      await ensureDineInAndLogSchema();
      const req = pool.request();
      req.input('tableId', sql.Int, tableId);
      const res = await req.query(`
        SELECT COUNT(*) AS cnt
        FROM Orders
        WHERE tableId = @tableId
          AND ISNULL(orderType, 'online') = 'dinein'
          AND status = 'Pending'
          AND paymentStatus = 'Unpaid'
      `);
      return Number(res.recordset?.[0]?.cnt || 0);
    }
  } catch (err) {
    console.error('Error counting pending dine-in orders for table:', err);
  }
  return inMemoryOrders.filter(
    (o) =>
      o.tableId === tableId &&
      o.orderType === 'dinein' &&
      o.status === 'Pending' &&
      o.paymentStatus === 'Unpaid'
  ).length;
}

/**
 * Cập nhật trạng thái đơn hàng (`status`), trạng thái thanh toán (`paymentStatus`) hoặc lý do hủy (`cancelReason`).
 * Quy tắc nghiệp vụ: Không cho phép cập nhật đơn đã ở trạng thái `Completed`, và không đánh dấu `Paid` cho đơn đã `Cancelled`.
 */
export async function updateOrderStatus(
  orderCode: string,
  status?: string,
  paymentStatus?: string,
  cancelReason?: string
): Promise<boolean> {
  const cleanCode = orderCode.trim().replace(/^#+/, '');
  const cleanStatus = typeof status === 'string' && status.trim() !== '' ? status.trim() : undefined;
  const cleanPayStatus = typeof paymentStatus === 'string' && paymentStatus.trim() !== '' ? paymentStatus.trim() : undefined;
  if (!cleanStatus && !cleanPayStatus && cancelReason === undefined) {
    return false;
  }

  const o = inMemoryOrders.find((ord) => ord.orderCode === cleanCode);
  const updateLocal = () => {
    if (o) {
      if (cleanStatus) o.status = cleanStatus as any;
      if (cleanPayStatus) o.paymentStatus = cleanPayStatus as any;
      if (cancelReason !== undefined) o.cancelReason = cancelReason;
      o.updatedAt = new Date().toISOString();
    }
  };

  if (mustUseDatabase()) {
    return await withRequiredCloudPool(async (pool) => {
      const req = pool.request();
      req.input('code', sql.NVarChar(50), cleanCode);

      const setClauses: string[] = ['updatedAt = GETDATE()'];
      if (cleanStatus) {
        req.input('status', sql.NVarChar(50), cleanStatus);
        setClauses.push('status = @status');
      }
      if (cleanPayStatus) {
        req.input('payStatus', sql.NVarChar(50), cleanPayStatus);
        setClauses.push('paymentStatus = @payStatus');
      }
      if (cancelReason !== undefined) {
        req.input('cancelReason', sql.NVarChar(500), cancelReason);
        setClauses.push('cancelReason = @cancelReason');
      }

      let sqlQuery = `UPDATE Orders SET ${setClauses.join(', ')} WHERE orderCode = @code AND status <> 'Completed'`;
      if (cleanPayStatus === 'Paid') sqlQuery += ` AND status <> 'Cancelled'`;

      const result = await req.query(sqlQuery);
      const updated = (result.rowsAffected?.[0] || 0) > 0;
      if (updated) {
        updateLocal();
        invalidateProductsCache();
      }
      return updated;
    });
  }

  if (o) {
    if (isOrderLocked(o.status)) return false;
    updateLocal();
    return true;
  }
  return false;
}

/**
 * Đánh dấu nguyên tử (atomic) trạng thái thanh toán của đơn hàng thành `Paid`
 * mà không ghi đè hay ảnh hưởng tới các chuyển đổi `Orders.status` đang diễn ra đồng thời.
 */
export async function markOrderPaid(orderCode: string): Promise<boolean> {
  const cleanCode = orderCode.trim().replace(/^#+/, '');
  const o = inMemoryOrders.find((ord) => ord.orderCode === cleanCode);

  if (mustUseDatabase()) {
    return await withRequiredCloudPool(async (pool) => {
      const req = pool.request();
      req.input('code', sql.NVarChar(50), cleanCode);
      const result = await req.query(`
        UPDATE Orders
        SET paymentStatus = 'Paid', updatedAt = GETDATE()
        WHERE orderCode = @code AND status <> 'Cancelled'
      `);
      const updated = (result.rowsAffected?.[0] || 0) > 0;
      if (updated && o) {
        o.paymentStatus = 'Paid';
        o.updatedAt = new Date().toISOString();
      }
      return updated;
    });
  }

  if (o && o.status !== 'Cancelled') {
    o.paymentStatus = 'Paid';
    o.updatedAt = new Date().toISOString();
    return true;
  }
  return false;
}

// ==========================================
// VÍ ẢO NGƯỜI DÙNG & HỦY ĐƠN / HOÀN TIỀN
// ==========================================

/**
 * Lấy số dư ví ảo hiện tại (`walletBalance`) của người dùng theo `userId`.
 */
export async function getUserWalletBalance(userId: number): Promise<number> {
  try {
    const pool = await getCloudPool();
    if (pool) {
      const req = pool.request();
      req.input('userId', sql.Int, userId);
      const res = await req.query(`SELECT CAST(ISNULL(walletBalance, 0) AS BIGINT) AS walletBalance FROM Users WHERE id = @userId`);
      if (res.recordset && res.recordset[0]) {
        return Number(res.recordset[0].walletBalance) || 0;
      }
    }
  } catch (err) {
    console.error('Error fetching user wallet from cloud:', err);
  }
  const u = inMemoryUsers.find(user => user.id === userId);
  return u?.walletBalance || 0;
}

/**
 * Cộng hoàn tiền vào ví ảo của người dùng (dùng khi hủy đơn đã thanh toán hoặc hoàn tiền thủ công).
 */
export async function refundToUserWallet(userId: number, amount: number): Promise<boolean> {
  if (amount <= 0) return true;
  try {
    const pool = await getCloudPool();
    if (pool) {
      const req = pool.request();
      req.input('userId', sql.Int, userId);
      req.input('amount', sql.Decimal(18, 0), amount);
      const res = await req.query(`
        UPDATE Users
        SET walletBalance = ISNULL(walletBalance, 0) + @amount
        OUTPUT INSERTED.walletBalance
        WHERE id = @userId
      `);
      if (res.recordset && res.recordset.length > 0) {
        const inMem = inMemoryUsers.find(u => u.id === userId);
        if (inMem) inMem.walletBalance = Number(res.recordset[0].walletBalance);
        return true;
      }
    }
  } catch (err) {
    console.error('Error refunding user wallet in cloud:', err);
  }
  const u = inMemoryUsers.find(user => user.id === userId);
  if (u) {
    u.walletBalance = (u.walletBalance || 0) + amount;
    return true;
  }
  return false;
}

/**
 * Hủy đơn hàng trong một transaction nguyên tử (atomic):
 * - Quy tắc phân quyền hủy: Khách hàng chỉ được hủy khi đơn đang ở trạng thái `Pending`;
 *   Bếp/Admin (`allowProcessingCancel = true`) được hủy cả `Pending` và `Processing`.
 * - Tự động hoàn trả vào ví ảo phần tiền đã thanh toán (`totalAmount` nếu `Paid`) + `walletAmountUsed`.
 * - Tự động hoàn lại lượt sử dụng (`usedCount - 1`) cho mã giảm giá/freeship đã áp dụng.
 */
export async function cancelOrder(orderCode: string, cancelReason: string, allowProcessingCancel: boolean = false): Promise<{
  success: boolean;
  message: string;
  refundedAmount?: number;
}> {
  const cleanCode = orderCode.trim().replace(/^#+/, '');
  const order = await getOrderByCode(cleanCode);
  if (!order) {
    return { success: false, message: 'Đơn hàng không tồn tại' };
  }

  if (order.status === 'Cancelled') {
    return { success: false, message: 'Đơn hàng này đã bị hủy trước đó' };
  }

  // Quy tắc nghiệp vụ: Khách chỉ hủy khi Pending; Bếp/Admin hủy được cả Pending và Processing
  if (!allowProcessingCancel && order.status !== 'Pending') {
    return { success: false, message: 'Đơn hàng đã được xác nhận vào bếp, không thể hủy!' };
  }
  if (allowProcessingCancel && order.status !== 'Pending' && order.status !== 'Processing') {
    return { success: false, message: 'Đơn hàng đang giao hoặc đã hoàn thành, không thể hủy!' };
  }

  // Chốt hủy đơn, hoàn tiền vào ví ảo và khôi phục lượt dùng coupon trong cùng 1 transaction.
  if (mustUseDatabase()) {
    return await withRequiredCloudPool(async (pool) => {
      await ensureDineInAndLogSchema();
      const tx = new sql.Transaction(pool);
      await tx.begin();
      try {
        const req = new sql.Request(tx);
        req.input('code', sql.NVarChar(50), cleanCode);
        req.input('reason', sql.NVarChar(500), cancelReason || 'Hủy theo yêu cầu');
        const allowed = allowProcessingCancel ? "('Pending', 'Processing')" : "('Pending')";
        const changed = await req.query(`
          UPDATE Orders SET status = 'Cancelled', cancelReason = @reason,
            refundStatus = CASE WHEN userId IS NOT NULL AND (paymentStatus = 'Paid' OR ISNULL(walletAmountUsed, 0) > 0) THEN 'Refunded' ELSE 'None' END,
            updatedAt = GETDATE()
          OUTPUT INSERTED.userId, INSERTED.paymentStatus, INSERTED.totalAmount, INSERTED.walletAmountUsed, INSERTED.couponCode, INSERTED.freeshipCouponCode
          WHERE orderCode = @code AND status IN ${allowed}
        `);
        const row = changed.recordset?.[0];
        if (!row) {
          await tx.rollback();
          return { success: false, message: 'Đơn hàng đã thay đổi trạng thái hoặc đã được hủy' };
        }
        const refundAmount = row.userId
          ? (row.paymentStatus === 'Paid' ? Number(row.totalAmount) || 0 : 0) + (Number(row.walletAmountUsed) || 0)
          : 0;
        if (refundAmount > 0 && row.userId) {
          const walletReq = new sql.Request(tx);
          walletReq.input('userId', sql.Int, row.userId);
          walletReq.input('amount', sql.Decimal(18, 0), refundAmount);
          const walletRes = await walletReq.query('UPDATE Users SET walletBalance = ISNULL(walletBalance, 0) + @amount WHERE id = @userId');
          if ((walletRes.rowsAffected?.[0] || 0) !== 1) throw new Error('Wallet refund could not be committed');
        }

        const couponCodesToRestore = Array.from(
          new Set(
            [row.couponCode, row.freeshipCouponCode]
              .filter((c): c is string => Boolean(c && String(c).trim()))
              .map((c) => String(c).trim().toUpperCase())
          )
        );
        for (const couponCode of couponCodesToRestore) {
          const cReq = new sql.Request(tx);
          cReq.input('couponCode', sql.NVarChar(50), couponCode);
          await cReq.query(`
            UPDATE Coupons
            SET usedCount = CASE WHEN ISNULL(usedCount, 0) > 0 THEN usedCount - 1 ELSE 0 END
            WHERE UPPER(code) = UPPER(@couponCode)
          `);
        }

        await tx.commit();
        invalidateProductsCache();
        const local = inMemoryOrders.find(o => o.orderCode === cleanCode);
        if (local) {
          local.status = 'Cancelled';
          local.cancelReason = cancelReason;
          local.refundStatus = refundAmount > 0 ? 'Refunded' : 'None';
          local.updatedAt = new Date().toISOString();
        }
        return { success: true, message: 'Hủy đơn hàng thành công', refundedAmount: refundAmount };
      } catch (err) {
        try {
          await tx.rollback();
        } catch {
          // Bỏ qua lỗi rollback nếu transaction đã tự kết thúc
        }
        throw err;
      }
    });
  }

  // Dự phòng chế độ in-memory khi không dùng SQL Server
  let refundAmount = 0;
  if (order.userId) {
    if (order.paymentStatus === 'Paid') {
      refundAmount += (order.totalAmount || 0);
    }
    if (order.walletAmountUsed && order.walletAmountUsed > 0) {
      refundAmount += order.walletAmountUsed;
    }
    if (refundAmount > 0) {
      await refundToUserWallet(order.userId, refundAmount);
    }
  }

  const refundStatus = refundAmount > 0 ? 'Refunded' : 'None';

  const inMem = inMemoryOrders.find(o => o.orderCode === cleanCode);
  if (inMem) {
    inMem.status = 'Cancelled';
    inMem.cancelReason = cancelReason;
    inMem.refundStatus = refundStatus;
    inMem.updatedAt = new Date().toISOString();
  }

  return {
    success: true,
    message: 'Hủy đơn hàng thành công',
    refundedAmount: refundAmount,
  };
}

/**
 * Tổng hợp số liệu thống kê cho trang quản trị Admin theo khoảng thời gian (`today`, `week`, `month`, `quarter`, `all`)
 * và theo chi nhánh (`branchId`): doanh thu, số đơn theo trạng thái, top món bán chạy/bán chậm,
 * biểu đồ doanh thu theo giờ/ngày, khách hàng thân thiết, đánh giá và phân bổ phương thức thanh toán.
 */
export async function getAdminStats(
  period: 'all' | 'today' | 'week' | 'month' | 'quarter' = 'all',
  branchId?: number | 'all'
) {
  let dateCondition = '1=1';
  const now = new Date();
  let cutoffDate: Date | null = null;

  if (period === 'today') {
    dateCondition = 'createdAt >= CAST(GETDATE() AS DATE)';
    cutoffDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  } else if (period === 'week') {
    dateCondition = 'createdAt >= DATEADD(day, -7, GETDATE())';
    cutoffDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  } else if (period === 'month') {
    dateCondition = 'createdAt >= DATEADD(month, DATEDIFF(month, 0, GETDATE()), 0)';
    cutoffDate = new Date(now.getFullYear(), now.getMonth(), 1);
  } else if (period === 'quarter') {
    dateCondition = 'createdAt >= DATEADD(quarter, DATEDIFF(quarter, 0, GETDATE()), 0)';
    const quarterMonth = Math.floor(now.getMonth() / 3) * 3;
    cutoffDate = new Date(now.getFullYear(), quarterMonth, 1);
  }

  let branchCondition = '1=1';
  if (branchId && branchId !== 'all') {
    const bId = Number(branchId);
    if (bId === 1) {
      branchCondition = '(branchId = 1 OR branchId IS NULL)';
    } else {
      branchCondition = `branchId = ${bId}`;
    }
  }

  try {
    const cloudStats = await withCloudRetry(async (pool) => {
      const res = await pool.request().query(`
        SELECT 
          CAST(ISNULL(SUM(CASE WHEN paymentStatus = 'Paid' AND status <> 'Cancelled' THEN totalAmount ELSE 0 END), 0) AS BIGINT) AS totalRevenue,
          COUNT(*) AS totalOrders,
          COUNT(CASE WHEN status = 'Pending' THEN 1 END) AS pendingOrders,
          COUNT(CASE WHEN status = 'Delivering' THEN 1 END) AS deliveringOrders,
          COUNT(CASE WHEN status = 'Completed' THEN 1 END) AS completedOrders,
          COUNT(CASE WHEN status = 'Cancelled' THEN 1 END) AS cancelledOrders,
          CAST(ISNULL(SUM(CASE WHEN paymentStatus = 'Paid' AND status <> 'Cancelled' AND (branchId = 1 OR branchId IS NULL) THEN totalAmount ELSE 0 END), 0) AS BIGINT) AS branch1Revenue,
          COUNT(CASE WHEN (branchId = 1 OR branchId IS NULL) THEN 1 END) AS branch1Orders,
          CAST(ISNULL(SUM(CASE WHEN paymentStatus = 'Paid' AND status <> 'Cancelled' AND branchId = 2 THEN totalAmount ELSE 0 END), 0) AS BIGINT) AS branch2Revenue,
          COUNT(CASE WHEN branchId = 2 THEN 1 END) AS branch2Orders
        FROM Orders
        WHERE ${dateCondition} AND ${branchCondition}
      `);
      let prodBranchCondition = '1=1';
      if (branchId && branchId !== 'all') {
        const bId = Number(branchId);
        prodBranchCondition = `(branchId = ${bId} OR branchId IS NULL)`;
      }
      const [prodRes, recentRes] = await Promise.all([
        pool.request().query(`SELECT COUNT(*) AS cnt FROM Products WHERE ${prodBranchCondition}`),
        pool.request().query(`
          SELECT TOP 10 id, orderCode, customerName, customerPhone, CAST(totalAmount AS BIGINT) AS totalAmount, 
                 paymentMethod, paymentStatus, status, ISNULL(branchId, 1) AS branchId, ISNULL(branchName, N'NooNee - Cơ sở 120 Yên Lãng') AS branchName, createdAt
          FROM Orders 
          WHERE ${dateCondition} AND ${branchCondition}
          ORDER BY id DESC
        `),
      ]);

      // Top 8 sản phẩm bán chạy theo dữ liệu mua thật trong OrderItems
      const orderDateCond = dateCondition.replace(/createdAt/g, 'o.createdAt');
      const orderBranchCond = branchCondition.replace(/branchId/g, 'o.branchId');
      const prodBranchCondP = prodBranchCondition.replace(/branchId/g, 'p.branchId');

      const [
        topProductsRes,
        itemsSoldRes,
        customersCountRes,
        topCustomersRes,
        topRatedRes,
        lowRatedRes,
        reviewSummaryRes,
        recentReviewsRes,
        paymentBreakdownRes,
        lowSellingRes,
        revenueTrendRes,
      ] = await runInBatches<any>(
        [
          () => pool.request().query(`
            SELECT TOP 8
              oi.productId,
              oi.productName AS name,
              MAX(p.image) AS image,
              CAST(SUM(oi.quantity) AS INT) AS quantity,
              COUNT(DISTINCT oi.orderId) AS orderCount,
              CAST(SUM(oi.total) AS BIGINT) AS revenue
            FROM OrderItems oi
            INNER JOIN Orders o ON oi.orderId = o.id
            LEFT JOIN Products p ON oi.productId = p.id
            WHERE o.status <> 'Cancelled'
              AND ${orderDateCond}
              AND ${orderBranchCond}
            GROUP BY oi.productId, oi.productName
            ORDER BY quantity DESC, revenue DESC
          `),
          () => pool.request().query(`
            SELECT CAST(ISNULL(SUM(oi.quantity), 0) AS INT) AS totalItemsSold
            FROM OrderItems oi
            INNER JOIN Orders o ON oi.orderId = o.id
            WHERE o.status <> 'Cancelled'
              AND ${orderDateCond}
              AND ${orderBranchCond}
          `),
          () => pool.request().query(`SELECT COUNT(*) AS cnt FROM Users WHERE role = 'customer'`),
          () => pool.request().query(`
            SELECT TOP 6
              ISNULL(u.id, 0) AS userId,
              COALESCE(u.fullName, o.customerName) AS fullName,
              MAX(u.username) AS username,
              o.customerPhone AS phone,
              COUNT(*) AS orderCount,
              CAST(SUM(o.totalAmount) AS BIGINT) AS totalSpent,
              MAX(o.createdAt) AS lastOrderAt
            FROM Orders o
            LEFT JOIN Users u ON o.userId = u.id
            WHERE o.status <> 'Cancelled'
              AND ${orderDateCond}
              AND ${orderBranchCond}
            GROUP BY ISNULL(u.id, 0), COALESCE(u.fullName, o.customerName), o.customerPhone
            ORDER BY orderCount DESC, totalSpent DESC
          `),
          () => pool.request().query(`
            SELECT TOP 5
              p.id AS productId,
              p.name,
              p.image,
              CAST(p.price AS INT) AS price,
              ROUND(AVG(CAST(r.rating AS FLOAT)), 1) AS avgRating,
              COUNT(r.id) AS reviewCount
            FROM Reviews r
            INNER JOIN Products p ON r.productId = p.id
            WHERE ${prodBranchCondP}
            GROUP BY p.id, p.name, p.image, p.price
            HAVING COUNT(r.id) >= 1
            ORDER BY AVG(CAST(r.rating AS FLOAT)) DESC, COUNT(r.id) DESC
          `),
          () => pool.request().query(`
            SELECT TOP 5
              p.id AS productId,
              p.name,
              p.image,
              CAST(p.price AS INT) AS price,
              ROUND(AVG(CAST(r.rating AS FLOAT)), 1) AS avgRating,
              COUNT(r.id) AS reviewCount,
              (SELECT TOP 1 r2.comment FROM Reviews r2 WHERE r2.productId = p.id ORDER BY r2.rating ASC, r2.createdAt DESC) AS sampleComment
            FROM Reviews r
            INNER JOIN Products p ON r.productId = p.id
            WHERE ${prodBranchCondP}
            GROUP BY p.id, p.name, p.image, p.price
            HAVING COUNT(r.id) >= 1
            ORDER BY AVG(CAST(r.rating AS FLOAT)) ASC, COUNT(r.id) DESC
          `),
          () => pool.request().query(`
            SELECT
              COUNT(r.id) AS totalReviews,
              ROUND(ISNULL(AVG(CAST(r.rating AS FLOAT)), 0), 1) AS averageRating,
              COUNT(CASE WHEN r.rating = 5 THEN 1 END) AS fiveStarCount,
              COUNT(CASE WHEN r.rating <= 3 THEN 1 END) AS lowStarCount
            FROM Reviews r
            INNER JOIN Products p ON r.productId = p.id
            WHERE ${prodBranchCondP}
          `),
          () => pool.request().query(`
            SELECT TOP 6
              r.id,
              r.productId,
              p.name AS productName,
              r.customerName,
              r.rating,
              r.comment,
              r.createdAt
            FROM Reviews r
            INNER JOIN Products p ON r.productId = p.id
            WHERE ${prodBranchCondP}
            ORDER BY r.createdAt DESC
          `),
          () => pool.request().query(`
            SELECT
              paymentMethod AS method,
              COUNT(*) AS orderCount,
              CAST(ISNULL(SUM(CASE WHEN paymentStatus = 'Paid' THEN totalAmount ELSE 0 END), 0) AS BIGINT) AS revenue
            FROM Orders
            WHERE status <> 'Cancelled' AND ${dateCondition} AND ${branchCondition}
            GROUP BY paymentMethod
            ORDER BY orderCount DESC
          `),
          () => pool.request().query(`
            SELECT TOP 5
              p.id AS productId,
              p.name,
              CAST(p.price AS INT) AS price,
              ISNULL(s.soldCount, 0) AS soldCount,
              CAST(ISNULL(p.rating, 5.0) AS FLOAT) AS rating
            FROM Products p
            LEFT JOIN (
              SELECT oi.productId, CAST(SUM(oi.quantity) AS INT) AS soldCount
              FROM OrderItems oi
              INNER JOIN Orders o ON oi.orderId = o.id
              WHERE o.status <> 'Cancelled' AND ${orderDateCond} AND ${orderBranchCond}
              GROUP BY oi.productId
            ) s ON p.id = s.productId
            WHERE p.isAvailable = 1 AND ${prodBranchCondP}
            ORDER BY ISNULL(s.soldCount, 0) ASC, p.id ASC
          `),
          () => pool.request().query(
            period === 'today'
              ? `
                SELECT
                  DATEPART(HOUR, createdAt) AS sortKey,
                  RIGHT('0' + CAST(DATEPART(HOUR, createdAt) AS VARCHAR(2)), 2) + 'h' AS label,
                  CAST(ISNULL(SUM(CASE WHEN paymentStatus = 'Paid' AND status <> 'Cancelled' THEN totalAmount ELSE 0 END), 0) AS BIGINT) AS revenue,
                  COUNT(CASE WHEN status <> 'Cancelled' THEN 1 END) AS orders
                FROM Orders
                WHERE ${dateCondition} AND ${branchCondition}
                GROUP BY DATEPART(HOUR, createdAt)
                ORDER BY sortKey ASC
              `
              : `
                SELECT
                  CONVERT(VARCHAR(10), createdAt, 23) AS sortKey,
                  FORMAT(createdAt, 'dd/MM') AS label,
                  CAST(ISNULL(SUM(CASE WHEN paymentStatus = 'Paid' AND status <> 'Cancelled' THEN totalAmount ELSE 0 END), 0) AS BIGINT) AS revenue,
                  COUNT(CASE WHEN status <> 'Cancelled' THEN 1 END) AS orders
                FROM Orders
                WHERE ${dateCondition} AND ${branchCondition}
                GROUP BY CONVERT(VARCHAR(10), createdAt, 23), FORMAT(createdAt, 'dd/MM')
                ORDER BY sortKey ASC
              `
          ),
        ],
        3
      );

      return {
        res,
        prodRes,
        recentRes,
        topProductsRes,
        itemsSoldRes,
        customersCountRes,
        topCustomersRes,
        topRatedRes,
        lowRatedRes,
        reviewSummaryRes,
        recentReviewsRes,
        paymentBreakdownRes,
        lowSellingRes,
        revenueTrendRes,
      };
    });

    if (cloudStats) {
      const {
        res,
        prodRes,
        recentRes,
        topProductsRes,
        itemsSoldRes,
        customersCountRes,
        topCustomersRes,
        topRatedRes,
        lowRatedRes,
        reviewSummaryRes,
        recentReviewsRes,
        paymentBreakdownRes,
        lowSellingRes,
        revenueTrendRes,
      } = cloudStats;

      const topProducts = (topProductsRes.recordset || []).map((r: any) => ({
        productId: r.productId,
        name: r.name,
        image: r.image || null,
        quantity: Number(r.quantity) || 0,
        orderCount: Number(r.orderCount) || 0,
        revenue: Number(r.revenue) || 0,
      }));

      const topCustomers = (topCustomersRes.recordset || []).map((r: any) => ({
        userId: Number(r.userId) || 0,
        fullName: r.fullName,
        username: r.username || null,
        phone: r.phone || '',
        orderCount: Number(r.orderCount) || 0,
        totalSpent: Number(r.totalSpent) || 0,
        lastOrderAt: r.lastOrderAt ? new Date(r.lastOrderAt).toISOString() : null,
      }));

      const topRatedProducts = (topRatedRes.recordset || []).map((r: any) => ({
        productId: r.productId,
        name: r.name,
        image: r.image || null,
        price: Number(r.price) || 0,
        avgRating: Number(r.avgRating) || 0,
        reviewCount: Number(r.reviewCount) || 0,
      }));

      const lowRatedProducts = (lowRatedRes.recordset || []).map((r: any) => ({
        productId: r.productId,
        name: r.name,
        image: r.image || null,
        price: Number(r.price) || 0,
        avgRating: Number(r.avgRating) || 0,
        reviewCount: Number(r.reviewCount) || 0,
        sampleComment: r.sampleComment || '',
      }));

      const revSum = reviewSummaryRes.recordset?.[0] || {};
      const reviewSummary = {
        totalReviews: Number(revSum.totalReviews) || 0,
        averageRating: Number(revSum.averageRating) || 0,
        fiveStarCount: Number(revSum.fiveStarCount) || 0,
        lowStarCount: Number(revSum.lowStarCount) || 0,
      };

      const recentReviews = (recentReviewsRes.recordset || []).map((r: any) => ({
        id: r.id,
        productId: r.productId,
        productName: r.productName,
        customerName: r.customerName,
        rating: Number(r.rating) || 5,
        comment: r.comment,
        createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
      }));

      const paymentBreakdown = (paymentBreakdownRes.recordset || []).map((r: any) => ({
        method: r.method,
        orderCount: Number(r.orderCount) || 0,
        revenue: Number(r.revenue) || 0,
      }));

      const lowSellingProducts = (lowSellingRes.recordset || []).map((r: any) => ({
        productId: r.productId,
        name: r.name,
        price: Number(r.price) || 0,
        soldCount: Number(r.soldCount) || 0,
        rating: Number(r.rating) || 5.0,
      }));

      const dailyRevenueTrend = (revenueTrendRes.recordset || []).map((r: any) => ({
        date: String(r.sortKey),
        label: String(r.label),
        revenue: Number(r.revenue) || 0,
        orders: Number(r.orders) || 0,
      }));

      const totalRevenue = Number(res.recordset[0]?.totalRevenue || 0);
      const totalOrders = Number(res.recordset[0]?.totalOrders || 0);
      const averageOrderValue = totalOrders > 0 ? Math.round(totalRevenue / totalOrders) : 0;

      return {
        ...res.recordset[0],
        totalProducts: prodRes.recordset[0]?.cnt || 0,
        totalCustomers: Number(customersCountRes.recordset?.[0]?.cnt || 0),
        totalItemsSold: Number(itemsSoldRes.recordset?.[0]?.totalItemsSold || 0),
        recentOrders: recentRes.recordset || [],
        topProducts,
        lowSellingProducts,
        dailyRevenueTrend,
        topCustomers,
        topRatedProducts,
        lowRatedProducts,
        reviewSummary,
        recentReviews,
        paymentBreakdown,
        averageOrderValue,
        period,
        selectedBranchId: branchId || 'all',
        branchBreakdown: {
          branch1: {
            id: 1,
            name: 'NooNee - Cơ sở 120 Yên Lãng',
            shortName: '120 Yên Lãng',
            revenue: Number(res.recordset[0]?.branch1Revenue || 0),
            orders: Number(res.recordset[0]?.branch1Orders || 0),
          },
          branch2: {
            id: 2,
            name: 'NooNee - Cơ sở 269 Cầu Giấy',
            shortName: '269 Cầu Giấy',
            revenue: Number(res.recordset[0]?.branch2Revenue || 0),
            orders: Number(res.recordset[0]?.branch2Orders || 0),
          },
        },
      };
    }
  } catch (e) { console.error('Admin stats error:', e); }

  const allOrders = await getOrders({ branchId });
  const products = await getProducts({ branchId });
  const filteredOrders = cutoffDate ? allOrders.filter(o => new Date(o.createdAt) >= cutoffDate!) : allOrders;

  const totalRevenue = filteredOrders.reduce((sum, o) => (o.paymentStatus === 'Paid' ? sum + o.totalAmount : sum), 0);
  const pendingOrders = filteredOrders.filter(o => o.status === 'Pending').length;
  const deliveringOrders = filteredOrders.filter(o => o.status === 'Delivering').length;
  const completedOrders = filteredOrders.filter(o => o.status === 'Completed').length;
  const cancelledOrders = filteredOrders.filter(o => o.status === 'Cancelled').length;
  const averageOrderValue = filteredOrders.length > 0 ? Math.round(totalRevenue / filteredOrders.length) : 0;

  const topProductsMap: Record<string, { name: string; quantity: number; revenue: number }> = {};
  filteredOrders.forEach((o) => {
    try {
      const items = Array.isArray(o.items) ? o.items : JSON.parse(o.items as any);
      if (Array.isArray(items)) {
        items.forEach((item: any) => {
          const name = item.product?.name || item.name || 'Món ăn';
          const qty = Number(item.quantity) || 1;
          const price = Number(item.itemPrice || item.product?.price || 0);
          if (!topProductsMap[name]) {
            topProductsMap[name] = { name, quantity: 0, revenue: 0 };
          }
          topProductsMap[name].quantity += qty;
          topProductsMap[name].revenue += price * qty;
        });
      }
    } catch (e) { }
  });

  const topProducts = Object.values(topProductsMap)
    .sort((a, b) => b.quantity - a.quantity)
    .slice(0, 5);

  return {
    totalRevenue,
    totalOrders: filteredOrders.length,
    totalProducts: products.length,
    pendingOrders,
    deliveringOrders,
    completedOrders,
    cancelledOrders,
    averageOrderValue,
    topProducts,
    recentOrders: filteredOrders.slice(0, 10),
    period,
  };
}

/**
 * Kiểm tra trạng thái kết nối thực tế tới SQL Server và thống kê nhanh số lượng danh mục, món ăn, đơn hàng.
 * Nếu chưa cấu hình hoặc mất kết nối sẽ trả về trạng thái fallback tương ứng.
 */
export async function checkDatabaseHealth(): Promise<{
  connected: boolean;
  engine: string;
  host: string;
  databaseName: string;
  database: string;
  categoryCount: number;
  productCount: number;
  orderCount: number;
  details: string;
}> {
  const cfg = buildSqlPoolConfig() || getDatabaseConfig();
  if (isDatabaseConfigured()) {
    try {
      const counts = await withCloudRetry(
        async (pool) => {
          const res = await pool.request().query(`
            SELECT
              (SELECT COUNT(*) FROM Categories) AS categoryCount,
              (SELECT COUNT(*) FROM Products) AS productCount,
              (SELECT COUNT(*) FROM Orders) AS orderCount
          `);
          return res.recordset?.[0] || null;
        },
        { maxRetries: 1, backoffMs: 250, throwIfUnavailable: true }
      );

      if (counts) {
        const hostDisplay = cfg.port ? `${cfg.server}:${cfg.port}` : cfg.server;
        return {
          connected: true,
          engine: 'Microsoft SQL Server',
          host: hostDisplay,
          databaseName: cfg.database || 'Configured DB',
          database: `${cfg.database || 'Configured DB'} @ ${cfg.server}`,
          categoryCount: Number(counts.categoryCount) || 0,
          productCount: Number(counts.productCount) || 0,
          orderCount: Number(counts.orderCount) || 0,
          details: `Kết nối thành công tới máy chủ SQL Server (${cfg.server}). Dữ liệu đang được đồng bộ trực tiếp.`,
        };
      }
    } catch (err: any) {
      console.warn('Cloud health check failed:', err?.message || err);
    }
  }

  return {
    connected: false,
    engine: isDatabaseConfigured() ? 'Microsoft SQL Server (Mất kết nối)' : 'In-Memory Fallback',
    host: cfg?.server || 'Chưa cấu hình / Chế độ cục bộ',
    databaseName: cfg?.database || 'FoodOrderingDB (Hybrid)',
    database: cfg?.database ? `${cfg.database} @ ${cfg.server}` : 'FoodOrderingDB (Hybrid)',
    categoryCount: inMemoryCategories.length,
    productCount: inMemoryProducts.length,
    orderCount: inMemoryOrders.length,
    details: isDatabaseConfigured()
      ? 'Không thể kết nối tới máy chủ SQL Server (hết thời gian chờ hoặc gián đoạn mạng).'
      : 'Chưa kết nối SQL Server (chưa cấu hình biến SQLSERVER_* trong .env.local). Hệ thống đang dùng dữ liệu dự phòng trong bộ nhớ.',
  };
}

// ==========================================
// NGƯỜI DÙNG & XÁC THỰC (Cloud SQL Server)
// ==========================================

/**
 * Chuẩn hóa dữ liệu một dòng bản ghi từ bảng `Users` về đúng kiểu `User`
 * (ép kiểu `branchId`, mặc định `isActive = true`, `tokenVersion = 1`, `walletBalance` dạng số).
 */
function normalizeUserRow(row: any): User {
  return {
    ...row,
    branchId: row.branchId !== undefined && row.branchId !== null ? Number(row.branchId) : null,
    isActive: row.isActive === undefined || row.isActive === null ? true : Boolean(row.isActive),
    tokenVersion: row.tokenVersion !== undefined && row.tokenVersion !== null ? Number(row.tokenVersion) : 1,
    walletBalance: Number(row.walletBalance || 0),
  };
}

/**
 * Tìm thông tin người dùng theo tên đăng nhập `username` (loại bỏ trường `password` để bảo mật).
 */
export async function getUserByUsername(username: string): Promise<User | null> {
  if (!isDatabaseConfigured()) {
    const u = inMemoryUsers.find((u) => u.username === username);
    if (u) { const { password, ...safeU } = u as any; return normalizeUserRow(safeU); }
    return null;
  }

  try {
    return await withCloudRetry(
      async (pool) => {
        const req = pool.request();
        req.input('username', sql.NVarChar(50), username);
        const res = await req.query(`
          SELECT id, username, fullName, email, phone, address, role, branchId, ISNULL(isActive, 1) AS isActive, ISNULL(tokenVersion, 1) AS tokenVersion, CAST(ISNULL(walletBalance, 0) AS BIGINT) AS walletBalance, createdAt
          FROM Users
          WHERE username = @username
        `);
        if (res.recordset && res.recordset.length > 0) {
          return normalizeUserRow(res.recordset[0]);
        }
        return null;
      },
      { maxRetries: 1, backoffMs: 300, throwIfUnavailable: true }
    );
  } catch (err) {
    console.error('Error querying user from cloud:', err);
    if (err instanceof DatabaseUnavailableError) throw err;
    throw new DatabaseUnavailableError();
  }
}

/**
 * Tìm người dùng theo `username` bao gồm cả mật khẩu đã băm (`password`) — chỉ dùng nội bộ cho luồng đăng nhập/đổi mật khẩu.
 */
export async function getUserByUsernameWithPassword(username: string): Promise<User | null> {
  if (!isDatabaseConfigured()) {
    const u = inMemoryUsers.find((u) => u.username === username);
    return u ? normalizeUserRow(u) : null;
  }

  try {
    return await withCloudRetry(
      async (pool) => {
        const req = pool.request();
        req.input('username', sql.NVarChar(50), username);
        const res = await req.query(`
          SELECT id, username, password, fullName, email, phone, address, role, branchId, ISNULL(isActive, 1) AS isActive, ISNULL(tokenVersion, 1) AS tokenVersion, CAST(ISNULL(walletBalance, 0) AS BIGINT) AS walletBalance, createdAt
          FROM Users
          WHERE username = @username
        `);
        if (res.recordset && res.recordset.length > 0) {
          return normalizeUserRow(res.recordset[0]);
        }
        return null;
      },
      { maxRetries: 1, backoffMs: 300, throwIfUnavailable: true }
    );
  } catch (err) {
    console.error('Error querying user from cloud:', err);
    if (err instanceof DatabaseUnavailableError) throw err;
    throw new DatabaseUnavailableError();
  }
}

/**
 * Tạo tài khoản người dùng mới (băm mật khẩu bằng bcrypt với cost 12, hỗ trợ gán vai trò & chi nhánh).
 */
export async function createUser(data: {
  username: string;
  password: string;
  fullName: string;
  phone?: string;
  address?: string;
  email?: string;
  role?: UserRole;
  branchId?: number | null;
  isActive?: boolean;
}): Promise<User> {
  const role: UserRole = data.role || 'customer';
  const branchId = data.branchId !== undefined && data.branchId !== null ? Number(data.branchId) : null;
  const isActive = data.isActive === undefined ? true : Boolean(data.isActive);
  try {
    const pool = await getCloudPool();
    if (pool) {
      const req = pool.request();
      req.input('username', sql.NVarChar(50), data.username);
      const hashedPassword = await bcrypt.hash(data.password, 12);
      req.input('password', sql.NVarChar(255), hashedPassword);
      req.input('fullName', sql.NVarChar(100), data.fullName);
      req.input('phone', sql.NVarChar(20), data.phone || '');
      req.input('address', sql.NVarChar(255), data.address || '');
      req.input('email', sql.NVarChar(100), data.email || null);
      req.input('role', sql.NVarChar(20), role);
      req.input('branchId', sql.Int, branchId);
      req.input('isActive', sql.Bit, isActive ? 1 : 0);

      const res = await req.query(`
        INSERT INTO Users (username, password, fullName, phone, address, email, role, branchId, isActive, tokenVersion, walletBalance)
        OUTPUT INSERTED.id, INSERTED.username, INSERTED.fullName, INSERTED.phone, INSERTED.address, INSERTED.email, INSERTED.role, INSERTED.branchId, ISNULL(INSERTED.isActive, 1) AS isActive, ISNULL(INSERTED.tokenVersion, 1) AS tokenVersion, CAST(ISNULL(INSERTED.walletBalance, 0) AS BIGINT) AS walletBalance, INSERTED.createdAt
        VALUES (@username, @password, @fullName, @phone, @address, @email, @role, @branchId, @isActive, 1, 0)
      `);
      if (res.recordset && res.recordset[0]) {
        return normalizeUserRow(res.recordset[0]);
      }
    }
  } catch (err) {
    console.error('Error creating user in cloud:', err);
    throw err;
  }

  const newU: User = {
    id: inMemoryUsers.length + 1,
    username: data.username,
    fullName: data.fullName,
    phone: data.phone || '',
    address: data.address || '',
    email: data.email || null,
    role,
    branchId,
    isActive,
    tokenVersion: 1,
    walletBalance: 0,
    createdAt: new Date().toISOString(),
  };
  inMemoryUsers.push(newU);
  return newU;
}

/**
 * Xác thực thông tin đăng nhập (`username`, `password`) bằng bcrypt; trả về thông tin người dùng không chứa `password` nếu hợp lệ.
 */
export async function verifyUserCredentials(username: string, password: string): Promise<User | null> {
  const user = await getUserByUsernameWithPassword(username);
  if (!user) return null;
  if (await bcrypt.compare(password, (user as any).password)) {
    const { password: _, ...safeUser } = user as any;
    return safeUser;
  }
  return null;
}

/**
 * Lấy thông tin người dùng theo `userId` (không trả về trường `password`).
 */
export async function getUserById(userId: number): Promise<User | null> {
  if (!isDatabaseConfigured()) {
    const u = inMemoryUsers.find((u) => u.id === userId);
    if (u) { const { password, ...safeU } = u as any; return normalizeUserRow(safeU); }
    return null;
  }

  try {
    return await withCloudRetry(
      async (pool) => {
        const req = pool.request();
        req.input('id', sql.Int, userId);
        const res = await req.query(`
          SELECT id, username, fullName, email, phone, address, role, branchId, ISNULL(isActive, 1) AS isActive, ISNULL(tokenVersion, 1) AS tokenVersion, CAST(ISNULL(walletBalance, 0) AS BIGINT) AS walletBalance, createdAt
          FROM Users
          WHERE id = @id
        `);
        if (res.recordset && res.recordset.length > 0) {
          return normalizeUserRow(res.recordset[0]);
        }
        return null;
      },
      { maxRetries: 1, backoffMs: 300, throwIfUnavailable: true }
    );
  } catch (err) {
    console.error('Error querying user by id from cloud:', err);
    if (err instanceof DatabaseUnavailableError) throw err;
    throw new DatabaseUnavailableError();
  }
}

/**
 * Lấy thông tin người dùng theo `userId` kèm mật khẩu đã băm — dùng cho kiểm tra mật khẩu hiện tại khi đổi mật khẩu.
 */
export async function getUserByIdWithPassword(userId: number): Promise<User | null> {
  if (!isDatabaseConfigured()) {
    const u = inMemoryUsers.find((u) => u.id === userId);
    return u ? normalizeUserRow(u) : null;
  }

  try {
    return await withCloudRetry(
      async (pool) => {
        const req = pool.request();
        req.input('id', sql.Int, userId);
        const res = await req.query(`
          SELECT id, username, password, fullName, email, phone, address, role, branchId, ISNULL(isActive, 1) AS isActive, ISNULL(tokenVersion, 1) AS tokenVersion, CAST(ISNULL(walletBalance, 0) AS BIGINT) AS walletBalance, createdAt
          FROM Users
          WHERE id = @id
        `);
        if (res.recordset && res.recordset.length > 0) {
          return normalizeUserRow(res.recordset[0]);
        }
        return null;
      },
      { maxRetries: 1, backoffMs: 300, throwIfUnavailable: true }
    );
  } catch (err) {
    console.error('Error querying user by id from cloud:', err);
    if (err instanceof DatabaseUnavailableError) throw err;
    throw new DatabaseUnavailableError();
  }
}

/**
 * Tính tổng chi tiêu và số đơn hàng hợp lệ của người dùng (dùng để xếp hạng thành viên VIP/Loyalty),
 * bao gồm cả đơn cá nhân lẫn phần chi tiêu riêng của thành viên khi tham gia đơn nhóm (`GroupOrders`).
 */
export async function getUserSpendingStats(userId: number): Promise<{
  totalSpent: number;
  orderCount: number;
  completedCount: number;
}> {
  if (mustUseDatabase()) {
    return await withRequiredCloudPool(async (pool) => {
      await ensureGroupSchema(pool);
      const req = pool.request();
      req.input('userId', sql.Int, userId);
      const res = await req.query(`
        SELECT 
          COUNT(*) AS orderCount,
          ISNULL(SUM(CASE WHEN status <> 'Cancelled' AND (paymentStatus = 'Paid' OR status = 'Completed') THEN totalAmount ELSE 0 END), 0) AS totalSpent,
          COUNT(CASE WHEN status <> 'Cancelled' AND (paymentStatus = 'Paid' OR status = 'Completed') THEN 1 END) AS completedCount
        FROM Orders
        WHERE userId = @userId
      `);
      const directTotalSpent = Number(res.recordset?.[0]?.totalSpent) || 0;
      const directOrderCount = Number(res.recordset?.[0]?.orderCount) || 0;
      const directCompletedCount = Number(res.recordset?.[0]?.completedCount) || 0;

      // Cộng thêm phần chi tiêu của thành viên trong các đơn nhóm do người khác làm trưởng nhóm
      const gReq = pool.request();
      gReq.input('userId', sql.Int, userId);
      const gRes = await gReq.query(`
        SELECT g.code, g.hostUserId, g.membersData 
        FROM GroupOrders g
        INNER JOIN Orders o ON g.orderCode = o.orderCode
        WHERE g.status = 'completed' 
          AND (g.hostUserId IS NULL OR g.hostUserId != @userId)
          AND o.status <> 'Cancelled'
          AND (o.paymentStatus = 'Paid' OR o.status = 'Completed')
          AND g.membersData LIKE '%"userId":' + CAST(@userId AS NVARCHAR) + '[^0-9]%'
      `);

      let groupOrderCount = 0;
      let groupSpent = 0;
      let groupCompletedCount = 0;

      for (const row of gRes.recordset || []) {
        try {
          const members: GroupMember[] = JSON.parse(row.membersData || '[]');
          const myMem = members.find((m) => m.userId === userId);
          if (myMem && (myMem.items || []).length > 0) {
            groupOrderCount++;
            groupCompletedCount++;
            const memSubtotal = (myMem.items || []).reduce((s, it) => s + it.price * it.quantity, 0);
            const discountPct = calculateGroupDiscount(members.length).percentage;
            const memDiscount = Math.round(memSubtotal * (discountPct / 100));
            groupSpent += Math.max(0, memSubtotal - memDiscount);
          }
        } catch {
          // Bỏ qua nếu dữ liệu membersData bị sai định dạng JSON
        }
      }

      return {
        totalSpent: directTotalSpent + groupSpent,
        orderCount: directOrderCount + groupOrderCount,
        completedCount: directCompletedCount + groupCompletedCount,
      };
    });
  }

  // Dự phòng in-memory khi môi trường dev không kết nối DB
  const userOrders = inMemoryOrders.filter((o) => o.userId === userId);
  const completed = userOrders.filter(
    (o) => o.status !== 'Cancelled' && (o.paymentStatus === 'Paid' || o.status === 'Completed')
  );
  const directTotalSpent = completed.reduce((sum, o) => sum + (o.totalAmount || 0), 0);
  const directOrderCount = userOrders.length;
  const directCompletedCount = completed.length;

  let groupOrderCount = 0;
  let groupSpent = 0;
  let groupCompletedCount = 0;

  for (const grp of inMemoryGroupOrders) {
    if (grp.status === 'completed' && grp.hostUserId !== userId && grp.orderCode) {
      const linkedOrder = inMemoryOrders.find((o) => o.orderCode === grp.orderCode);
      if (
        !linkedOrder ||
        linkedOrder.status === 'Cancelled' ||
        (linkedOrder.paymentStatus !== 'Paid' && linkedOrder.status !== 'Completed')
      ) {
        continue;
      }
      const myMember = grp.members?.find((m) => m.userId === userId);
      if (myMember && (myMember.items || []).length > 0) {
        groupOrderCount++;
        groupCompletedCount++;
        const memSubtotal = (myMember.items || []).reduce((s, it) => s + it.price * it.quantity, 0);
        const discountPct = grp.discountPercentage || 0;
        const memDiscount = Math.round(memSubtotal * (discountPct / 100));
        groupSpent += Math.max(0, memSubtotal - memDiscount);
      }
    }
  }

  return {
    totalSpent: directTotalSpent + groupSpent,
    orderCount: directOrderCount + groupOrderCount,
    completedCount: directCompletedCount + groupCompletedCount,
  };
}

/**
 * Đổi mật khẩu người dùng sau khi xác thực mật khẩu hiện tại, đồng thời tăng `tokenVersion`
 * để vô hiệu hóa các phiên đăng nhập (JWT) cũ trên thiết bị khác.
 */
export async function updateUserPassword(
  userId: number,
  currentPass: string,
  newPass: string
): Promise<{ success: boolean; message: string }> {
  const user = await getUserByIdWithPassword(userId);
  if (!user) {
    return { success: false, message: 'Không tìm thấy tài khoản người dùng' };
  }

  if (!(await bcrypt.compare(currentPass, (user as any).password))) {
    return { success: false, message: 'Mật khẩu hiện tại không chính xác' };
  }

  if (isDatabaseConfigured()) {
    try {
      await withCloudRetry(
        async (pool) => {
          const req = pool.request();
          req.input('userId', sql.Int, userId);
          const hashedNewPass = await bcrypt.hash(newPass, 12);
          req.input('password', sql.NVarChar(255), hashedNewPass);
          await req.query(`UPDATE Users SET password = @password, tokenVersion = ISNULL(tokenVersion, 1) + 1 WHERE id = @userId`);
        },
        { maxRetries: 1, backoffMs: 300, throwIfUnavailable: true }
      );
      return { success: true, message: 'Đổi mật khẩu thành công!' };
    } catch (err: any) {
      console.error('Error updating password in cloud:', err);
      if (err instanceof DatabaseUnavailableError) throw err;
      throw new DatabaseUnavailableError();
    }
  }

  // Cập nhật dữ liệu dự phòng trong bộ nhớ (chỉ khi chưa cấu hình SQL Server)
  const inMem = inMemoryUsers.find((u) => u.id === userId);
  if (inMem) {
    (inMem as any).password = await bcrypt.hash(newPass, 12);
    (inMem as any).tokenVersion = ((inMem as any).tokenVersion ?? 1) + 1;
  }

  return { success: true, message: 'Đổi mật khẩu thành công!' };
}

/**
 * Tăng `tokenVersion` của người dùng thêm 1 để thu hồi toàn bộ token đăng nhập hiện hành (ví dụ: đăng xuất mọi thiết bị).
 */
export async function incrementUserTokenVersion(userId: number): Promise<void> {
  try {
    const pool = await getCloudPool();
    if (pool) {
      const req = pool.request();
      req.input('userId', sql.Int, userId);
      await req.query(`UPDATE Users SET tokenVersion = ISNULL(tokenVersion, 1) + 1 WHERE id = @userId`);
    }
  } catch (err) {
    console.error('Error incrementing user tokenVersion:', err);
  }
  const inMem = inMemoryUsers.find((u) => u.id === userId);
  if (inMem) {
    (inMem as any).tokenVersion = ((inMem as any).tokenVersion ?? 1) + 1;
  }
}

/**
 * Cập nhật thông tin hồ sơ cá nhân của người dùng (`fullName`, `phone`, `address`).
 * Bỏ qua các trường truyền rỗng để tránh ghi đè mất dữ liệu cũ.
 */
export async function updateUserProfile(
  userId: number,
  data: { fullName?: string; phone?: string; address?: string }
): Promise<User | null> {
  if (!isDatabaseConfigured()) {
    const inMem = inMemoryUsers.find((u) => u.id === userId);
    if (inMem) {
      if (data.fullName) inMem.fullName = data.fullName;
      if (data.phone) inMem.phone = data.phone;
      if (data.address) inMem.address = data.address;
      return inMem;
    }
    return null;
  }

  try {
    return await withCloudRetry(
      async (pool) => {
        const req = pool.request();
        req.input('userId', sql.Int, userId);
        req.input('fullName', sql.NVarChar(100), data.fullName || '');
        req.input('phone', sql.NVarChar(20), data.phone || '');
        req.input('address', sql.NVarChar(255), data.address || '');
        const res = await req.query(`
          UPDATE Users 
          SET fullName = COALESCE(NULLIF(@fullName, ''), fullName),
              phone = COALESCE(NULLIF(@phone, ''), phone),
              address = COALESCE(NULLIF(@address, ''), address)
          OUTPUT INSERTED.id, INSERTED.username, INSERTED.fullName, INSERTED.email, INSERTED.phone, INSERTED.address, INSERTED.role, INSERTED.branchId, ISNULL(INSERTED.isActive, 1) AS isActive, ISNULL(INSERTED.tokenVersion, 1) AS tokenVersion, CAST(ISNULL(INSERTED.walletBalance, 0) AS BIGINT) AS walletBalance, INSERTED.createdAt
          WHERE id = @userId
        `);
        if (res.recordset && res.recordset[0]) {
          return normalizeUserRow(res.recordset[0]);
        }
        return null;
      },
      { maxRetries: 1, backoffMs: 300, throwIfUnavailable: true }
    );
  } catch (err) {
    console.error('Error updating user profile in cloud:', err);
    if (err instanceof DatabaseUnavailableError) throw err;
    throw new DatabaseUnavailableError();
  }
}

/**
 * Lấy danh sách tài khoản nội bộ (`admin`, `manager`, `staff`), sắp xếp theo thứ tự cấp bậc quyền hạn.
 */
export async function getInternalUsers(): Promise<User[]> {
  try {
    const pool = await getCloudPool();
    if (pool) {
      const res = await pool.request().query(`
        SELECT id, username, fullName, email, phone, address, role, branchId, ISNULL(isActive, 1) AS isActive, ISNULL(tokenVersion, 1) AS tokenVersion, CAST(ISNULL(walletBalance, 0) AS BIGINT) AS walletBalance, createdAt
        FROM Users
        WHERE role IN ('admin', 'manager', 'staff')
        ORDER BY
          CASE role
            WHEN 'admin' THEN 1
            WHEN 'manager' THEN 2
            WHEN 'staff' THEN 3
            ELSE 4
          END ASC,
          id DESC
      `);
      if (res.recordset) {
        return res.recordset.map(normalizeUserRow);
      }
    }
  } catch (err) {
    console.error('Error fetching internal users:', err);
  }
  return inMemoryUsers
    .filter((u) => u.role === 'admin' || u.role === 'manager' || u.role === 'staff')
    .map((u) => {
      const { password, ...safeU } = u as any;
      return normalizeUserRow(safeU);
    });
}

/**
 * Cập nhật thông tin, vai trò, chi nhánh hoặc trạng thái khóa/mở của tài khoản nội bộ.
 * Tự động tăng `tokenVersion` nếu đổi mật khẩu, thay đổi vai trò hoặc vô hiệu hóa tài khoản (`isActive = false`).
 */
export async function updateInternalUser(
  userId: number,
  data: {
    fullName?: string;
    phone?: string;
    email?: string | null;
    password?: string;
    role?: 'admin' | 'manager' | 'staff';
    branchId?: number | null;
    isActive?: boolean;
  }
): Promise<User | null> {
  try {
    const pool = await getCloudPool();
    if (pool) {
      const req = pool.request();
      req.input('userId', sql.Int, userId);
      const setClauses: string[] = [];

      if (data.fullName !== undefined) {
        req.input('fullName', sql.NVarChar(100), data.fullName.trim());
        setClauses.push('fullName = @fullName');
      }
      if (data.phone !== undefined) {
        req.input('phone', sql.NVarChar(20), data.phone.trim());
        setClauses.push('phone = @phone');
      }
      if (data.email !== undefined) {
        req.input('email', sql.NVarChar(100), data.email ? data.email.trim() : null);
        setClauses.push('email = @email');
      }
      if (data.role !== undefined) {
        req.input('role', sql.NVarChar(20), data.role);
        setClauses.push('role = @role');
      }
      if (data.branchId !== undefined) {
        req.input('branchId', sql.Int, data.branchId !== null ? Number(data.branchId) : null);
        setClauses.push('branchId = @branchId');
      }
      if (data.isActive !== undefined) {
        req.input('isActive', sql.Bit, data.isActive ? 1 : 0);
        setClauses.push('isActive = @isActive');
      }
      if (data.password && data.password.trim().length > 0) {
        const hashedPassword = await bcrypt.hash(data.password.trim(), 12);
        req.input('password', sql.NVarChar(255), hashedPassword);
        setClauses.push('password = @password');
      }

      if ((data.password && data.password.trim().length > 0) || data.isActive === false || data.role !== undefined) {
        setClauses.push('tokenVersion = ISNULL(tokenVersion, 1) + 1');
      }

      if (setClauses.length === 0) {
        return await getUserById(userId);
      }

      const res = await req.query(`
        UPDATE Users
        SET ${setClauses.join(', ')}
        OUTPUT INSERTED.id, INSERTED.username, INSERTED.fullName, INSERTED.email, INSERTED.phone, INSERTED.address, INSERTED.role, INSERTED.branchId, ISNULL(INSERTED.isActive, 1) AS isActive, ISNULL(INSERTED.tokenVersion, 1) AS tokenVersion, CAST(ISNULL(INSERTED.walletBalance, 0) AS BIGINT) AS walletBalance, INSERTED.createdAt
        WHERE id = @userId
      `);
      if (res.recordset && res.recordset[0]) {
        return normalizeUserRow(res.recordset[0]);
      }
    }
  } catch (err) {
    console.error('Error updating internal user:', err);
    throw err;
  }

  const inMem = inMemoryUsers.find((u) => u.id === userId);
  if (inMem) {
    if (data.fullName !== undefined) inMem.fullName = data.fullName;
    if (data.phone !== undefined) inMem.phone = data.phone;
    if (data.email !== undefined) inMem.email = data.email;
    if (data.role !== undefined) inMem.role = data.role;
    if (data.branchId !== undefined) inMem.branchId = data.branchId;
    if (data.isActive !== undefined) inMem.isActive = data.isActive;
    if (data.password && data.password.trim()) {
      (inMem as any).password = await bcrypt.hash(data.password.trim(), 12);
    }
    if ((data.password && data.password.trim()) || data.isActive === false || data.role !== undefined) {
      (inMem as any).tokenVersion = ((inMem as any).tokenVersion ?? 1) + 1;
    }
    const { password, ...safeU } = inMem as any;
    return normalizeUserRow(safeU);
  }
  return null;
}

/**
 * Xóa tài khoản nhân viên (`staff`, `manager`) — gỡ tham chiếu `userId`/`hostUserId` ở các bảng liên quan
 * để giữ nguyên lịch sử đơn hàng, tin nhắn hỗ trợ và đánh giá trước khi xóa bản ghi User.
 */
export async function deleteInternalUser(userId: number): Promise<boolean> {
  try {
    const pool = await getCloudPool();
    if (pool) {
      const req = pool.request();
      req.input('userId', sql.Int, userId);
      await req.query(`
        UPDATE Orders SET userId = NULL WHERE userId = @userId;
        IF EXISTS (SELECT * FROM sys.tables WHERE name = 'SupportMessages')
          UPDATE SupportMessages SET userId = NULL WHERE userId = @userId;
        IF EXISTS (SELECT * FROM sys.tables WHERE name = 'Reviews')
          UPDATE Reviews SET userId = NULL WHERE userId = @userId;
        IF EXISTS (SELECT * FROM sys.tables WHERE name = 'GroupOrders')
          UPDATE GroupOrders SET hostUserId = NULL WHERE hostUserId = @userId;
        DELETE FROM Users WHERE id = @userId AND role IN ('staff', 'manager');
      `);
      return true;
    }
  } catch (err) {
    console.error('Error deleting internal user:', err);
    throw err;
  }
  const idx = inMemoryUsers.findIndex((u) => u.id === userId && (u.role === 'staff' || u.role === 'manager'));
  if (idx !== -1) {
    inMemoryUsers.splice(idx, 1);
    return true;
  }
  return false;
}

// ==========================================
// ĐÁNH GIÁ & XẾP HẠNG MÓN ĂN (Cloud SQL Server)
// ==========================================

/**
 * Lấy danh sách đánh giá của một món ăn theo `productId` (mới nhất lên đầu).
 */
export async function getReviewsByProduct(productId: number): Promise<Review[]> {
  try {
    const pool = await getCloudPool();
    if (pool) {
      const req = pool.request();
      req.input('prodId', sql.Int, productId);
      const res = await req.query(`
        SELECT id, productId, userId, customerName, rating, comment, orderCode, createdAt
        FROM Reviews
        WHERE productId = @prodId
        ORDER BY id DESC
      `);
      return res.recordset || [];
    }
  } catch (err) {
    console.error('Error fetching reviews from cloud:', err);
  }
  return [];
}

/**
 * Kiểm tra người dùng (hoặc mã đơn hàng khách vãng lai) đã mua món ăn `productId` trong một đơn `Completed` hay chưa,
 * đảm bảo chỉ người đã thưởng thức món mới được phép gửi đánh giá.
 */
export async function hasUserOrderedProduct(
  productId: number,
  userId?: number | null,
  orderCode?: string | null
): Promise<boolean> {
  if (!userId && !orderCode) return false;
  try {
    const pool = await getCloudPool();
    if (pool) {
      const req = pool.request();
      req.input('prodId', sql.Int, productId);
      let whereClause = '';
      if (userId && orderCode) {
        req.input('userId', sql.Int, userId);
        req.input('orderCode', sql.NVarChar(50), orderCode);
        whereClause = '(o.userId = @userId AND o.orderCode = @orderCode)';
      } else if (userId) {
        req.input('userId', sql.Int, userId);
        whereClause = 'o.userId = @userId';
      } else if (orderCode) {
        req.input('orderCode', sql.NVarChar(50), orderCode);
        whereClause = '(o.orderCode = @orderCode AND o.userId IS NULL)';
      }

      const res = await req.query(`
        SELECT TOP 1 1 AS hasOrdered
        FROM Orders o
        JOIN OrderItems oi ON o.id = oi.orderId
        WHERE oi.productId = @prodId
          AND o.status = 'Completed'
          AND ${whereClause}
      `);
      return Boolean(res.recordset && res.recordset.length > 0);
    }
  } catch (err) {
    console.error('Error checking user order history:', err);
  }

  // Fallback in-memory
  return inMemoryOrders.some((o) => canUserReviewOrder(o, productId, userId, orderCode));
}

/**
 * Lấy đánh giá hiện có của người dùng (hoặc theo `orderCode`) đối với một món ăn cụ thể.
 */
export async function getUserReview(
  productId: number,
  userId?: number | null,
  orderCode?: string | null
): Promise<Review | null> {
  if (!userId && !orderCode) return null;
  try {
    const pool = await getCloudPool();
    if (pool) {
      const req = pool.request();
      req.input('prodId', sql.Int, productId);
      let whereClause = '';
      if (userId && orderCode) {
        req.input('userId', sql.Int, userId);
        req.input('orderCode', sql.NVarChar(50), orderCode);
        whereClause = '(r.userId = @userId OR r.orderCode = @orderCode)';
      } else if (userId) {
        req.input('userId', sql.Int, userId);
        whereClause = 'r.userId = @userId';
      } else if (orderCode) {
        req.input('orderCode', sql.NVarChar(50), orderCode);
        whereClause = 'r.orderCode = @orderCode';
      }

      const res = await req.query(`
        SELECT TOP 1 id, productId, userId, customerName, rating, comment, orderCode, createdAt
        FROM Reviews r
        WHERE r.productId = @prodId AND ${whereClause}
        ORDER BY r.id DESC
      `);
      if (res.recordset && res.recordset.length > 0) {
        return res.recordset[0];
      }
    }
  } catch (err) {
    console.error('Error getting user review:', err);
  }
  return null;
}

/**
 * Tạo mới hoặc cập nhật đánh giá món ăn (`upsert`), đồng thời tính lại điểm trung bình `rating` của món trong bảng `Products`.
 */
export async function upsertReview(data: {
  productId: number;
  userId?: number | null;
  customerName: string;
  rating: number;
  comment: string;
  orderCode?: string | null;
}): Promise<{ review: Review; isUpdate: boolean }> {
  try {
    const pool = await getCloudPool();
    if (pool) {
      const existing = await getUserReview(data.productId, data.userId, data.orderCode);

      const req = pool.request();
      req.input('prodId', sql.Int, data.productId);
      req.input('userId', sql.Int, data.userId || null);
      req.input('custName', sql.NVarChar(100), data.customerName);
      req.input('rating', sql.Int, data.rating);
      req.input('comment', sql.NVarChar(sql.MAX), data.comment);
      req.input('orderCode', sql.NVarChar(50), data.orderCode || null);

      if (existing) {
        req.input('existingId', sql.Int, existing.id);
        const res = await req.query(`
          UPDATE Reviews
          SET rating = @rating, comment = @comment, customerName = @custName, orderCode = COALESCE(@orderCode, orderCode)
          OUTPUT INSERTED.id, INSERTED.productId, INSERTED.userId, INSERTED.customerName, INSERTED.rating, INSERTED.comment, INSERTED.orderCode, INSERTED.createdAt
          WHERE id = @existingId;

          UPDATE Products
          SET rating = (SELECT ROUND(AVG(CAST(rating AS FLOAT)), 1) FROM Reviews WHERE productId = @prodId)
          WHERE id = @prodId;
        `);
        return {
          review: res.recordset[0] || { ...existing, rating: data.rating, comment: data.comment },
          isUpdate: true,
        };
      } else {
        const res = await req.query(`
          INSERT INTO Reviews (productId, userId, customerName, rating, comment, orderCode)
          OUTPUT INSERTED.id, INSERTED.productId, INSERTED.userId, INSERTED.customerName, INSERTED.rating, INSERTED.comment, INSERTED.orderCode, INSERTED.createdAt
          VALUES (@prodId, @userId, @custName, @rating, @comment, @orderCode);

          UPDATE Products
          SET rating = (SELECT ROUND(AVG(CAST(rating AS FLOAT)), 1) FROM Reviews WHERE productId = @prodId)
          WHERE id = @prodId;
        `);
        return {
          review: res.recordset[0],
          isUpdate: false,
        };
      }
    }
  } catch (err) {
    console.error('Error upserting review in cloud:', err);
    throw err;
  }

  return {
    review: {
      id: Date.now(),
      productId: data.productId,
      userId: data.userId || null,
      customerName: data.customerName,
      rating: data.rating,
      comment: data.comment,
      orderCode: data.orderCode || null,
      createdAt: new Date().toISOString(),
    },
    isUpdate: false,
  };
}

// ==========================================
// HỖ TRỢ TRỰC TUYẾN & KHIẾU NẠI (Cloud SQL Server)
// ==========================================

// Dữ liệu tin nhắn CSKH mẫu dự phòng trong bộ nhớ (chỉ dùng khi dev không kết nối DB)
let inMemorySupportMessages: SupportMessage[] = [
  {
    id: 1,
    orderCode: null,
    userId: null,
    senderRole: 'admin',
    senderName: 'NooNee CSKH',
    message: 'Chào mừng bạn đến với kênh hỗ trợ trực tuyến NooNee Food! Chúng mình luôn sẵn sàng lắng nghe mọi thắc mắc và hỗ trợ bạn nhanh nhất.',
    isComplaint: false,
    status: 'open',
    createdAt: new Date().toISOString(),
  }
];

/**
 * Lấy danh sách tin nhắn hỗ trợ/khiếu nại theo mã đơn hàng (`GENERAL` cho kênh chung) hoặc theo `userId`.
 */
export async function getSupportMessages(options?: { orderCode?: string; userId?: number }): Promise<SupportMessage[]> {
  try {
    const pool = await getCloudPool();
    if (pool) {
      let query = `
        SELECT id, orderCode, userId, senderRole, senderName, message, isComplaint, status, createdAt
        FROM SupportMessages
        WHERE 1=1
      `;
      const req = pool.request();
      if (options?.orderCode) {
        if (options.orderCode === 'GENERAL') {
          query += ` AND (orderCode IS NULL OR orderCode = 'GENERAL')`;
        } else {
          req.input('orderCode', sql.NVarChar(50), options.orderCode);
          query += ` AND orderCode = @orderCode`;
        }
      }
      if (options?.userId) {
        req.input('userId', sql.Int, options.userId);
        query += ` AND userId = @userId`;
      }
      query += ` ORDER BY id ASC`;
      const res = await req.query(query);
      return res.recordset || [];
    }
  } catch (err) {
    console.error('Error fetching support messages from cloud:', err);
    if (process.env.NODE_ENV === 'production') throw err;
  }
  if (process.env.NODE_ENV === 'production') throw new Error('Database unavailable for support messages');

  // Dự phòng in-memory cho môi trường phát triển
  let list = [...inMemorySupportMessages];
  if (options?.orderCode) {
    if (options.orderCode === 'GENERAL') {
      list = list.filter((m) => !m.orderCode || m.orderCode === 'GENERAL');
    } else {
      list = list.filter((m) => m.orderCode === options.orderCode);
    }
  }
  if (options?.userId) {
    list = list.filter((m) => m.userId === options.userId);
  }
  return list;
}

/**
 * Lưu tin nhắn mới vào cuộc hội thoại hỗ trợ/khiếu nại (`SupportMessages`).
 */
export async function createSupportMessage(data: {
  orderCode?: string | null;
  userId?: number | null;
  senderRole: 'customer' | 'admin';
  senderName: string;
  message: string;
  isComplaint?: boolean;
}): Promise<SupportMessage> {
  const cleanOrderCode = data.orderCode === 'GENERAL' ? null : (data.orderCode || null);
  const fallbackMsg: SupportMessage = {
    id: Date.now(),
    orderCode: cleanOrderCode,
    userId: data.userId || null,
    senderRole: data.senderRole,
    senderName: data.senderName,
    message: data.message,
    isComplaint: Boolean(data.isComplaint),
    status: 'open',
    createdAt: new Date().toISOString(),
  };

  try {
    const pool = await getCloudPool();
    if (pool) {
      const req = pool.request();
      req.input('orderCode', sql.NVarChar(50), cleanOrderCode);
      req.input('userId', sql.Int, data.userId || null);
      req.input('senderRole', sql.NVarChar(20), data.senderRole);
      req.input('senderName', sql.NVarChar(100), data.senderName);
      req.input('message', sql.NVarChar(sql.MAX), data.message);
      req.input('isComplaint', sql.Bit, data.isComplaint ? 1 : 0);

      const res = await req.query(`
        INSERT INTO SupportMessages (orderCode, userId, senderRole, senderName, message, isComplaint)
        OUTPUT INSERTED.id, INSERTED.orderCode, INSERTED.userId, INSERTED.senderRole, INSERTED.senderName, INSERTED.message, INSERTED.isComplaint, INSERTED.status, INSERTED.createdAt
        VALUES (@orderCode, @userId, @senderRole, @senderName, @message, @isComplaint)
      `);
      if (res.recordset && res.recordset[0]) {
        inMemorySupportMessages.push(res.recordset[0]);
        return res.recordset[0];
      }
    }
  } catch (err) {
    console.error('Error creating support message in cloud:', err);
    if (process.env.NODE_ENV === 'production') throw err;
  }
  if (process.env.NODE_ENV === 'production') throw new Error('Database unavailable for support message creation');

  inMemorySupportMessages.push(fallbackMsg);
  return fallbackMsg;
}

// ==========================================
// ĐẶT ĐƠN NHÓM (Group Orders)
// ==========================================

let inMemoryGroupOrders: GroupOrder[] = [];

/**
 * Khởi tạo phòng đặt đơn nhóm mới với mã mời ngẫu nhiên, gắn trưởng nhóm (Host) làm thành viên đầu tiên.
 */
export async function createGroupOrder(data: {
  hostName: string;
  hostUserId?: number | null;
  branchId?: number;
}): Promise<GroupOrder> {
  const code = generateGroupCode();
  const branchId = normalizeBranchId(data.branchId);
  const hostMember: GroupMember = {
    id: `host-${Date.now()}`,
    name: data.hostName.trim() || 'Trưởng nhóm',
    isHost: true,
    userId: data.hostUserId || null,
    joinedAt: new Date().toISOString(),
    items: [],
  };

  const newGroup: GroupOrder = {
    id: inMemoryGroupOrders.length + 1,
    code,
    hostName: data.hostName.trim() || 'Trưởng nhóm',
    hostUserId: data.hostUserId || null,
    branchId,
    status: 'active',
    members: [hostMember],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const enriched = computeGroupOrderStats(newGroup);

  if (mustUseDatabase()) {
    return await withRequiredCloudPool(async (pool) => {
      await ensureGroupSchema(pool);
      const req = pool.request();
      req.input('code', sql.NVarChar(50), code);
      req.input('hostName', sql.NVarChar(150), hostMember.name);
      req.input('hostUserId', sql.Int, data.hostUserId || null);
      req.input('branchId', sql.Int, branchId);
      req.input('membersData', sql.NVarChar(sql.MAX), JSON.stringify([hostMember]));
      const res = await req.query(`
        INSERT INTO GroupOrders (code, hostName, hostUserId, branchId, status, membersData, createdAt, updatedAt)
        OUTPUT INSERTED.id, INSERTED.code, INSERTED.hostName, INSERTED.hostUserId, ISNULL(INSERTED.branchId, 1) AS branchId, INSERTED.status, INSERTED.createdAt, INSERTED.updatedAt
        VALUES (@code, @hostName, @hostUserId, @branchId, 'active', @membersData, GETDATE(), GETDATE())
      `);
      if (res.recordset && res.recordset[0]) {
        enriched.id = res.recordset[0].id;
        enriched.branchId = normalizeBranchId(res.recordset[0].branchId);
      }
      inMemoryGroupOrders.unshift(enriched);
      return enriched;
    });
  }

  inMemoryGroupOrders.unshift(enriched);
  return enriched;
}

/**
 * Lấy thông tin phòng đặt đơn nhóm theo mã phòng `code` và tính toán lại các chỉ số thống kê (số người, tổng món, giảm giá nhóm).
 */
export async function getGroupOrderByCode(code: string): Promise<GroupOrder | null> {
  const cleanCode = (code || '').trim().toUpperCase();
  if (mustUseDatabase()) {
    return await withRequiredCloudPool(async (pool) => {
      await ensureGroupSchema(pool);
      const req = pool.request();
      req.input('code', sql.NVarChar(50), cleanCode);
      const res = await req.query(`
        SELECT id, code, hostName, hostUserId, ISNULL(branchId, 1) AS branchId, status, orderCode, membersData, createdAt, updatedAt
        FROM GroupOrders
        WHERE code = @code
      `);
      if (res.recordset && res.recordset[0]) {
        const row = res.recordset[0];
        let members: GroupMember[] = [];
        try {
          members = row.membersData ? JSON.parse(row.membersData) : [];
        } catch {
          members = [];
        }
        const group: GroupOrder = {
          id: row.id,
          code: row.code,
          hostName: row.hostName,
          hostUserId: row.hostUserId,
          branchId: normalizeBranchId(row.branchId),
          status: row.status,
          orderCode: row.orderCode,
          members,
          createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString(),
          updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : new Date().toISOString(),
        };
        const enriched = computeGroupOrderStats(group);
        const idx = inMemoryGroupOrders.findIndex(g => g.code === cleanCode);
        if (idx >= 0) inMemoryGroupOrders[idx] = enriched;
        else inMemoryGroupOrders.unshift(enriched);
        return enriched;
      }
      return null;
    });
  }

  const inMem = inMemoryGroupOrders.find(g => g.code === cleanCode);
  return inMem ? computeGroupOrderStats(inMem) : null;
}

/**
 * Lưu danh sách thành viên (và tùy chọn trạng thái phòng / mã đơn liên kết) của đơn nhóm vào CSDL.
 */
export async function saveGroupOrderMembers(
  code: string,
  members: GroupMember[],
  status?: 'active' | 'locked' | 'completed',
  orderCode?: string
): Promise<boolean> {
  const cleanCode = (code || '').trim().toUpperCase();
  const membersJson = JSON.stringify(members);

  const updateLocal = () => {
    const inMem = inMemoryGroupOrders.find(g => g.code === cleanCode);
    if (inMem) {
      inMem.members = members;
      if (status) inMem.status = status;
      if (orderCode) inMem.orderCode = orderCode;
      inMem.updatedAt = new Date().toISOString();
    }
  };

  if (mustUseDatabase()) {
    return await withRequiredCloudPool(async (pool) => {
      await ensureGroupSchema(pool);
      const req = pool.request();
      req.input('code', sql.NVarChar(50), cleanCode);
      req.input('membersData', sql.NVarChar(sql.MAX), membersJson);
      let sqlQuery = `UPDATE GroupOrders SET membersData = @membersData, updatedAt = GETDATE()`;
      if (status) {
        req.input('status', sql.NVarChar(50), status);
        sqlQuery += `, status = @status`;
      }
      if (orderCode) {
        req.input('orderCode', sql.NVarChar(50), orderCode);
        sqlQuery += `, orderCode = @orderCode`;
      }
      sqlQuery += ` WHERE code = @code`;
      const result = await req.query(sqlQuery);
      const saved = (result.rowsAffected?.[0] || 0) > 0;
      if (saved) updateLocal();
      return saved;
    });
  }

  updateLocal();
  return true;
}

/** Kết quả trả về nội bộ từ hàm `mutator` khi cập nhật đơn nhóm nguyên tử. */
type GroupMutationResult<T> = {
  ok: boolean;
  save?: boolean;
  nextStatus?: 'active' | 'locked' | 'completed';
  nextOrderCode?: string;
  payload: T;
};

/** Kết quả chuẩn hóa trả về cho API route khi thao tác trên phòng đơn nhóm. */
type GroupActionResult = {
  success: boolean;
  notFound?: boolean;
  status?: number;
  message?: string;
  group?: GroupOrder;
  member?: GroupMember;
};

/**
 * Thực thi thao tác đọc-sửa-ghi đơn nhóm theo cơ chế nguyên tử (atomic) với khóa `UPDLOCK, HOLDLOCK` trên SQL Server,
 * ngăn ngừa mất dữ liệu khi nhiều thành viên trong nhóm cùng chọn/xóa món đồng thời.
 */
async function mutateGroupOrderAtomic<T>(
  code: string,
  mutator: (group: GroupOrder | null) => GroupMutationResult<T>
): Promise<T> {
  const cleanCode = (code || '').trim().toUpperCase();

  if (mustUseDatabase()) {
    return await withRequiredCloudPool(async (pool) => {
      await ensureGroupSchema(pool);
      const tx = new sql.Transaction(pool);
      await tx.begin();
      try {
        const readReq = new sql.Request(tx);
        readReq.input('code', sql.NVarChar(50), cleanCode);
        const res = await readReq.query(`
          SELECT id, code, hostName, hostUserId, ISNULL(branchId, 1) AS branchId, status, orderCode, membersData, createdAt, updatedAt
          FROM GroupOrders WITH (UPDLOCK, HOLDLOCK)
          WHERE code = @code
        `);

        let group: GroupOrder | null = null;
        if (res.recordset && res.recordset[0]) {
          const row = res.recordset[0];
          let members: GroupMember[] = [];
          try {
            members = row.membersData ? JSON.parse(row.membersData) : [];
          } catch {
            members = [];
          }
          group = {
            id: row.id,
            code: row.code,
            hostName: row.hostName,
            hostUserId: row.hostUserId,
            branchId: normalizeBranchId(row.branchId),
            status: row.status,
            orderCode: row.orderCode,
            members,
            createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString(),
            updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : new Date().toISOString(),
          };
        }

        const mutation = mutator(group);
        if (!group || !mutation.ok || !mutation.save) {
          await tx.rollback();
          return mutation.payload;
        }

        const writeReq = new sql.Request(tx);
        writeReq.input('code', sql.NVarChar(50), cleanCode);
        writeReq.input('membersData', sql.NVarChar(sql.MAX), JSON.stringify(group.members || []));
        let sqlQuery = `UPDATE GroupOrders SET membersData = @membersData, updatedAt = GETDATE()`;
        if (mutation.nextStatus) {
          writeReq.input('status', sql.NVarChar(50), mutation.nextStatus);
          sqlQuery += `, status = @status`;
          group.status = mutation.nextStatus;
        }
        if (mutation.nextOrderCode) {
          writeReq.input('orderCode', sql.NVarChar(50), mutation.nextOrderCode);
          sqlQuery += `, orderCode = @orderCode`;
          group.orderCode = mutation.nextOrderCode;
        }
        sqlQuery += ` WHERE code = @code`;
        await writeReq.query(sqlQuery);
        await tx.commit();

        group.updatedAt = new Date().toISOString();
        const enriched = computeGroupOrderStats(group);
        const idx = inMemoryGroupOrders.findIndex((g) => g.code === cleanCode);
        if (idx >= 0) inMemoryGroupOrders[idx] = enriched;
        else inMemoryGroupOrders.unshift(enriched);

        return mutation.payload;
      } catch (err) {
        try {
          await tx.rollback();
        } catch {
          // Bỏ qua lỗi rollback nếu transaction đã tự đóng
        }
        throw err;
      }
    });
  }

  // Chế độ dev không dùng DB: sao chép dữ liệu phòng tạm trong bộ nhớ để thực thi mutator an toàn
  const existing = inMemoryGroupOrders.find((g) => g.code === cleanCode) || null;
  const workingCopy: GroupOrder | null = existing
    ? {
        ...existing,
        branchId: normalizeBranchId(existing.branchId),
        members: (existing.members || []).map((m) => ({
          ...m,
          items: (m.items || []).map((it) => ({ ...it })),
        })),
      }
    : null;

  const mutation = mutator(workingCopy);
  if (workingCopy && mutation.ok && mutation.save) {
    if (mutation.nextStatus) workingCopy.status = mutation.nextStatus;
    if (mutation.nextOrderCode) workingCopy.orderCode = mutation.nextOrderCode;
    workingCopy.updatedAt = new Date().toISOString();
    const enriched = computeGroupOrderStats(workingCopy);
    const idx = inMemoryGroupOrders.findIndex((g) => g.code === cleanCode);
    if (idx >= 0) inMemoryGroupOrders[idx] = enriched;
  }
  return mutation.payload;
}

/**
 * Cho phép người dùng tham gia (hoặc cập nhật tên khi vào lại) một phòng đơn nhóm đang ở trạng thái `active`.
 * Giới hạn tối đa `MAX_GROUP_MEMBERS` thành viên và bảo vệ chống chiếm quyền thành viên của `userId` khác.
 */
export async function joinGroupOrder(
  code: string,
  memberName: string,
  userId?: number | null,
  memberId?: string
): Promise<GroupActionResult> {
  return await mutateGroupOrderAtomic<GroupActionResult>(code, (group) => {
    if (!group) {
      return { ok: false, payload: { success: false, notFound: true, message: 'Không tìm thấy nhóm với mã này' } };
    }
    if (group.status !== 'active') {
      return { ok: false, payload: { success: false, status: 409, message: 'Nhóm này đã bị khóa hoặc đã hoàn tất đơn hàng' } };
    }

    const name = memberName.trim();
    if (!name) {
      return { ok: false, payload: { success: false, status: 400, message: 'Vui lòng nhập tên của bạn' } };
    }

    // Ưu tiên khớp theo userId đã đăng nhập, hoặc theo memberId chưa gắn tài khoản (tuyệt đối không ghi đè thành viên thuộc userId khác)
    let existingMember = group.members.find((m) => Boolean(userId && m.userId === userId));
    if (!existingMember && memberId) {
      existingMember = group.members.find((m) => m.id === memberId && !m.userId);
    }

    if (existingMember) {
      existingMember.name = name;
      if (userId && !existingMember.userId) existingMember.userId = userId;
      return {
        ok: true,
        save: true,
        payload: { success: true, group: computeGroupOrderStats(group), member: existingMember },
      };
    }

    if (group.members.length >= MAX_GROUP_MEMBERS) {
      return { ok: false, payload: { success: false, status: 400, message: `Nhóm đã đạt số lượng tối đa (${MAX_GROUP_MEMBERS} người)` } };
    }

    const newMember: GroupMember = {
      id: `mem-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      name,
      isHost: false,
      userId: userId || null,
      joinedAt: new Date().toISOString(),
      items: [],
    };

    group.members.push(newMember);
    return {
      ok: true,
      save: true,
      payload: { success: true, group: computeGroupOrderStats(group), member: newMember },
    };
  });
}

/**
 * Thêm, xóa hoặc cập nhật số lượng món của một thành viên trong phòng đơn nhóm (`active`).
 * Phân quyền: chỉ chính thành viên đó hoặc Trưởng nhóm (Host) mới được chỉnh sửa phần món.
 */
export async function updateGroupMemberItem(
  code: string,
  memberId: string,
  action: 'add' | 'remove' | 'update_qty',
  itemData: {
    itemId?: string;
    productId?: number;
    productName?: string;
    price?: number;
    quantity?: number;
    toppings?: any[] | string;
    note?: string;
  },
  requesterMemberId?: string
): Promise<GroupActionResult> {
  return await mutateGroupOrderAtomic<GroupActionResult>(code, (group) => {
    if (!group) {
      return { ok: false, payload: { success: false, notFound: true, message: 'Không tìm thấy nhóm' } };
    }

    if (group.status !== 'active') {
      return { ok: false, payload: { success: false, status: 409, message: 'Nhóm đang bị khóa hoặc đã hoàn tất, không thể chỉnh sửa món' } };
    }

    // Kiểm tra phân quyền: Chỉ chính thành viên đó hoặc Trưởng nhóm (Host) mới được sửa món
    if (requesterMemberId && requesterMemberId !== memberId) {
      const requester = group.members.find(m => m.id === requesterMemberId);
      if (!requester?.isHost) {
        return { ok: false, payload: { success: false, status: 403, message: 'Bạn không có quyền chỉnh sửa phần ăn của thành viên khác' } };
      }
    }

    const member = group.members.find(m => m.id === memberId);
    if (!member) {
      return { ok: false, payload: { success: false, status: 404, message: 'Thành viên không thuộc nhóm này' } };
    }

    if (!member.items) member.items = [];

    if (action === 'add') {
      if (!itemData.productId || !itemData.productName || itemData.price === undefined || itemData.price === null) {
        return { ok: false, payload: { success: false, status: 400, message: 'Dữ liệu món ăn không hợp lệ' } };
      }
      const rawQty = itemData.quantity === undefined ? 1 : itemData.quantity;
      const parsedQty =
        rawQty === null ||
        typeof rawQty === 'boolean' ||
        (typeof rawQty === 'string' && String(rawQty).trim() === '')
          ? NaN
          : Number(rawQty);
      if (!Number.isFinite(parsedQty) || !Number.isInteger(parsedQty) || parsedQty < 1) {
        return { ok: false, payload: { success: false, status: 400, message: 'Số lượng món không hợp lệ.' } };
      }
      const qty = Math.min(99, Math.floor(parsedQty));
      const toppingsStr = typeof itemData.toppings === 'string' ? itemData.toppings : JSON.stringify(itemData.toppings || []);
      const noteStr = (itemData.note || '').trim();

      const existingIdx = member.items.findIndex(it =>
        it.productId === itemData.productId &&
        (it.toppings || '') === toppingsStr &&
        (it.note || '') === noteStr
      );

      if (existingIdx >= 0) {
        member.items[existingIdx].quantity = Math.min(99, member.items[existingIdx].quantity + qty);
        member.items[existingIdx].total = member.items[existingIdx].price * member.items[existingIdx].quantity;
      } else {
        const newItem: GroupMemberItem = {
          id: `item-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          productId: itemData.productId,
          productName: itemData.productName,
          price: itemData.price,
          quantity: qty,
          toppings: toppingsStr,
          note: noteStr,
          total: itemData.price * qty,
        };
        member.items.push(newItem);
      }
    } else if (action === 'remove') {
      if (!itemData.itemId) {
        return { ok: false, payload: { success: false, status: 400, message: 'Thiếu mã món cần xóa' } };
      }
      member.items = member.items.filter(it => it.id !== itemData.itemId);
    } else if (action === 'update_qty') {
      if (!itemData.itemId) {
        return { ok: false, payload: { success: false, status: 400, message: 'Thiếu mã món cần cập nhật' } };
      }
      const rawQty = itemData.quantity;
      const parsedQty =
        rawQty === undefined ||
        rawQty === null ||
        typeof rawQty === 'boolean' ||
        (typeof rawQty === 'string' && String(rawQty).trim() === '')
          ? NaN
          : Number(rawQty);
      if (!Number.isFinite(parsedQty)) {
        return { ok: false, payload: { success: false, status: 400, message: 'Số lượng món không hợp lệ.' } };
      }
      const item = member.items.find(it => it.id === itemData.itemId);
      if (item) {
        const newQty = Math.min(99, Math.floor(parsedQty));
        if (newQty <= 0) {
          member.items = member.items.filter(it => it.id !== itemData.itemId);
        } else {
          item.quantity = newQty;
          item.total = item.price * newQty;
        }
      }
    }

    return { ok: true, save: true, payload: { success: true, group: computeGroupOrderStats(group) } };
  });
}

/**
 * Xóa một thành viên (không phải Trưởng nhóm) khỏi phòng đơn nhóm đang hoạt động;
 * chỉ chính thành viên đó tự rời phòng hoặc Trưởng nhóm mới có quyền xóa.
 */
export async function removeGroupMember(
  code: string,
  memberIdToRemove: string,
  requesterMemberId?: string
): Promise<GroupActionResult> {
  return await mutateGroupOrderAtomic<GroupActionResult>(code, (group) => {
    if (!group) return { ok: false, payload: { success: false, notFound: true, message: 'Không tìm thấy nhóm' } };
    if (group.status !== 'active') {
      return { ok: false, payload: { success: false, status: 409, message: 'Nhóm đang bị khóa hoặc đã hoàn tất, không thể thay đổi thành viên' } };
    }

    const memberToRemove = group.members.find(m => m.id === memberIdToRemove);
    if (!memberToRemove) return { ok: false, payload: { success: false, status: 404, message: 'Thành viên không tồn tại trong nhóm' } };
    if (memberToRemove.isHost) return { ok: false, payload: { success: false, status: 400, message: 'Không thể xóa trưởng nhóm khỏi phòng' } };

    if (requesterMemberId) {
      const requester = group.members.find(m => m.id === requesterMemberId);
      if (!requester?.isHost && requesterMemberId !== memberIdToRemove) {
        return { ok: false, payload: { success: false, status: 403, message: 'Bạn không có quyền xóa thành viên này' } };
      }
    }

    group.members = group.members.filter(m => m.id !== memberIdToRemove);
    return { ok: true, save: true, payload: { success: true, group: computeGroupOrderStats(group) } };
  });
}

/**
 * Khóa phòng đơn nhóm (`active` -> `locked`) để Trưởng nhóm tiến hành thanh toán.
 * Yêu cầu tối thiểu `MIN_GROUP_MEMBERS` thành viên và tổng số lượng món > 0.
 */
export async function lockGroupOrder(
  code: string,
  requesterMemberId?: string,
  requesterUserId?: number | null
): Promise<GroupActionResult> {
  return await mutateGroupOrderAtomic<GroupActionResult>(code, (group) => {
    if (!group) return { ok: false, payload: { success: false, notFound: true, message: 'Không tìm thấy nhóm' } };
    if (group.status === 'completed') {
      return { ok: false, payload: { success: false, status: 409, message: 'Đơn nhóm đã hoàn tất thanh toán' } };
    }

    if (requesterMemberId || requesterUserId) {
      const isHost =
        (requesterMemberId && group.members.some(m => m.id === requesterMemberId && m.isHost)) ||
        (requesterUserId && group.hostUserId === requesterUserId);
      if (!isHost) {
        return { ok: false, payload: { success: false, status: 403, message: 'Chỉ trưởng nhóm mới có quyền khóa chốt đơn nhóm' } };
      }
    }

    if (group.members.length < MIN_GROUP_MEMBERS) {
      return { ok: false, payload: { success: false, status: 400, message: `Nhóm cần tối thiểu ${MIN_GROUP_MEMBERS} người để đặt đơn nhóm!` } };
    }

    const enriched = computeGroupOrderStats(group);
    if ((enriched.totalQuantity || 0) === 0) {
      return { ok: false, payload: { success: false, status: 400, message: 'Nhóm chưa chọn món ăn nào!' } };
    }

    group.status = 'locked';
    return {
      ok: true,
      save: true,
      nextStatus: 'locked',
      payload: { success: true, group: computeGroupOrderStats(group) },
    };
  });
}

/**
 * Mở khóa lại phòng đơn nhóm (`locked` -> `active`) cho phép thành viên tiếp tục chỉnh sửa món (chỉ Trưởng nhóm thực hiện).
 */
export async function unlockGroupOrder(
  code: string,
  requesterMemberId?: string,
  requesterUserId?: number | null
): Promise<GroupActionResult> {
  return await mutateGroupOrderAtomic<GroupActionResult>(code, (group) => {
    if (!group) return { ok: false, payload: { success: false, notFound: true, message: 'Không tìm thấy nhóm' } };
    if (group.status === 'completed') {
      return { ok: false, payload: { success: false, status: 409, message: 'Đơn nhóm đã hoàn tất thanh toán, không thể mở lại' } };
    }

    if (requesterMemberId || requesterUserId) {
      const isHost =
        (requesterMemberId && group.members.some(m => m.id === requesterMemberId && m.isHost)) ||
        (requesterUserId && group.hostUserId === requesterUserId);
      if (!isHost) {
        return { ok: false, payload: { success: false, status: 403, message: 'Chỉ trưởng nhóm mới có quyền mở khóa lại phòng' } };
      }
    }

    group.status = 'active';
    return {
      ok: true,
      save: true,
      nextStatus: 'active',
      payload: { success: true, group: computeGroupOrderStats(group) },
    };
  });
}

/**
 * Đánh dấu đơn nhóm đã hoàn tất thanh toán (`completed`) và gắn mã đơn hàng chính thức `orderCode`.
 */
export async function completeGroupOrder(code: string, orderCode: string): Promise<boolean> {
  return await mutateGroupOrderAtomic(code, (group) => {
    if (!group) return { ok: false, payload: false };
    group.status = 'completed';
    group.orderCode = orderCode;
    return { ok: true, save: true, nextStatus: 'completed', nextOrderCode: orderCode, payload: true };
  });
}

// ==========================================
// API QUẢN LÝ MÃ GIẢM GIÁ / VOUCHER (Chỉ dùng CSDL)
// ==========================================

/**
 * Chuẩn hóa cột `expiryDate` đọc từ SQL Server (`DATE` -> `Date` object hoặc chuỗi ISO) về chuỗi `YYYY-MM-DD`.
 */
function normalizeDbCouponExpiry(raw: unknown): string | undefined {
  if (!raw) return undefined;
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? undefined : raw.toISOString().slice(0, 10);
  }
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s) return undefined;
    if (/^\d{4}-\d{2}-\d{2}T/.test(s)) return s.slice(0, 10);
    return s;
  }
  return undefined;
}

/**
 * Chuẩn hóa ngày hết hạn đầu vào (hỗ trợ cả `DD/MM/YYYY` lẫn `YYYY-MM-DD...`) sang `YYYY-MM-DD` để lưu an toàn vào cột `DATE` của SQL Server.
 */
function toSqlCouponDateInput(raw?: string | Date | null): string | null {
  const norm = normalizeDbCouponExpiry(raw);
  if (!norm) return null;
  const vn = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(norm);
  if (vn) {
    return `${vn[3]}-${vn[2].padStart(2, '0')}-${vn[1].padStart(2, '0')}`;
  }
  return norm;
}

/**
 * Lấy danh sách mã giảm giá / freeship từ bảng `Coupons`, hỗ trợ lọc theo trạng thái hoạt động và loại mã.
 */
export async function getCoupons(options?: { activeOnly?: boolean; type?: string }): Promise<Coupon[]> {
  const pool = await getCloudPool();
  if (!pool) {
    throw new Error('Chưa thể kết nối tới cơ sở dữ liệu SQL Server. Vui lòng kiểm tra kết nối CSDL.');
  }

  let query = `
    SELECT id, code, name, description, discountType, 
           CAST(discountValue AS BIGINT) AS discountValue, 
           CAST(minOrderAmount AS BIGINT) AS minOrderAmount, 
           CAST(maxDiscountAmount AS BIGINT) AS maxDiscountAmount,
           requiresVietQR, forNewUserOnly, badge, minTier, 
           expiryDate, usageLimit, usedCount, categoryExclusive, 
           isOneTimeUse, isActive, couponType, createdAt
    FROM Coupons WITH (NOLOCK)
    WHERE 1=1
  `;
  const req = pool.request();
  if (options?.activeOnly) {
    query += ` AND (isActive = 1 OR isActive IS NULL)`;
  }
  if (options?.type) {
    req.input('type', sql.NVarChar(50), options.type);
    query += ` AND couponType = @type`;
  }
  query += ` ORDER BY id ASC`;
  const result = await req.query(query);
  if (result.recordset) {
    return result.recordset.map((r: any) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      description: r.description || '',
      discountType: r.discountType === 'percentage' ? 'percentage' : 'fixed',
      discountValue: Number(r.discountValue) || 0,
      minOrderAmount: Number(r.minOrderAmount) || 0,
      maxDiscountAmount: r.maxDiscountAmount != null ? Number(r.maxDiscountAmount) : undefined,
      requiresVietQR: Boolean(r.requiresVietQR),
      forNewUserOnly: Boolean(r.forNewUserOnly),
      badge: r.badge || undefined,
      minTier: r.minTier || undefined,
      expiryDate: normalizeDbCouponExpiry(r.expiryDate),
      usageLimit: Number(r.usageLimit) || 100,
      usedCount: Number(r.usedCount) || 0,
      categoryExclusive: r.categoryExclusive || 'all',
      isOneTimeUse: Boolean(r.isOneTimeUse),
      isActive: r.isActive !== false && r.isActive !== 0,
      couponType: r.couponType || 'food_discount',
      createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : undefined,
    }));
  }

  return [];
}

/**
 * Tìm thông tin chi tiết một mã giảm giá theo `code` (không phân biệt hoa thường).
 */
export async function getCouponByCode(code: string): Promise<Coupon | null> {
  const clean = (code || '').trim().toUpperCase();
  if (!clean) return null;

  return await withCloudRetry(
    async (pool) => {
      const req = pool.request();
      req.input('code', sql.NVarChar(50), clean);
      const res = await req.query(`
        SELECT TOP 1 id, code, name, description, discountType, 
               CAST(discountValue AS BIGINT) AS discountValue, 
               CAST(minOrderAmount AS BIGINT) AS minOrderAmount, 
               CAST(maxDiscountAmount AS BIGINT) AS maxDiscountAmount,
               requiresVietQR, forNewUserOnly, badge, minTier, 
               expiryDate, usageLimit, usedCount, categoryExclusive, 
               isOneTimeUse, isActive, couponType, createdAt
        FROM Coupons WITH (NOLOCK)
        WHERE UPPER(code) = UPPER(@code)
      `);
      if (res.recordset && res.recordset[0]) {
        const r = res.recordset[0];
        return {
          id: r.id,
          code: r.code,
          name: r.name,
          description: r.description || '',
          discountType: r.discountType === 'percentage' ? 'percentage' : 'fixed',
          discountValue: Number(r.discountValue) || 0,
          minOrderAmount: Number(r.minOrderAmount) || 0,
          maxDiscountAmount: r.maxDiscountAmount != null ? Number(r.maxDiscountAmount) : undefined,
          requiresVietQR: Boolean(r.requiresVietQR),
          forNewUserOnly: Boolean(r.forNewUserOnly),
          badge: r.badge || undefined,
          minTier: r.minTier || undefined,
          expiryDate: normalizeDbCouponExpiry(r.expiryDate),
          usageLimit: Number(r.usageLimit) || 100,
          usedCount: Number(r.usedCount) || 0,
          categoryExclusive: r.categoryExclusive || 'all',
          isOneTimeUse: Boolean(r.isOneTimeUse),
          isActive: r.isActive !== false && r.isActive !== 0,
          couponType: r.couponType || 'food_discount',
          createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : undefined,
        };
      }
      return null;
    },
    { maxRetries: 1, backoffMs: 300, throwIfUnavailable: true }
  );
}

/**
 * Tạo mới hoặc cập nhật (upsert) một mã giảm giá/freeship trong bảng `Coupons`.
 */
export async function createCoupon(data: Coupon): Promise<Coupon> {
  const cleanCode = data.code.trim().toUpperCase();

  const pool = await getCloudPool();
  if (!pool) {
    throw new Error('Không thể kết nối cơ sở dữ liệu để tạo mã giảm giá');
  }

  const req = pool.request();
  req.input('code', sql.NVarChar(50), cleanCode);
  req.input('name', sql.NVarChar(255), data.name.trim());
  req.input('desc', sql.NVarChar(500), data.description ? data.description.trim() : null);
  req.input('discountType', sql.NVarChar(50), data.discountType || 'fixed');
  req.input('discountValue', sql.Decimal(18, 0), Number(data.discountValue) || 0);
  req.input('minOrderAmount', sql.Decimal(18, 0), Number(data.minOrderAmount) || 0);
  req.input('maxDiscountAmount', sql.Decimal(18, 0), data.maxDiscountAmount ? Number(data.maxDiscountAmount) : null);
  req.input('requiresVietQR', sql.Bit, data.requiresVietQR ? 1 : 0);
  req.input('forNewUserOnly', sql.Bit, data.forNewUserOnly ? 1 : 0);
  req.input('badge', sql.NVarChar(100), data.badge || null);
  req.input('minTier', sql.NVarChar(50), data.minTier || null);
  req.input('expiryDate', sql.NVarChar(50), toSqlCouponDateInput(data.expiryDate));
  req.input('usageLimit', sql.Int, Number(data.usageLimit) || 100);
  req.input('usedCount', sql.Int, Number(data.usedCount) || 0);
  req.input('categoryExclusive', sql.NVarChar(50), data.categoryExclusive || 'all');
  req.input('isOneTimeUse', sql.Bit, data.isOneTimeUse ? 1 : 0);
  req.input('isActive', sql.Bit, data.isActive !== false ? 1 : 0);
  req.input('couponType', sql.NVarChar(50), data.couponType || 'food_discount');

  const res = await req.query(`
    IF EXISTS (SELECT 1 FROM Coupons WHERE UPPER(code) = UPPER(@code))
    BEGIN
      UPDATE Coupons SET
        name = @name,
        description = @desc,
        discountType = @discountType,
        discountValue = @discountValue,
        minOrderAmount = @minOrderAmount,
        maxDiscountAmount = @maxDiscountAmount,
        requiresVietQR = @requiresVietQR,
        forNewUserOnly = @forNewUserOnly,
        badge = @badge,
        minTier = @minTier,
        expiryDate = @expiryDate,
        usageLimit = @usageLimit,
        categoryExclusive = @categoryExclusive,
        isOneTimeUse = @isOneTimeUse,
        isActive = @isActive,
        couponType = @couponType
      OUTPUT INSERTED.id, INSERTED.code, INSERTED.name, INSERTED.description, INSERTED.discountType,
             CAST(INSERTED.discountValue AS BIGINT) AS discountValue,
             CAST(INSERTED.minOrderAmount AS BIGINT) AS minOrderAmount,
             CAST(INSERTED.maxDiscountAmount AS BIGINT) AS maxDiscountAmount,
             INSERTED.requiresVietQR, INSERTED.forNewUserOnly, INSERTED.badge, INSERTED.minTier,
             INSERTED.expiryDate, INSERTED.usageLimit, INSERTED.usedCount, INSERTED.categoryExclusive,
             INSERTED.isOneTimeUse, INSERTED.isActive, INSERTED.couponType, INSERTED.createdAt
      WHERE UPPER(code) = UPPER(@code)
    END
    ELSE
    BEGIN
      INSERT INTO Coupons (code, name, description, discountType, discountValue, minOrderAmount, maxDiscountAmount, requiresVietQR, forNewUserOnly, badge, minTier, expiryDate, usageLimit, usedCount, categoryExclusive, isOneTimeUse, isActive, couponType)
      OUTPUT INSERTED.id, INSERTED.code, INSERTED.name, INSERTED.description, INSERTED.discountType,
             CAST(INSERTED.discountValue AS BIGINT) AS discountValue,
             CAST(INSERTED.minOrderAmount AS BIGINT) AS minOrderAmount,
             CAST(INSERTED.maxDiscountAmount AS BIGINT) AS maxDiscountAmount,
             INSERTED.requiresVietQR, INSERTED.forNewUserOnly, INSERTED.badge, INSERTED.minTier,
             INSERTED.expiryDate, INSERTED.usageLimit, INSERTED.usedCount, INSERTED.categoryExclusive,
             INSERTED.isOneTimeUse, INSERTED.isActive, INSERTED.couponType, INSERTED.createdAt
      VALUES (@code, @name, @desc, @discountType, @discountValue, @minOrderAmount, @maxDiscountAmount, @requiresVietQR, @forNewUserOnly, @badge, @minTier, @expiryDate, @usageLimit, @usedCount, @categoryExclusive, @isOneTimeUse, @isActive, @couponType)
    END
  `);

  if (res.recordset && res.recordset[0]) {
    const r = res.recordset[0];
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      description: r.description || '',
      discountType: r.discountType === 'percentage' ? 'percentage' : 'fixed',
      discountValue: Number(r.discountValue) || 0,
      minOrderAmount: Number(r.minOrderAmount) || 0,
      maxDiscountAmount: r.maxDiscountAmount != null ? Number(r.maxDiscountAmount) : undefined,
      requiresVietQR: Boolean(r.requiresVietQR),
      forNewUserOnly: Boolean(r.forNewUserOnly),
      badge: r.badge || undefined,
      minTier: r.minTier || undefined,
      expiryDate: normalizeDbCouponExpiry(r.expiryDate),
      usageLimit: Number(r.usageLimit) || 100,
      usedCount: Number(r.usedCount) || 0,
      categoryExclusive: r.categoryExclusive || 'all',
      isOneTimeUse: Boolean(r.isOneTimeUse),
      isActive: r.isActive !== false && r.isActive !== 0,
      couponType: r.couponType || 'food_discount',
      createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : undefined,
    };
  }

  throw new Error('Không thể lưu mã giảm giá vào cơ sở dữ liệu');
}

/**
 * Xóa vĩnh viễn mã giảm giá khỏi bảng `Coupons` theo mã `code`.
 */
export async function deleteCoupon(code: string): Promise<boolean> {
  const clean = code.trim().toUpperCase();
  try {
    const pool = await getCloudPool();
    if (pool) {
      const req = pool.request();
      req.input('code', sql.NVarChar(50), clean);
      await req.query(`DELETE FROM Coupons WHERE UPPER(code) = UPPER(@code)`);
      return true;
    }
  } catch (err) {
    console.error('Error deleting coupon from database:', err);
  }
  return false;
}

// ============================================================================
// GIỎ HÀNG THEO TÀI KHOẢN & CƠ SỞ (Cart & CartItems)
// Mỗi cặp (userId, branchId) sở hữu 1 giỏ hàng tách biệt trong bảng Cart.
// ============================================================================

/**
 * Cấu trúc một dòng sản phẩm lưu trong giỏ hàng của người dùng tại SQL Server / bộ nhớ tạm.
 */
export interface StoredCartItem {
  cartItemId: string;
  productId: number;
  quantity: number;
  selectedToppings: { id: string | number; name: string; price: number }[];
  note: string;
}

// Bộ nhớ đệm dự phòng khi không kết nối được SQL Server (key = `${userId}_${branchId}`)
const inMemoryCarts = new Map<string, StoredCartItem[]>();

/**
 * Đảm bảo cặp bảng `Cart` và `CartItems` (cùng khóa duy nhất theo `userId + branchId`) tồn tại trên SQL Server.
 */
async function ensureCartTables(pool: any): Promise<void> {
  if (!pool) return;
  if (globalThis._sqlCartTablesPromise) return globalThis._sqlCartTablesPromise;
  globalThis._sqlCartTablesPromise = (async () => {
    try {
      await pool.request().query(`
        IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'Cart')
        BEGIN
          CREATE TABLE Cart (
            id INT IDENTITY(1,1) PRIMARY KEY,
            userId INT NOT NULL,
            branchId INT NOT NULL DEFAULT 1,
            createdAt DATETIME NOT NULL DEFAULT GETDATE(),
            updatedAt DATETIME NOT NULL DEFAULT GETDATE(),
            CONSTRAINT UQ_Cart_User_Branch UNIQUE (userId, branchId),
            CONSTRAINT FK_Cart_Users FOREIGN KEY (userId) REFERENCES Users(id) ON DELETE CASCADE
          );
        END;

        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Cart') AND name = 'branchId')
          EXEC('ALTER TABLE Cart ADD branchId INT NOT NULL CONSTRAINT DF_Cart_BranchId DEFAULT 1 WITH VALUES');

        IF EXISTS (SELECT * FROM sys.key_constraints WHERE name = 'UQ_Cart_UserId' AND parent_object_id = OBJECT_ID('Cart'))
          EXEC('ALTER TABLE Cart DROP CONSTRAINT UQ_Cart_UserId');

        IF NOT EXISTS (SELECT * FROM sys.key_constraints WHERE name = 'UQ_Cart_User_Branch' AND parent_object_id = OBJECT_ID('Cart'))
          EXEC('ALTER TABLE Cart ADD CONSTRAINT UQ_Cart_User_Branch UNIQUE (userId, branchId)');

        IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'CartItems')
        BEGIN
          CREATE TABLE CartItems (
            id INT IDENTITY(1,1) PRIMARY KEY,
            cartId INT NOT NULL,
            cartItemId NVARCHAR(255) NOT NULL,
            productId INT NOT NULL,
            quantity INT NOT NULL DEFAULT 1,
            selectedToppings NVARCHAR(MAX) NULL,
            note NVARCHAR(500) NULL,
            createdAt DATETIME NOT NULL DEFAULT GETDATE(),
            updatedAt DATETIME NOT NULL DEFAULT GETDATE(),
            CONSTRAINT CK_CartItems_Quantity CHECK (quantity >= 1 AND quantity <= 99),
            CONSTRAINT UQ_CartItems_Cart_Key UNIQUE (cartId, cartItemId),
            CONSTRAINT FK_CartItems_Cart FOREIGN KEY (cartId) REFERENCES Cart(id) ON DELETE CASCADE
          );
          CREATE INDEX IX_CartItems_CartId ON CartItems(cartId);
        END;
      `);
    } catch (err: any) {
      globalThis._sqlCartTablesPromise = null;
      console.warn('Cart schema check note:', err.message);
      throw err;
    }
  })();
  return globalThis._sqlCartTablesPromise;
}

/**
 * Lấy danh sách món trong giỏ hàng đã lưu của tài khoản tại cơ sở branchId
 */
export async function getUserCartItems(
  userId: number,
  branchId: number = 1
): Promise<StoredCartItem[]> {
  const safeBranch = Number(branchId) === 2 ? 2 : 1;
  const memKey = `${userId}_${safeBranch}`;
  if (!mustUseDatabase()) {
    return inMemoryCarts.get(memKey) || [];
  }

  return await withRequiredCloudPool(async (pool) => {
    await ensureCartTables(pool);

    const req = pool.request();
    req.input('userId', sql.Int, userId);
    req.input('branchId', sql.Int, safeBranch);
    const res = await req.query(`
      SELECT ci.cartItemId, ci.productId, ci.quantity, ci.selectedToppings, ci.note
      FROM CartItems ci
      INNER JOIN Cart c ON ci.cartId = c.id
      WHERE c.userId = @userId AND c.branchId = @branchId
      ORDER BY ci.id ASC
    `);

    return (res.recordset || []).map((r: any) => ({
      cartItemId: String(r.cartItemId),
      productId: Number(r.productId),
      quantity: Number(r.quantity) || 1,
      selectedToppings: parseToppingsField(r.selectedToppings),
      note: r.note || '',
    }));
  });
}

/**
 * Ghi đè toàn bộ giỏ hàng của tài khoản tại cơ sở branchId (thực hiện trong 1 transaction)
 */
export async function replaceUserCartItems(
  userId: number,
  items: StoredCartItem[],
  branchId: number = 1
): Promise<void> {
  const safeBranch = Number(branchId) === 2 ? 2 : 1;
  const memKey = `${userId}_${safeBranch}`;
  if (!mustUseDatabase()) {
    inMemoryCarts.set(memKey, items.map((i) => ({ ...i })));
    return;
  }

  await withRequiredCloudPool(async (pool) => {
    await ensureCartTables(pool);

    const transaction = new sql.Transaction(pool);
    await transaction.begin();
    try {
      const cartReq = new sql.Request(transaction);
      cartReq.input('userId', sql.Int, userId);
      cartReq.input('branchId', sql.Int, safeBranch);
      const cartRes = await cartReq.query(`
        IF NOT EXISTS (SELECT 1 FROM Cart WITH (UPDLOCK, HOLDLOCK) WHERE userId = @userId AND branchId = @branchId)
          INSERT INTO Cart (userId, branchId) VALUES (@userId, @branchId);
        UPDATE Cart SET updatedAt = GETDATE() WHERE userId = @userId AND branchId = @branchId;
        SELECT id FROM Cart WHERE userId = @userId AND branchId = @branchId;
      `);
      const cartId = Number(cartRes.recordset?.[0]?.id);
      if (!cartId) throw new Error('Không thể khởi tạo giỏ hàng cho tài khoản');

      const delReq = new sql.Request(transaction);
      delReq.input('cartId', sql.Int, cartId);
      await delReq.query('DELETE FROM CartItems WHERE cartId = @cartId');

      for (const item of items) {
        const insReq = new sql.Request(transaction);
        insReq.input('cartId', sql.Int, cartId);
        insReq.input('cartItemId', sql.NVarChar(255), item.cartItemId);
        insReq.input('productId', sql.Int, item.productId);
        insReq.input('quantity', sql.Int, item.quantity);
        insReq.input('selectedToppings', sql.NVarChar(sql.MAX), JSON.stringify(item.selectedToppings || []));
        insReq.input('note', sql.NVarChar(500), item.note || null);
        await insReq.query(`
          INSERT INTO CartItems (cartId, cartItemId, productId, quantity, selectedToppings, note)
          VALUES (@cartId, @cartItemId, @productId, @quantity, @selectedToppings, @note)
        `);
      }

      await transaction.commit();
    } catch (err) {
      try {
        await transaction.rollback();
      } catch {
        // Bỏ qua lỗi rollback khi transaction đã kết thúc
      }
      throw err;
    }
  });
}

// ==========================================
// BÀN ĂN TẠI QUÁN (DINE-IN), NHẬT KÝ ADMIN & DANH MỤC COMBO
// ==========================================

import type { RestaurantTable, AdminLog } from '@/types';
import crypto from 'crypto';

// Danh sách bàn ăn và nhật ký thao tác dự phòng trong bộ nhớ khi chưa kết nối SQL Server
const inMemoryTables: RestaurantTable[] = [
  { id: 1, branchId: 1, tableNumber: 'B01', tableName: 'Bàn 01 - Tầng 1', capacity: 4, qrToken: crypto.randomBytes(16).toString('hex'), isActive: true },
  { id: 2, branchId: 1, tableNumber: 'B02', tableName: 'Bàn 02 - Tầng 1', capacity: 4, qrToken: crypto.randomBytes(16).toString('hex'), isActive: true },
  { id: 3, branchId: 2, tableNumber: 'B01', tableName: 'Bàn 01 - Cầu Giấy', capacity: 4, qrToken: crypto.randomBytes(16).toString('hex'), isActive: true },
];
const inMemoryAdminLogs: AdminLog[] = [];

/**
 * Đảm bảo bảng `RestaurantTables`, `AdminLogs` và các cột đặt bàn tại quán (`orderType`, `tableId`, `tableName`, `freeshipCouponCode`)
 * tồn tại trong bảng `Orders` trên SQL Server.
 */
export async function ensureDineInAndLogSchema(): Promise<void> {
  if (globalThis._sqlDineInSchemaEnsured) return;
  if (globalThis._sqlDineInSchemaPromise) return globalThis._sqlDineInSchemaPromise;
  globalThis._sqlDineInSchemaPromise = (async () => {
    try {
      const pool = await getCloudPool();
      if (!pool) {
        globalThis._sqlDineInSchemaPromise = null;
        return;
      }
      await pool.request().query(`
        IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='RestaurantTables' AND xtype='U')
        CREATE TABLE RestaurantTables (
          id INT IDENTITY(1,1) PRIMARY KEY,
          branchId INT NOT NULL DEFAULT 1,
          tableNumber NVARCHAR(20) NOT NULL,
          tableName NVARCHAR(100) NOT NULL,
          capacity INT NOT NULL DEFAULT 4,
          qrToken NVARCHAR(64) NOT NULL,
          isActive BIT NOT NULL DEFAULT 1,
          createdAt DATETIME NOT NULL DEFAULT GETDATE()
        );
        UPDATE RestaurantTables
        SET qrToken = LOWER(REPLACE(CAST(NEWID() AS NVARCHAR(36)), '-', ''))
        WHERE qrToken LIKE 'nn-b[12]-t0[1-9]';
        IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='AdminLogs' AND xtype='U')
        CREATE TABLE AdminLogs (
          id INT IDENTITY(1,1) PRIMARY KEY,
          adminId INT NULL,
          adminName NVARCHAR(150) NOT NULL,
          adminRole NVARCHAR(50) NOT NULL,
          branchId INT NULL,
          action NVARCHAR(80) NOT NULL,
          targetType NVARCHAR(50) NOT NULL,
          targetId NVARCHAR(80) NULL,
          details NVARCHAR(MAX) NULL,
          createdAt DATETIME NOT NULL DEFAULT GETDATE()
        );
        IF COL_LENGTH('Orders', 'orderType') IS NULL
          ALTER TABLE Orders ADD orderType NVARCHAR(20) NOT NULL DEFAULT 'online';
        IF COL_LENGTH('Orders', 'tableId') IS NULL
          ALTER TABLE Orders ADD tableId INT NULL;
        IF COL_LENGTH('Orders', 'tableName') IS NULL
          ALTER TABLE Orders ADD tableName NVARCHAR(100) NULL;
        IF COL_LENGTH('Orders', 'freeshipCouponCode') IS NULL
          ALTER TABLE Orders ADD freeshipCouponCode NVARCHAR(50) NULL;
      `);
      globalThis._sqlDineInSchemaEnsured = true;
    } catch (err) {
      globalThis._sqlDineInSchemaPromise = null;
      console.error('ensureDineInAndLogSchema error:', err);
    }
  })();
  return globalThis._sqlDineInSchemaPromise;
}

/**
 * Ghi nhật ký thao tác quản trị (Admin/Manager/Staff) vào bộ nhớ tạm và bảng `AdminLogs` để phục vụ kiểm tra lịch sử (audit).
 */
export async function logAdminAction(entry: Omit<AdminLog, 'id' | 'createdAt'>): Promise<void> {
  const local: AdminLog = {
    id: inMemoryAdminLogs.length + 1,
    ...entry,
    createdAt: new Date().toISOString(),
  };
  inMemoryAdminLogs.unshift(local);
  if (inMemoryAdminLogs.length > 500) inMemoryAdminLogs.pop();

  try {
    await ensureDineInAndLogSchema();
    const pool = await getCloudPool();
    if (!pool) return;
    const req = pool.request();
    req.input('adminId', sql.Int, entry.adminId ?? null);
    req.input('adminName', sql.NVarChar(150), entry.adminName);
    req.input('adminRole', sql.NVarChar(50), entry.adminRole);
    req.input('branchId', sql.Int, entry.branchId ?? null);
    req.input('action', sql.NVarChar(80), entry.action);
    req.input('targetType', sql.NVarChar(50), entry.targetType);
    req.input('targetId', sql.NVarChar(80), entry.targetId ?? null);
    req.input('details', sql.NVarChar(sql.MAX), entry.details ?? null);
    await req.query(`
      INSERT INTO AdminLogs (adminId, adminName, adminRole, branchId, action, targetType, targetId, details)
      VALUES (@adminId, @adminName, @adminRole, @branchId, @action, @targetType, @targetId, @details)
    `);
  } catch (err) {
    console.error('logAdminAction error:', err);
  }
}

/** Tùy chọn lọc và tìm kiếm nhật ký thao tác quản trị (`AdminLogs`) */
export interface AdminLogQueryOptions {
  branchId?: number | null;
  targetType?: string | null;
  action?: string | null;
  role?: string | null;
  search?: string | null;
  from?: string | null;
  to?: string | null;
  limit?: number;
}

/**
 * Lấy danh sách nhật ký thao tác quản trị gần nhất (hỗ trợ lọc theo chi nhánh, đối tượng, hành động, vai trò, khoảng ngày và từ khóa).
 */
export async function getAdminLogs(
  branchIdOrOptions?: number | null | AdminLogQueryOptions,
  limitArg = 500
): Promise<AdminLog[]> {
  const opts: AdminLogQueryOptions =
    typeof branchIdOrOptions === 'object' && branchIdOrOptions !== null
      ? branchIdOrOptions
      : { branchId: branchIdOrOptions ?? null, limit: limitArg };

  const branchId = opts.branchId ?? null;
  const targetType = opts.targetType?.trim() || null;
  const action = opts.action?.trim() || null;
  const role = opts.role?.trim().toLowerCase() || null;
  const search = opts.search?.trim() || null;
  const from = opts.from && /^\d{4}-\d{2}-\d{2}$/.test(opts.from.trim()) ? opts.from.trim() : null;
  const to = opts.to && /^\d{4}-\d{2}-\d{2}$/.test(opts.to.trim()) ? opts.to.trim() : null;
  const safeLimit = Math.min(Math.max(1, Number(opts.limit) || limitArg || 500), 2000);

  try {
    await ensureDineInAndLogSchema();
    const pool = await getCloudPool();
    if (pool) {
      const req = pool.request();
      req.input('limit', sql.Int, safeLimit);
      const clauses: string[] = [];

      if (branchId) {
        req.input('branchId', sql.Int, branchId);
        clauses.push('(branchId = @branchId OR branchId IS NULL)');
      }
      if (targetType && targetType !== 'all') {
        req.input('targetType', sql.NVarChar(50), targetType);
        clauses.push('targetType = @targetType');
      }
      if (action && action !== 'all') {
        req.input('action', sql.NVarChar(80), action);
        clauses.push('action = @action');
      }
      if (role && role !== 'all') {
        req.input('role', sql.NVarChar(50), role);
        clauses.push('LOWER(adminRole) = @role');
      }
      if (from) {
        req.input('fromDate', sql.Date, from);
        clauses.push('CAST(createdAt AS DATE) >= @fromDate');
      }
      if (to) {
        req.input('toDate', sql.Date, to);
        clauses.push('CAST(createdAt AS DATE) <= @toDate');
      }
      if (search) {
        req.input('q', sql.NVarChar(200), `%${search}%`);
        clauses.push(
          "(adminName LIKE @q OR action LIKE @q OR ISNULL(targetId, '') LIKE @q OR ISNULL(details, '') LIKE @q)"
        );
      }

      const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      const res = await req.query(`
        SELECT TOP (@limit) id, adminId, adminName, adminRole, branchId, action, targetType, targetId, details, createdAt
        FROM AdminLogs
        ${where}
        ORDER BY createdAt DESC, id DESC
      `);
      return (res.recordset || []).map((r: any) => ({
        ...r,
        createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
      }));
    }
  } catch (err) {
    console.error('getAdminLogs error:', err);
  }

  const qLower = search ? search.toLowerCase() : '';
  return inMemoryAdminLogs
    .filter((l) => {
      if (branchId && l.branchId && l.branchId !== branchId) return false;
      if (targetType && targetType !== 'all' && l.targetType !== targetType) return false;
      if (action && action !== 'all' && l.action !== action) return false;
      if (role && role !== 'all' && l.adminRole.toLowerCase() !== role) return false;
      const dayStr = l.createdAt ? l.createdAt.slice(0, 10) : '';
      if (from && dayStr && dayStr < from) return false;
      if (to && dayStr && dayStr > to) return false;
      if (qLower) {
        const hit =
          l.adminName.toLowerCase().includes(qLower) ||
          l.action.toLowerCase().includes(qLower) ||
          (l.targetId || '').toLowerCase().includes(qLower) ||
          (l.details || '').toLowerCase().includes(qLower);
        if (!hit) return false;
      }
      return true;
    })
    .slice(0, safeLimit);
}

/**
 * Lấy danh sách bàn ăn tại quán (có thể lọc theo chi nhánh `branchId`).
 */
export async function getTables(branchId?: number | null): Promise<RestaurantTable[]> {
  try {
    await ensureDineInAndLogSchema();
    const pool = await getCloudPool();
    if (pool) {
      const req = pool.request();
      let where = '';
      if (branchId) {
        req.input('branchId', sql.Int, branchId);
        where = 'WHERE branchId = @branchId';
      }
      const res = await req.query(`
        SELECT id, branchId, tableNumber, tableName, capacity, qrToken, isActive, createdAt
        FROM RestaurantTables
        ${where}
        ORDER BY branchId ASC, tableNumber ASC
      `);
      return (res.recordset || []).map((r: any) => ({
        ...r,
        isActive: Boolean(r.isActive),
        createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt || ''),
      }));
    }
  } catch (err) {
    console.error('getTables error:', err);
  }
  return branchId ? inMemoryTables.filter((t) => t.branchId === branchId) : inMemoryTables;
}

/** Lấy thông tin một bàn ăn theo `id`. */
export async function getTableById(id: number): Promise<RestaurantTable | null> {
  const all = await getTables(null);
  return all.find((t) => t.id === id) || null;
}

/**
 * Xác thực và tìm bàn ăn đang hoạt động theo `branchId`, số bàn `tableNumber` và mã bảo mật `qrToken` (khi khách quét QR tại bàn).
 */
export async function getTableByParams(branchId: number, tableNumber: string, token?: string | null): Promise<RestaurantTable | null> {
  const all = await getTables(branchId);
  return matchActiveTableByQr(all, branchId, tableNumber, token);
}

/**
 * Tạo mới một bàn ăn tại chi nhánh (kiểm tra trùng `tableNumber` trong cùng chi nhánh và sinh ngẫu nhiên `qrToken`).
 */
export async function createTable(data: { branchId: number; tableNumber: string; tableName: string; capacity?: number }): Promise<RestaurantTable> {
  const cleanNum = data.tableNumber.trim().toUpperCase();
  const existing = await getTables(data.branchId);
  if (existing.some((t) => t.tableNumber.toUpperCase() === cleanNum)) {
    throw new Error(`Mã bàn "${cleanNum}" đã tồn tại ở cơ sở này`);
  }
  const qrToken = `nn-b${data.branchId}-${crypto.randomBytes(16).toString('hex')}`;
  try {
    await ensureDineInAndLogSchema();
    const pool = await getCloudPool();
    if (pool) {
      const req = pool.request();
      req.input('branchId', sql.Int, data.branchId);
      req.input('tableNumber', sql.NVarChar(20), cleanNum);
      req.input('tableName', sql.NVarChar(100), data.tableName.trim());
      req.input('capacity', sql.Int, data.capacity || 4);
      req.input('qrToken', sql.NVarChar(64), qrToken);
      const res = await req.query(`
        INSERT INTO RestaurantTables (branchId, tableNumber, tableName, capacity, qrToken, isActive)
        OUTPUT INSERTED.*
        VALUES (@branchId, @tableNumber, @tableName, @capacity, @qrToken, 1)
      `);
      const r = res.recordset[0];
      return { ...r, isActive: Boolean(r.isActive) };
    }
  } catch (err) {
    console.error('createTable error:', err);
  }
  const item: RestaurantTable = {
    id: inMemoryTables.reduce((m, t) => Math.max(m, t.id), 0) + 1,
    branchId: data.branchId,
    tableNumber: cleanNum,
    tableName: data.tableName.trim(),
    capacity: data.capacity || 4,
    qrToken,
    isActive: true,
    createdAt: new Date().toISOString(),
  };
  inMemoryTables.push(item);
  return item;
}

/**
 * Cập nhật thông tin bàn ăn (tên bàn, số bàn, sức chứa, trạng thái hoạt động hoặc tạo lại mã QR mới nếu `regenerateQr = true`).
 */
export async function updateTable(
  id: number,
  data: Partial<{ branchId: number; tableNumber: string; tableName: string; capacity: number; isActive: boolean; regenerateQr: boolean }>
): Promise<boolean> {
  const current = await getTableById(id);
  if (!current) return false;
  const targetBranch = data.branchId !== undefined ? Number(data.branchId) : current.branchId;
  const cleanNum = data.tableNumber !== undefined ? data.tableNumber.trim().toUpperCase() : undefined;
  if (cleanNum) {
    const siblings = await getTables(targetBranch);
    if (siblings.some((t) => t.id !== id && t.tableNumber.toUpperCase() === cleanNum)) {
      throw new Error(`Mã bàn "${cleanNum}" đã tồn tại ở cơ sở này`);
    }
  }
  const newToken = data.regenerateQr ? `nn-b${targetBranch}-${crypto.randomBytes(16).toString('hex')}` : undefined;
  try {
    await ensureDineInAndLogSchema();
    const pool = await getCloudPool();
    if (pool) {
      const req = pool.request();
      req.input('id', sql.Int, id);
      const sets: string[] = [];
      if (data.branchId !== undefined) { req.input('branchId', sql.Int, targetBranch); sets.push('branchId = @branchId'); }
      if (cleanNum !== undefined) { req.input('tableNumber', sql.NVarChar(20), cleanNum); sets.push('tableNumber = @tableNumber'); }
      if (data.tableName !== undefined) { req.input('tableName', sql.NVarChar(100), data.tableName.trim()); sets.push('tableName = @tableName'); }
      if (data.capacity !== undefined) { req.input('capacity', sql.Int, data.capacity); sets.push('capacity = @capacity'); }
      if (data.isActive !== undefined) { req.input('isActive', sql.Bit, data.isActive ? 1 : 0); sets.push('isActive = @isActive'); }
      if (newToken) { req.input('qrToken', sql.NVarChar(64), newToken); sets.push('qrToken = @qrToken'); }
      if (sets.length === 0) return true;
      const res = await req.query(`UPDATE RestaurantTables SET ${sets.join(', ')} WHERE id = @id`);
      return (res.rowsAffected?.[0] || 0) > 0;
    }
  } catch (err) {
    console.error('updateTable error:', err);
  }
  const idx = inMemoryTables.findIndex((t) => t.id === id);
  if (idx >= 0) {
    inMemoryTables[idx] = {
      ...inMemoryTables[idx],
      ...(data.branchId !== undefined ? { branchId: targetBranch } : {}),
      ...(cleanNum !== undefined ? { tableNumber: cleanNum } : {}),
      ...(data.tableName !== undefined ? { tableName: data.tableName.trim() } : {}),
      ...(data.capacity !== undefined ? { capacity: data.capacity } : {}),
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      ...(newToken ? { qrToken: newToken } : {}),
    };
    return true;
  }
  return false;
}

/**
 * Xóa một bàn ăn theo `id` khỏi bảng `RestaurantTables`.
 */
export async function deleteTable(id: number): Promise<boolean> {
  try {
    await ensureDineInAndLogSchema();
    const pool = await getCloudPool();
    if (pool) {
      const req = pool.request();
      req.input('id', sql.Int, id);
      const res = await req.query(`DELETE FROM RestaurantTables WHERE id = @id`);
      return (res.rowsAffected?.[0] || 0) > 0;
    }
  } catch (err) {
    console.error('deleteTable error:', err);
  }
  const idx = inMemoryTables.findIndex((t) => t.id === id);
  if (idx >= 0) {
    inMemoryTables.splice(idx, 1);
    return true;
  }
  return false;
}

/**
 * Đảm bảo danh mục "Combo giá ưu đãi" tồn tại trong bảng `Categories` và trả về `id` của danh mục đó.
 */
export async function ensureComboCategory(): Promise<number | null> {
  try {
    const pool = await getCloudPool();
    if (!pool) return null;
    const existing = await pool.request().query(`SELECT TOP 1 id FROM Categories WHERE slug = 'combo-gia-uu-dai' OR name LIKE N'%Combo%'`);
    if (existing.recordset?.[0]?.id) return existing.recordset[0].id;
    const inserted = await pool.request().query(`
      INSERT INTO Categories (name, slug, description, icon)
      OUTPUT INSERTED.id
      VALUES (N'Combo giá ưu đãi', 'combo-gia-uu-dai', N'Combo tiết kiệm hơn so với gọi lẻ từng món', N'🎁')
    `);
    return inserted.recordset?.[0]?.id || null;
  } catch (err) {
    console.error('ensureComboCategory error:', err);
    return null;
  }
}
