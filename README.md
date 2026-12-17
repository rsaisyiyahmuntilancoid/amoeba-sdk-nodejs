# Amoeba ASI SDK for Node.js / TypeScript

SDK ESM untuk registrasi service, heartbeat/lease, discovery, health report, dependency metadata, dan shutdown deregistration.

## Persyaratan

- Node.js 18+
- Registry Amoeba yang dapat dijangkau
- Credential `asi_*` khusus service
- Endpoint `/health/live` dan `/health/ready` direkomendasikan

## Instalasi dari checkout

```sh
npm install /path/to/amoeba/SDKs/nodejs
```

Import menggunakan package name:

```js
import { AmoebaClient } from "@amoeba/service-intelligence-sdk";
```

Package belum dipublikasikan ke npm.

## Konfigurasi

```dotenv
AMOEBA_REGISTRY_URL=http://192.168.30.121:8080
AMOEBA_CREDENTIAL=asi_xxx
AMOEBA_SERVICE_NAME=orders-api
AMOEBA_SERVICE_ID=orders-api-prod-01
AMOEBA_ENVIRONMENT=production
AMOEBA_VERSION=1.0.0
AMOEBA_HOST_ID=host-orders-01
AMOEBA_ADVERTISED_ADDRESS=192.168.30.240
AMOEBA_PORT=9696
```

Jangan commit credential. Untuk aplikasi Express, muat environment sebelum membuat service.

## Penggunaan Express

```js
import express from "express";
import { AmoebaClient } from "@amoeba/service-intelligence-sdk";

const app = express();
let ready = false;

app.get("/health/live", (_req, res) => res.json({ status: "alive" }));
app.get("/health/ready", (_req, res) =>
  res.status(ready ? 200 : 503).json({ status: ready ? "ready" : "not_ready" })
);

const server = app.listen(Number(process.env.AMOEBA_PORT), async () => {
  const client = new AmoebaClient({
    baseUrl: process.env.AMOEBA_REGISTRY_URL,
    token: process.env.AMOEBA_CREDENTIAL,
    failOpenDiscovery: true,
  });

  await client.register({
    service: {
      id: process.env.AMOEBA_SERVICE_ID,
      name: process.env.AMOEBA_SERVICE_NAME,
      environment: process.env.AMOEBA_ENVIRONMENT,
      version: process.env.AMOEBA_VERSION,
    },
    runtime: {
      language: "node",
      language_version: process.version,
      framework: "express",
    },
    network: {
      host_id: process.env.AMOEBA_HOST_ID,
      address: process.env.AMOEBA_ADVERTISED_ADDRESS,
      port: Number(process.env.AMOEBA_PORT),
      protocol: "http",
    },
    health: {
      liveness: "/health/live",
      readiness: "/health/ready",
    },
  });

  ready = true;
  client.startHeartbeatLoop(15000);

  const shutdown = async () => {
    ready = false;
    await client.close();
    server.close();
  };

  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
});
```

Panggil register setelah server mendengarkan port. Jangan kirim token atau secret sebagai metadata.

## API

- `register(registration)`: registrasi instance.
- `heartbeat(payload)`: perbarui lease dan health.
- `reportHealth(status)`: kirim status health.
- `updateMetadata(metadata, dependencies)`: kirim metadata/dependency.
- `discover(name, options)`: resolve service name.
- `startHeartbeatLoop(intervalMs)`: mulai heartbeat, default 15 detik.
- `deregister()` / `close()`: hapus registration dan hentikan loop.

## Health dan metadata

```js
await client.reportHealth("healthy");
await client.reportHealth("degraded");
await client.updateMetadata(
  { owner: "team-orders", region: "rsam" },
  [{ target_service_name: "payment-api", dependency_type: "http", confidence: 1 }]
);
```

Status valid: `healthy`, `degraded`, `unhealthy`. Kunci metadata yang mengandung marker rahasia ditolak.

## Discovery

```js
const instances = await client.discover("payment-api", {
  environment: "production",
  healthyOnly: true,
});
```

Default `failOpenDiscovery=false`. Aktifkan `true` agar discovery menggunakan cache lama atau daftar kosong jika registry tidak dapat dijangkau.

## Troubleshooting

- `401 invalid or expired credential`: ganti dengan token baru atau rotate identity.
- `403 identity is not authorized`: nama service/environment pada payload tidak cocok dengan credential.
- `400 network.host_id is required`: field `network.host_id` kosong.
- `400 network.port must be between`: port di luar 1-65535.
- Instance expired: heartbeat loop berhenti atau proses Node mati.

Test:

```sh
cd SDKs/nodejs
npm test
```
