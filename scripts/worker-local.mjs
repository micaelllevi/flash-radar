// Roda o Worker localmente no Node, para testar sem a Cloudflare:
//   node scripts/worker-local.mjs   →  http://localhost:8787/posts
import { createServer } from "node:http";
import worker from "../worker/flash-api.js";

const PORTA = Number(process.env.PORT) || 8787;
createServer(async (req, res) => {
  const request = new Request(`http://localhost:${PORTA}${req.url}`, { method: req.method, headers: req.headers });
  const r = await worker.fetch(request, {}, { waitUntil() {} });
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(PORTA, "127.0.0.1", () => console.log(`Worker local: http://localhost:${PORTA}/posts`));
