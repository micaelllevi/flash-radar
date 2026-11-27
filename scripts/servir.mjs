// Servidor local só para testar a página:  node scripts/servir.mjs  →  http://localhost:8080
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, normalize, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = join(dirname(fileURLToPath(import.meta.url)), "..", "site");
const TIPOS = { ".html": "text/html; charset=utf-8", ".json": "application/json", ".css": "text/css", ".js": "text/javascript" };
const PORTA = Number(process.env.PORT) || 8080;

createServer(async (req, res) => {
  const caminho = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^([/\\])+/, "") || "index.html";
  const arquivo = join(SITE, caminho);
  if (!arquivo.startsWith(SITE)) return res.writeHead(403).end();
  try {
    const corpo = await readFile(arquivo);
    res.writeHead(200, { "Content-Type": TIPOS[extname(arquivo)] || "application/octet-stream", "Cache-Control": "no-store" }).end(corpo);
  } catch {
    res.writeHead(404).end("não encontrado");
  }
}).listen(PORTA, "127.0.0.1", () => console.log(`http://localhost:${PORTA}`));
