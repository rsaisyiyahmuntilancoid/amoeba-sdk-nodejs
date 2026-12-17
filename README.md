# Amoeba ASI SDK for Node.js / TypeScript

Paket ESM mendukung Node.js 18+.

```sh
npm install ./sdks/nodejs
```

```js
import { AmoebaClient } from "@amoeba/service-intelligence-sdk";
const client = new AmoebaClient({ baseUrl: process.env.AMOEBA_REGISTRY_URL, token: process.env.AMOEBA_CREDENTIAL });
```

TypeScript declarations tersedia di `types/index.d.ts`. Gunakan `register`, `heartbeat`, `reportHealth`, `updateMetadata`, `discover`, `startHeartbeatLoop`, dan `close`. NPM publik belum diterbitkan.
