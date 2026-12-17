const SECRET_KEY_MARKERS = [
  "password",
  "passwd",
  "pwd",
  "secret",
  "private_key",
  "privkey",
  "api_key",
  "apikey",
  "_token",
  ".env",
];

export class CircuitOpenError extends Error {
  constructor(message = "Amoeba circuit breaker is open") {
    super(message);
    this.name = "CircuitOpenError";
  }
}

export class AmoebaHttpError extends Error {
  constructor(statusCode, body) {
    super(`Amoeba control plane returned HTTP ${statusCode}: ${body}`);
    this.name = "AmoebaHttpError";
    this.statusCode = statusCode;
    this.body = body;
  }
}

function validateSafeMetadata(metadata) {
  if (!metadata || typeof metadata !== "object") return;
  for (const key of Object.keys(metadata)) {
    const lk = String(key).toLowerCase().trim();
    if (SECRET_KEY_MARKERS.some((marker) => lk.includes(marker))) {
      throw new Error(`Metadata key "${key}" violates ASI secret exclusion policy`);
    }
  }
}

class CircuitBreaker {
  constructor(threshold = 5, resetTimeoutMs = 15000) {
    this.threshold = Math.max(1, threshold);
    this.resetTimeoutMs = Math.max(100, resetTimeoutMs);
    this.failures = 0;
    this.openedAt = 0;
  }

  allow() {
    if (this.failures < this.threshold) return true;
    return Date.now() - this.openedAt >= this.resetTimeoutMs;
  }

  recordSuccess() {
    this.failures = 0;
    this.openedAt = 0;
  }

  recordFailure() {
    this.failures += 1;
    if (this.failures >= this.threshold && this.openedAt === 0) {
      this.openedAt = Date.now();
    }
  }
}

export class AmoebaClient {
  constructor(config) {
    if (!config?.baseUrl) {
      throw new Error("baseUrl is required");
    }
    this.baseUrl = String(config.baseUrl).replace(/\/+$/, "");
    this.token = config.token ?? "";
    this.requestTimeoutMs = config.requestTimeoutMs ?? 5000;
    this.maxRetries = config.maxRetries ?? 2;
    this.retryBaseDelayMs = config.retryBaseDelayMs ?? 100;
    this.discoveryCacheTtlMs = config.discoveryCacheTtlMs ?? 15000;
    this.failOpenDiscovery = config.failOpenDiscovery ?? false;
    this.heartbeatIntervalMs = config.heartbeatIntervalMs ?? 15000;
    this.consumerService = config.consumerService ?? "";
    this.cb = new CircuitBreaker(config.circuitFailureThreshold, config.circuitResetTimeoutMs);
    this.cache = new Map();
    this.serviceId = "";
    this.leaseId = "";
    this.lastHealth = "healthy";
    this.timer = null;
  }

  async register(registration) {
    validateSafeMetadata(registration?.metadata);
    const resp = await this.#request("POST", "/api/v1/services/register", registration);
    this.serviceId = resp.service_id;
    this.leaseId = resp.lease_id;
    if (!this.consumerService && registration?.service?.name) {
      this.consumerService = registration.service.name;
    }
    return resp;
  }

  async heartbeat(payload = {}) {
    validateSafeMetadata(payload?.metadata);
    if (!this.serviceId) {
      throw new Error("service not registered");
    }
    const body = {
      lease_id: payload.lease_id ?? this.leaseId,
      health_status: payload.health_status ?? this.lastHealth,
      ...(payload.version ? { version: payload.version } : {}),
      ...(payload.dependencies ? { dependencies: payload.dependencies } : {}),
      ...(payload.metadata ? { metadata: payload.metadata } : {}),
    };
    const resp = await this.#request(
      "POST",
      `/api/v1/services/${encodeURIComponent(this.serviceId)}/heartbeat`,
      body
    );
    this.leaseId = resp.lease_id;
    if (body.health_status) {
      this.lastHealth = body.health_status;
    }
    return resp;
  }

  reportHealth(status) {
    return this.heartbeat({ health_status: status });
  }

  updateMetadata(metadata, dependencies) {
    return this.heartbeat({ metadata, dependencies });
  }

  startHeartbeatLoop(intervalMs = this.heartbeatIntervalMs) {
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => {
      this.heartbeat().catch(() => {});
    }, intervalMs);
    if (typeof this.timer.unref === "function") {
      this.timer.unref();
    }
  }

  async discover(serviceName, options = {}) {
    const env = options.environment ?? "";
    const healthyOnly = options.healthyOnly ?? true;
    const cacheKey = `${serviceName}|${env}|${healthyOnly}`;
    const cached = this.cache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      return [...cached.instances];
    }

    const params = new URLSearchParams();
    if (env) params.set("env", env);
    params.set("healthy_only", healthyOnly ? "true" : "false");
    if (this.consumerService) params.set("consumer", this.consumerService);

    try {
      const data = await this.#request(
        "GET",
        `/api/v1/discovery/services/${encodeURIComponent(serviceName)}?${params.toString()}`
      );
      const instances = Array.isArray(data?.instances) ? data.instances : [];
      this.cache.set(cacheKey, {
        instances,
        expiresAt: Date.now() + this.discoveryCacheTtlMs,
      });
      return [...instances];
    } catch (err) {
      if (this.failOpenDiscovery) {
        return cached ? [...cached.instances] : [];
      }
      throw err;
    }
  }

  async deregister() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (!this.serviceId) return;
    const id = this.serviceId;
    this.serviceId = "";
    await this.#request("DELETE", `/api/v1/services/${encodeURIComponent(id)}/registration`);
  }

  close() {
    return this.deregister();
  }

  async #request(method, path, body) {
    if (!this.cb.allow()) {
      throw new CircuitOpenError();
    }

    let lastErr;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      if (attempt > 0) {
        const jitter = Math.floor(Math.random() * (this.retryBaseDelayMs * 0.5));
        const delay = this.retryBaseDelayMs * 2 ** (attempt - 1) + jitter;
        await new Promise((r) => setTimeout(r, delay));
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.requestTimeoutMs);
      try {
        const headers = {};
        if (this.token) headers.Authorization = `Bearer ${this.token}`;
        if (body !== undefined) headers["Content-Type"] = "application/json";

        const res = await fetch(`${this.baseUrl}${path}`, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });
        const text = await res.text();
        if (res.ok) {
          this.cb.recordSuccess();
          return text ? JSON.parse(text) : null;
        }
        const err = new AmoebaHttpError(res.status, text);
        if (res.status < 500 && res.status !== 429) {
          this.cb.recordFailure();
          throw err;
        }
        lastErr = err;
      } catch (err) {
        if (err instanceof AmoebaHttpError && err.statusCode < 500 && err.statusCode !== 429) {
          throw err;
        }
        lastErr = err;
      } finally {
        clearTimeout(timeout);
      }
    }
    this.cb.recordFailure();
    throw lastErr;
  }
}

export function createHealthMiddleware(readyCheck = () => true) {
  return async (req, res, next) => {
    if (req.path === "/health/live") {
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ status: "alive" }));
      return;
    }
    if (req.path === "/health/ready") {
      const ready = await Promise.resolve(readyCheck());
      res.statusCode = ready ? 200 : 503;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ status: ready ? "ready" : "not_ready" }));
      return;
    }
    if (typeof next === "function") next();
  };
}
