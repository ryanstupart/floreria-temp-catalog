"use strict";

/**
 * Small bounded, per-client request budget for the current one-instance Render service.
 * This is a defense-in-depth control, not a distributed DDoS solution.
 * Never keys on caller-supplied X-Forwarded-For directly; Express's trusted
 * proxy configuration supplies req.ip.
 */
function createRateLimiter({ windowMs, limit, maxClients = 4000 }) {
  if (!Number.isSafeInteger(windowMs) || windowMs < 1000 ||
      !Number.isSafeInteger(limit) || limit < 1 ||
      !Number.isSafeInteger(maxClients) || maxClients < 1) {
    throw new TypeError("Invalid rate limiter configuration.");
  }
  const buckets = new Map();
  let operations = 0;
  function prune(now) {
    for (const [key, bucket] of buckets) {
      if (bucket.resetsAt <= now) buckets.delete(key);
    }
    while (buckets.size > maxClients) buckets.delete(buckets.keys().next().value);
  }
  const middleware = (req, res, next) => {
    const now = Date.now();
    if (++operations % 128 === 0) prune(now);
    const ip = typeof req.ip === "string" && req.ip.length <= 128 ? req.ip : "unknown";
    const previous = buckets.get(ip);
    const bucket = previous && previous.resetsAt > now
      ? previous : { hits: 0, resetsAt: now + windowMs };
    if (bucket.hits >= limit) {
      res.set("Retry-After", String(Math.max(1, Math.ceil((bucket.resetsAt - now) / 1000))));
      res.set("Cache-Control", "no-store");
      return res.status(429).json({ error: "Too many requests. Please try again shortly." });
    }
    bucket.hits += 1;
    buckets.delete(ip);
    buckets.set(ip, bucket);
    if (buckets.size > maxClients) buckets.delete(buckets.keys().next().value);
    return next();
  };
  return { middleware, prune, getClientCount: () => buckets.size };
}

module.exports = { createRateLimiter };
