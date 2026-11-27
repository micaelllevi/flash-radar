# Flash Radar

Acompanha os posts do [UOL Flash](https://www.uol.com.br/flash/) e mostra o que saiu de novo.
Roda sozinho no GitHub: a cada 5 minutos o GitHub Actions coleta os posts, guarda o histórico
no próprio repositório e publica a página no GitHub Pages. Não precisa de servidor nem de PC ligado.

> Projeto independente e não oficial, sem vínculo com o UOL. Usa endpoints públicos que o próprio
> site usa; podem mudar sem aviso.

## Como funciona

```
GitHub Actions (a cada 5 min)                 histórico
  └─ scripts/coletar.mjs
       ├─ recommend.flash.uol.com.br   feed cronológico (paginado por media_ids)
       ├─ c.jsuol.com.br/jupiter-feed  data de publicação, legenda, perfis
       └─ api.mais.uol.com.br          duração dos vídeos
  ├─ data/posts.json   histórico completo (commitado; até 5.000 posts)
  └─ site/posts.json   os 600 mais recentes → publicado com site/index.html no GitHub Pages

Cloudflare Worker (a cada 30 s, com a página aberta)    ao vivo
  └─ worker/flash-api.js   GET /posts → os 18 posts mais recentes, mesmo formato
```

O feed do UOL só aceita pedidos vindos de `www.uol.com.br`, então o navegador não consegue lê-lo
direto. O Worker faz essa leitura no servidor e libera o resultado só para o Flash Radar (não é um
proxy aberto). A página junta o que vem ao vivo com o histórico; sem Worker, ela usa só o histórico.

Na página, os posts que chegaram **desde a sua última visita** ficam em verde (guardado no
navegador), o título da aba mostra quantos são, e o sino 🔔 ativa avisos do navegador para posts
novos com a aba em segundo plano. Há busca, filtro por tipo e agrupamento por dia.

## Colocar no ar (uma vez)

1. Crie um repositório **público** vazio no GitHub (ex.: `flash-radar`). O GitHub Pages gratuito exige repositório público.
2. Envie este projeto:
   ```powershell
   git remote add origin https://github.com/SEU-USUARIO/flash-radar.git
   git push -u origin main
   ```
3. No repositório: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. Em **Actions**, abra *Coletar e publicar* e clique **Run workflow** (ou espere o próximo horário).
5. A página fica em `https://SEU-USUARIO.github.io/flash-radar/`.

Se a coleta falhar, o GitHub manda um e-mail e o run aparece em vermelho na aba Actions.

## Tempo real (Cloudflare Worker, gratuito)

1. Crie uma conta em [dash.cloudflare.com](https://dash.cloudflare.com/sign-up) (o plano Free basta:
   100 mil pedidos por dia).
2. **Workers & Pages → Create → Create Worker** (modelo "Hello World"), nome `flash-radar`, **Deploy**.
3. **Edit code**, apague tudo, cole o conteúdo de [`worker/flash-api.js`](worker/flash-api.js) e clique **Deploy**.
4. Abra `https://flash-radar.SEU-SUBDOMINIO.workers.dev/posts` — deve aparecer um JSON com posts.
5. Em [`site/index.html`](site/index.html), preencha `API_AO_VIVO` com esse endereço e faça push.

Se usar outro domínio para a página, inclua-o em `ORIGENS_PERMITIDAS` no Worker.
Pela linha de comando: `cd worker`, `npx wrangler login`, `npx wrangler deploy`.

## Rodar localmente

```powershell
node scripts/coletar.mjs
node scripts/servir.mjs        # página em http://localhost:8080
node scripts/worker-local.mjs  # Worker em http://localhost:8787 (a página local usa ele)
```

Requer Node 20 ou mais novo; não há dependências.

## Limites conhecidos

- O servidor do feed recusa URLs acima de ~4 KB, então cada coleta enxerga no máximo ~150 posts
  para trás — com coletas a cada 5 minutos, sobra.
- 5 minutos é o intervalo mínimo do GitHub Actions, e em horários de pico os runs podem atrasar
  de 5 a 20 minutos. A página aberta confere sozinha a cada minuto se chegou coleta nova.
- O GitHub desativa agendamentos de repositórios sem atividade por 60 dias; como cada coleta com
  posts novos gera um commit, isso não deve acontecer.
