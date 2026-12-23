/**
 * Cấu hình kết nối SQL Server và nhận diện lỗi gián đoạn kết nối cho dự án NooNee Food.
 * Xử lý parse connection string, hợp nhất các tham số timeout/pool an toàn cho serverless,
 * và phân loại lỗi tạm thời (transient error) để API trả về HTTP 503 phù hợp.
 */
import sql from 'mssql';

// Các hằng số mặc định cho thời gian chờ và kích thước connection pool SQL Server
export const DEFAULT_CONNECT_TIMEOUT_MS = 30000;
export const DEFAULT_REQUEST_TIMEOUT_MS = 30000;
export const DEFAULT_POOL_MIN = 0;
export const DEFAULT_POOL_MAX = 6;
export const DEFAULT_POOL_IDLE_TIMEOUT_MS = 30000;
export const DEFAULT_POOL_ACQUIRE_TIMEOUT_MS = 30000;

/**
 * Lỗi tùy chỉnh đại diện cho trạng thái cơ sở dữ liệu tạm thời không khả dụng (HTTP 503).
 */
export class DatabaseUnavailableError extends Error {
  status: number;
  code?: string;

  constructor(
    message = 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau ít phút.',
    code?: string
  ) {
    super(message);
    this.name = 'DatabaseUnavailableError';
    this.status = 503;
    this.code = code;
  }
}

/**
 * Kiểm tra một ngoại lệ có phải là lỗi mất kết nối / gián đoạn SQL Server hay không.
 */
export function isDatabaseError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  if (err instanceof DatabaseUnavailableError) return true;
  const anyErr = err as { name?: string; status?: number; code?: string };
  if (anyErr.name === 'DatabaseUnavailableError' || anyErr.status === 503) return true;
  return isTransientConnectionError(err);
}

// Tập mã lỗi mạng/socket thường gặp khi kết nối SQL Server bị gián đoạn tạm thời
const TRANSIENT_ERROR_CODES = new Set([
  'ETIMEOUT',
  'ETIMEDOUT',
  'ESOCKET',
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ECONNCLOSED',
  'EPIPE',
  'ENOTOPEN',
  'EABORT',
  'ELOGIN',
  'ENOTFOUND',
  'EHOSTUNREACH',
]);

/**
 * Kiểm tra lỗi có thuộc nhóm lỗi kết nối tạm thời (timeout, đóng socket, từ chối kết nối) để phục vụ retry/503.
 */
export function isTransientConnectionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as {
    name?: string;
    code?: string;
    message?: string;
    originalError?: { code?: string; message?: string };
  };

  const code = String(anyErr.code || anyErr.originalError?.code || '').toUpperCase();
  if (code && TRANSIENT_ERROR_CODES.has(code)) {
    return true;
  }

  if (anyErr.name === 'ConnectionError') {
    return true;
  }

  const msg = `${anyErr.message || ''} ${anyErr.originalError?.message || ''}`;
  if (
    /Failed to connect|ETIMEOUT|ETIMEDOUT|ESOCKET|ECONNRESET|Connection is closed|Connection not yet open|timeout expired|Timeout: Request failed|ResourceRequest timed out/i.test(
      msg
    )
  ) {
    return true;
  }

  return false;
}

/**
 * Kiểm tra biến môi trường đã cấu hình đủ thông tin kết nối SQL Server hay chưa
 * (qua connection string hoặc bộ SQLSERVER_USER / PASSWORD / DATABASE).
 */
export function isDatabaseConfigured(
  env: Record<string, string | undefined> = process.env
): boolean {
  const connectionString = (env.DATABASE_URL || env.SQLSERVER_CONNECTION_STRING || '').trim();
  if (connectionString.length > 0) return true;
  return Boolean(
    (env.SQLSERVER_USER || '').trim() &&
      (env.SQLSERVER_PASSWORD || '').trim() &&
      (env.SQLSERVER_DATABASE || '').trim()
  );
}

/**
 * Tạo đối tượng cấu hình kết nối SQL Server từ các biến môi trường rời (`SQLSERVER_*`).
 */
export function getDatabaseConfig(
  env: Record<string, string | undefined> = process.env
): any {
  const rawHost = (env.SQLSERVER_HOST || '').trim();
  let server = rawHost;
  let instanceName: string | undefined;

  // Xử lý định dạng host\instance (vd: localhost\SQLEXPRESS hoặc .\SQLEXPRESS)
  if (rawHost.includes('\\')) {
    const parts = rawHost.split('\\');
    server = parts[0] === '.' || parts[0] === '(local)' ? 'localhost' : parts[0];
    instanceName = parts[1];
  } else if (rawHost === '.' || rawHost === '(local)') {
    server = 'localhost';
  }

  // Nếu dùng named instance và không chỉ định port thì bỏ qua port 1433 mặc định để SQL Browser tự phân giải
  const explicitPort = env.SQLSERVER_PORT ? parseInt(env.SQLSERVER_PORT, 10) : undefined;
  const port = explicitPort || (instanceName ? undefined : 1433);

  const trustCert = env.SQLSERVER_TRUST_CERT !== 'false';
  const isLocal = !server || server.toLowerCase() === 'localhost' || server === '127.0.0.1';
  // Tự động bật mã hóa TLS cho kết nối ngoài localhost trừ khi biến môi trường chỉ định rõ
  const encrypt =
    env.SQLSERVER_ENCRYPT !== undefined ? env.SQLSERVER_ENCRYPT === 'true' : !isLocal;

  const config: any = {
    user: env.SQLSERVER_USER,
    password: env.SQLSERVER_PASSWORD,
    server: server || 'localhost',
    database: env.SQLSERVER_DATABASE,
    connectionTimeout: DEFAULT_CONNECT_TIMEOUT_MS,
    requestTimeout: DEFAULT_REQUEST_TIMEOUT_MS,
    options: {
      encrypt,
      trustServerCertificate: trustCert,
      connectTimeout: DEFAULT_CONNECT_TIMEOUT_MS,
      requestTimeout: DEFAULT_REQUEST_TIMEOUT_MS,
    },
    pool: {
      max: DEFAULT_POOL_MAX,
      min: DEFAULT_POOL_MIN,
      idleTimeoutMillis: DEFAULT_POOL_IDLE_TIMEOUT_MS,
      acquireTimeoutMillis: DEFAULT_POOL_ACQUIRE_TIMEOUT_MS,
    },
  };

  if (port) {
    config.port = port;
  }
  if (instanceName) {
    config.options.instanceName = instanceName;
  }

  return config;
}

