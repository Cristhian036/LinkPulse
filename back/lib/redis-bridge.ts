import crypto from 'node:crypto';
import Redis from 'ioredis';
import type { ScanMode, ScanRecord } from '../types/linkpulse.ts';

const REDIS_URL = (process.env.REDIS_URL || '').trim();
const QUEUE_KEY = 'linkpulse:queue:jobs';
const EVENTS_CHANNEL = 'linkpulse:events';

let cmdClient: Redis | null = null;
let subClient: Redis | null = null;
let redisReady = false;

export function buildRedisCacheKey(targetUrl: string, maxLinks: number, scanMode: ScanMode): string {
  const raw = `${targetUrl}|${maxLinks}|${scanMode}`;
  const digest = crypto.createHash('sha256').update(raw).digest('hex');
  return `linkpulse:cache:${digest}`;
}

export function isRedisBridgeReady(): boolean {
  return Boolean(REDIS_URL && cmdClient && redisReady);
}

export async function initRedisBridge(
  onJobEvent: (jobId: string, payload: Partial<ScanRecord>) => Promise<void> | void,
): Promise<boolean> {
  if (!REDIS_URL) {
    return false;
  }

  try {
    cmdClient = new Redis(REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      retryStrategy: (times) => Math.min(times * 2000, 15000),
    });

    subClient = new Redis(REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: null,
      retryStrategy: (times) => Math.min(times * 2000, 15000),
    });

    cmdClient.on('ready', () => {
      redisReady = true;
      console.log(`[RedisBridge] Conectado a Redis (${REDIS_URL.replace(/:[^:@/]+@/, ':***@')})`);
    });
    cmdClient.on('error', () => {
      redisReady = false;
    });
    cmdClient.on('close', () => {
      redisReady = false;
    });

    subClient.on('error', () => {
      // Silenciado cuando Docker/Redis aún no está levantado
    });

    await cmdClient.connect();
    await subClient.connect();
    await subClient.subscribe(EVENTS_CHANNEL);

    subClient.on('message', async (channel, jobId) => {
      if (channel !== EVENTS_CHANNEL || !cmdClient || !redisReady) return;
      try {
        const raw = await cmdClient.get(`linkpulse:job:${jobId}`);
        if (!raw) return;
        const parsed = JSON.parse(raw) as Partial<ScanRecord>;
        await onJobEvent(jobId, parsed);
      } catch (err) {
        console.warn('[RedisBridge] Error procesando evento de worker:', err);
      }
    });
    return true;
  } catch {
    redisReady = false;
    console.error('[RedisBridge] No se pudo conectar a Redis.');
    return false;
  }
}

export async function getCachedScanFromRedis(cacheKey: string): Promise<ScanRecord | null> {
  if (!isRedisBridgeReady() || !cmdClient) return null;
  try {
    const raw = await cmdClient.get(cacheKey);
    if (!raw) return null;
    return JSON.parse(raw) as ScanRecord;
  } catch {
    return null;
  }
}

export async function enqueueScanToRedis(job: {
  job_id: string;
  target_url: string;
  max_links: number;
  scan_mode: ScanMode;
  cache_key: string;
  created_at: string;
}): Promise<boolean> {
  if (!isRedisBridgeReady() || !cmdClient) return false;
  try {
    await cmdClient.lpush(QUEUE_KEY, JSON.stringify(job));
    return true;
  } catch {
    return false;
  }
}

export async function getJobFromRedis(jobId: string): Promise<Partial<ScanRecord> | null> {
  if (!isRedisBridgeReady() || !cmdClient) return null;
  try {
    const raw = await cmdClient.get(`linkpulse:job:${jobId}`);
    if (!raw) return null;
    return JSON.parse(raw) as Partial<ScanRecord>;
  } catch {
    return null;
  }
}

export async function flushCacheInRedis(): Promise<number> {
  if (!isRedisBridgeReady() || !cmdClient) return 0;
  try {
    const keys = await cmdClient.keys('linkpulse:cache:*');
    if (keys.length === 0) return 0;
    return await cmdClient.del(...keys);
  } catch {
    return 0;
  }
}

export async function getRedisStats(): Promise<{ connected: boolean; queueDepth: number; cacheKeys: number }> {
  if (!isRedisBridgeReady() || !cmdClient) {
    return { connected: false, queueDepth: 0, cacheKeys: 0 };
  }
  try {
    const [queueDepth, cacheKeys] = await Promise.all([
      cmdClient.llen(QUEUE_KEY),
      cmdClient.keys('linkpulse:cache:*').then((k) => k.length),
    ]);
    return { connected: true, queueDepth, cacheKeys };
  } catch {
    return { connected: false, queueDepth: 0, cacheKeys: 0 };
  }
}
