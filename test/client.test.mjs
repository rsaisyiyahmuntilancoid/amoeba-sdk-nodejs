import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AmoebaClient, CircuitOpenError } from "../src/index.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixtures = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../contract-fixtures.json"), "utf8"));

function startMockServer(handler) {
  const srv = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => handler(req, res, raw ? JSON.parse(raw) : null));
  });
  return new Promise((resolve) => srv.listen(0, "127.0.0.1", () => resolve(srv)));
}

test("Node.js SDK matches contract fixtures and uses discovery TTL cache", async () => {
  let calls = 0;
  const srv = await startMockServer((req, res) => {
    calls += 1;
    res.setHeader("Content-Type", "application/json");
    if (req.method === "POST" && req.url === "/api/v1/services/register") {
      res.end(JSON.stringify(fixtures.registration_response));
    } else if (req.method === "POST" && req.url.endsWith("/heartbeat")) {
      res.end(JSON.stringify(fixtures.registration_response));
    } else if (req.method === "GET" && req.url.startsWith("/api/v1/discovery/services/payment-service")) {
      res.end(JSON.stringify(fixtures.discovery_response));
    } else if (req.method === "DELETE" && req.url.endsWith("/registration")) {
      res.end(JSON.stringify({ status: "deregistered" }));
    } else {
      res.statusCode = 404;
      res.end("{}");
    }
  });

  try {
    const port = srv.address().port;
    const client = new AmoebaClient({
      baseUrl: `http://127.0.0.1:${port}`,
      token: "asi_node_tok",
      discoveryCacheTtlMs: 5000,
    });

    const reg = await client.register(fixtures.registration_request);
    assert.equal(reg.lease_id, "lease-abc12345");
    await client.reportHealth("degraded");
    await client.updateMetadata({ tier: "gold" });

    const d1 = await client.discover("payment-service", { environment: "production" });
    assert.equal(d1.length, 1);
    assert.equal(d1[0].port, 3001);
    const countAfterFirstDiscover = calls;

    const d2 = await client.discover("payment-service", { environment: "production" });
    assert.equal(d2.length, 1);
    assert.equal(calls, countAfterFirstDiscover);

    await client.close();
  } finally {
    srv.close();
  }
});

test("Node.js SDK enforces secret exclusion, circuit breaker, and fail-open", async () => {
  const srv = await startMockServer((_req, res) => {
    res.statusCode = 503;
    res.end("down");
  });
  try {
    const port = srv.address().port;
    const strict = new AmoebaClient({
      baseUrl: `http://127.0.0.1:${port}`,
      maxRetries: 1,
      retryBaseDelayMs: 5,
      circuitFailureThreshold: 1,
      circuitResetTimeoutMs: 60000,
      failOpenDiscovery: false,
    });

    await assert.rejects(() =>
      strict.register({
        ...fixtures.registration_request,
        metadata: { api_token: "leaked" },
      })
    );

    await assert.rejects(() => strict.discover("svc"));
    await assert.rejects(() => strict.discover("svc"), CircuitOpenError);

    const failOpen = new AmoebaClient({
      baseUrl: `http://127.0.0.1:${port}`,
      maxRetries: 0,
      circuitFailureThreshold: 1,
      failOpenDiscovery: true,
    });
    const list = await failOpen.discover("svc");
    assert.deepEqual(list, []);
  } finally {
    srv.close();
  }
});