/**
 * Xây dựng cấu hình ConnectionPool hoàn chỉnh cho thư viện `mssql`.
 * Ưu tiên parse `DATABASE_URL` / `SQLSERVER_CONNECTION_STRING` nếu có, sau đó hợp nhất với
 * cấu hình cơ sở và giới hạn pool max <= 8 để tránh cạn kết nối SQL Server.
 * Trả về `null` nếu thiếu thông tin bắt buộc.
 */
export function buildSqlPoolConfig(
  env: Record<string, string | undefined> = process.env
): any | null {
  const connectionString = (env.DATABASE_URL || env.SQLSERVER_CONNECTION_STRING || '').trim();
  const base = getDatabaseConfig(env);

  if (!connectionString) {
    if (!base.user || !base.password || !base.database) {
      return null;
    }
    return base;
  }

  // Parse connection string và bảo đảm timeout không thấp hơn ngưỡng mặc định
  const parsed = (sql.ConnectionPool as any).parseConnectionString(connectionString) || {};
  const parsedOptions = parsed.options || {};
  const parsedPool = parsed.pool || {};

  const connectTimeout = Math.max(
    DEFAULT_CONNECT_TIMEOUT_MS,
    Number(parsedOptions.connectTimeout ?? parsed.connectionTimeout ?? 0) || 0
  );
  const requestTimeout = Math.max(
    DEFAULT_REQUEST_TIMEOUT_MS,
    Number(parsedOptions.requestTimeout ?? parsed.requestTimeout ?? 0) || 0
  );

  // Giới hạn tối đa 8 kết nối trong pool
  const parsedMax = Number(parsedPool.max);
  const maxPool =
    Number.isFinite(parsedMax) && parsedMax > 0
      ? Math.min(parsedMax, 8)
      : DEFAULT_POOL_MAX;

  // Kiểm tra xem connection string có chỉ định port tường minh không để tránh xung đột với instanceName
  const hasExplicitConnPort =
    /(?:^|;)\s*(?:port|network\s+port)\s*=/i.test(connectionString) ||
    /(?:^|;)\s*(?:server|data\s+source|addr|address|network\s+address)\s*=[^;]*[,:]\d+/i.test(
      connectionString
    );
  const effectiveInstanceName =
    parsedOptions.instanceName ?? (parsed.server ? undefined : base.options.instanceName);
  const resolvedPort =
    effectiveInstanceName && !hasExplicitConnPort
      ? undefined
      : (hasExplicitConnPort ? parsed.port : undefined) ||
        (!effectiveInstanceName ? parsed.port || base.port : undefined);

  const merged: any = {
    ...base,
    ...parsed,
    server: parsed.server || base.server,
    database: parsed.database || base.database,
    user: parsed.user ?? base.user,
    password: parsed.password ?? base.password,
    connectionTimeout: connectTimeout,
    requestTimeout,
    options: {
      ...base.options,
      ...parsedOptions,
      encrypt:
        parsedOptions.encrypt !== undefined
          ? Boolean(parsedOptions.encrypt)
          : base.options.encrypt,
      trustServerCertificate:
        parsedOptions.trustServerCertificate !== undefined
          ? Boolean(parsedOptions.trustServerCertificate)
          : base.options.trustServerCertificate,
      connectTimeout,
      requestTimeout,
    },
    pool: {
      min:
        parsedPool.min !== undefined && Number.isFinite(Number(parsedPool.min))
          ? Math.max(0, Number(parsedPool.min))
          : DEFAULT_POOL_MIN,
      max: maxPool,
      idleTimeoutMillis:
        Number(parsedPool.idleTimeoutMillis) > 0
          ? Number(parsedPool.idleTimeoutMillis)
          : DEFAULT_POOL_IDLE_TIMEOUT_MS,
      acquireTimeoutMillis:
        Number(parsedPool.acquireTimeoutMillis) > 0
          ? Number(parsedPool.acquireTimeoutMillis)
          : DEFAULT_POOL_ACQUIRE_TIMEOUT_MS,
    },
  };

  // Đồng bộ giữa port và instanceName theo quy tắc của driver tedious
  if (effectiveInstanceName && !hasExplicitConnPort) {
    merged.options.instanceName = effectiveInstanceName;
    delete merged.port;
    delete merged.options.port;
  } else if (resolvedPort) {
    merged.port = resolvedPort;
    if (hasExplicitConnPort) {
      delete merged.options.instanceName;
    }
  } else {
    delete merged.port;
  }

  if (!effectiveInstanceName) {
    delete merged.options.instanceName;
  }

  // Từ chối cấu hình nếu thiếu server, database hoặc phương thức xác thực
  if (
    !merged.server ||
    !merged.database ||
    (!merged.user && !merged.authentication_type && !merged.domain)
  ) {
    return null;
  }

  return merged;
}
