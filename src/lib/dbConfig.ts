import sql from 'mssql';

export const DEFAULT_CONNECT_TIMEOUT_MS = 30000;
export const DEFAULT_REQUEST_TIMEOUT_MS = 30000;
export const DEFAULT_POOL_MIN = 0;
export const DEFAULT_POOL_MAX = 6;
export const DEFAULT_POOL_IDLE_TIMEOUT_MS = 30000;
export const DEFAULT_POOL_ACQUIRE_TIMEOUT_MS = 30000;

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

export function isDatabaseError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  if (err instanceof DatabaseUnavailableError) return true;
  const anyErr = err as { name?: string; status?: number; code?: string };
  if (anyErr.name === 'DatabaseUnavailableError' || anyErr.status === 503) return true;
  return isTransientConnectionError(err);
}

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

export function getDatabaseConfig(
  env: Record<string, string | undefined> = process.env
): any {
  const rawHost = (env.SQLSERVER_HOST || '').trim();
  let server = rawHost;
  let instanceName: string | undefined;

  // Handle host\\instance format (e.g. localhost\\SQLEXPRESS, .\\SQLEXPRESS)
  if (rawHost.includes('\\')) {
    const parts = rawHost.split('\\');
    server = parts[0] === '.' || parts[0] === '(local)' ? 'localhost' : parts[0];
    instanceName = parts[1];
  } else if (rawHost === '.' || rawHost === '(local)') {
    server = 'localhost';
  }

  const explicitPort = env.SQLSERVER_PORT ? parseInt(env.SQLSERVER_PORT, 10) : undefined;
  const port = explicitPort || (instanceName ? undefined : 1433);

  const trustCert = env.SQLSERVER_TRUST_CERT !== 'false';
  const isLocal = !server || server.toLowerCase() === 'localhost' || server === '127.0.0.1';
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

  const parsedMax = Number(parsedPool.max);
  const maxPool =
    Number.isFinite(parsedMax) && parsedMax > 0
      ? Math.min(parsedMax, 8)
      : DEFAULT_POOL_MAX;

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

  if (
    !merged.server ||
    !merged.database ||
    (!merged.user && !merged.authentication_type && !merged.domain)
  ) {
    return null;
  }

  return merged;
}
