# Snake.io — salas multiplayer em tempo real

Snake.io/Slither em salas públicas ou privadas (código de 6 letras), até 20 jogadores, só humanos online:
cada um controla uma cobra, come pontos para crescer e elimina os outros fazendo-os bater no próprio corpo.
Dentro da sala a arena roda sem parar: entra, joga, morre e joga de novo quando quiser. Roda sobre Socket.IO no mesmo servidor NestJS dos outros jogos
(namespace `/snake`, sem infraestrutura nova).

## Arquitetura

```
front (Next)                          back (NestJS)
features/snake ──socket.io /snake──▶ SnakeGateway         auth JWT, Zod, rate limit
  interpolação ~100 ms                 │
  canvas neon                          ▼
                                     SnakeRoomsService    autoridade: salas, jogadores, anfitrião, loop 20 Hz, ranking
                                       │
                                       ▼
                                     Arena (engine)       regras puras: movimento, grade espacial, colisões, comida
```

| Arquivo | Responsabilidade |
|---|---|
| `src/contracts/snake.ts` | Constantes, skins, schemas Zod, eventos e o **codec binário do frame** (servidor codifica, front decodifica). |
| `src/snake/engine/arena.ts` | Arena: movimento com giro limitado, corpo que segue o rastro da cabeça, grade espacial, colisões, comida, restos, impulso. |
| `src/snake/snake-rooms.service.ts` | Salas em memória (pública/privada, 20 lugares), anfitrião, reconexão, jogadores (assistindo → jogando → morto), frames por jogador e ranking. |
| `src/snake/snake.gateway.ts` | Handlers Socket.IO: autenticação, validação, rate limit. |
| `src/snake/snake-publisher.ts` | Emissão por socket (frames voláteis), para `room:CODE` e lista pública (debounce 300 ms). |

## Regras

- Arena circular de raio 2000 (cabe bem até 20 cobras). Encostar a cabeça na borda vermelha mata.
- Cabeça no corpo de outra cobra mata (o próprio corpo não). Cabeça com cabeça: a claramente maior vence; parecidas morrem as duas.
- Pontos coloridos dão massa; massa aumenta comprimento e espessura. Cobra grande vira mais devagar e enxerga mais longe.
- O corpo segue exatamente o caminho da cabeça (rastro), como no slither: não corta curvas nem encolhe nas viradas.
- Ao morrer, ~80% da massa vira restos brilhantes nas cores da cobra (somem em 60 s).
- Impulso: 360 em vez de 170 unidades/s, gasta 7 de massa/s (cai como pontos atrás da cauda). Precisa de massa > 15.
- CPU: o anfitrião escolhe de 0 a 10 cobras da CPU (`snake:set_bots`, padrão 4); elas entram ou saem uma por segundo e não ocupam lugar de jogador. A sala é apagada quando o último sai.

## Eventos (`/snake`)

Cliente → servidor (ack `{ ok, data } | { ok: false, error }`):

| Evento | Payload | Ack |
|---|---|---|
| `snake:create` | `{ isPublic? }` | snapshot `{ state, radius, meta }` |
| `snake:watch_rooms` / `snake:unwatch_rooms` | `{}` | lista pública / `null` |
| `snake:join` | `{ code }` | snapshot (também é a reconexão) |
| `snake:set_visibility` | `{ isPublic }` (anfitrião) | `null` |
| `snake:set_bots` | `{ count }` 0–10 (anfitrião) | `null` |
| `snake:play` | `{ skin }` (índice em `SNAKE_SKINS`: 12 neon + 20 clubes da Série A 2026) | `{ id }` — nasce uma cobra com o apelido do perfil |
| `snake:leave` | `{}` | `null` — sai da sala (a cobra viva morre) |
| `snake:input` | `{ a, b }` direção absoluta (rad) e impulso | sem ack |
| `snake:view` | `{ w, h }` unidades do mundo visíveis (limitado a 300–4000) | sem ack |

Servidor → cliente: `snake:state` (sala, com `version`), `snake:rooms_updated`, `snake:frame` (binário, volátil, 20 Hz,
só o que cabe na tela do jogador), `snake:meta`, `snake:leaderboard` (1 Hz: top 10, minimapa, posição),
`snake:feed` (abates), `snake:dead` (resumo da vida).

## Rede

- Servidor autoritativo a 20 Hz. O cliente manda só direção + impulso quando mudam (≤ 30/s).
- Frame binário com Int16 em meias unidades. Vai só um ponto do corpo a cada dois (mais a cauda; o cliente desenha o do meio) e a lista de comida só a cada `SNAKE_FOOD_EVERY` frames (4 Hz; nos outros a contagem é `0xFFFF`). O cliente some na hora com o ponto que uma cabeça engoliu. Média ~1,2 KB por frame numa tela 1600×900.
- Inputs: limite 60/s; view 10/s; demais ações 10/s; criar sala 3/10 s. Payload inválido é descartado em silêncio.
- Socket caiu = a cobra morre (estilo .io), mas o lugar na sala fica reservado por `SNAKE_RECONNECT_GRACE_MS`; o anfitrião passa para alguém conectado.

## Configuração

| Variável | Padrão | Uso |
|---|---|---|
| `SNAKE_RECONNECT_GRACE_MS` | 30000 | Janela de reconexão. |
| `SNAKE_MAX_ROOMS` | 200 | Salas em memória (cada uma roda um loop de 20 Hz). |

## Limitações

Estado só em memória (deploy encerra arenas), uma instância, sem ranking/moedas persistentes.

## Testes

`src/snake/engine/arena.spec.ts`, `src/snake/snake-arenas.service.spec.ts` e `src/snake/snake.gateway.spec.ts`
(Nest real + clientes `socket.io-client`, sem banco). Rodam com `npm test`.

## Desempenho no cliente

Gráfico simples: fundo liso com grade, bolinhas e gomos chapados (sprites minúsculos copiados 1:1 em pixels
inteiros), sem brilho, pulsação ou partículas. Pontos interpolados ficam em buffers tipados reaproveitados por
cobra (quase nada de lixo para o coletor, que era o que causava as travadas). A qualidade se ajusta sozinha
(resolução até 1,5x, densidade de gomos e 30 fps no modo leve) conforme o tempo real de cada frame.
