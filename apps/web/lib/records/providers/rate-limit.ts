import "server-only";
import { getRedis } from "@/lib/ratelimit";
/** All Open Archives calls share a rolling one-second window, including legacy hints. */
export async function acquireArchiveSlot(signal?: AbortSignal): Promise<void> {
  const redis = getRedis();
  if (!redis) {
    // Unit fixtures never contact a provider. Production fails closed when shared limiting is absent.
    if (process.env.NODE_ENV === "test") return;
    throw new Error("archive_limiter_unavailable");
  }
  const script = `local t=redis.call('TIME'); local now=t[1]*1000+math.floor(t[2]/1000)
redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',now-1000)
if redis.call('ZCARD',KEYS[1])>=3 then return 0 end
redis.call('ZADD',KEYS[1],now,ARGV[1]);redis.call('PEXPIRE',KEYS[1],2000);return 1`;
  for (let attempt = 0; attempt < 8; attempt++) {
    signal?.throwIfAborted();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const slot = await Promise.race([
      redis.eval(script, ["records:openarch:shared"], [crypto.randomUUID()]),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("archive_limiter_unavailable")),
          1200,
        );
      }),
    ]).finally(() => clearTimeout(timer));
    if (slot === 1) return;
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  throw new Error("archive_busy");
}
