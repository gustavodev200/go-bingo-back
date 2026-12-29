# Arena Brawl — arena vista de cima em tempo real

2 a 6 jogadores (gente e CPU), servidor autoritativo a 20 Hz, no mesmo NestJS dos outros jogos.
Este documento é o contrato para quem faz o front.

> `src/arena/` e `contracts/arena.ts` são outra coisa: moedas e ranking de todos os jogos. O jogo é
> `src/arena-brawl/`, com namespace Socket.IO `/arena` e eventos `arena:*`.

## Arquivos

| Arquivo | Papel |
|---|---|
| `src/contracts/arena-brawl.ts` | Tipos, constantes (`BRAWL`), schemas Zod e nomes dos eventos |
| `src/contracts/arena-brawl-heroes.ts` | Fichas dos heróis (só dados) |
| `src/contracts/arena-brawl-maps.ts` | 6 mapas em texto, 2 por modo |
| `src/contracts/arena-brawl-physics.ts` | Movimento e colisão, sem estado: o front prevê com o mesmo código |
| `src/arena-brawl/arena-engine.ts` | Simulação pura (sem Nest nem socket) |
| `src/arena-brawl/arena-bot.ts` | CPU: só vê o que um jogador veria |
| `src/arena-brawl/arena-brawl.service.ts` | Salas, fila pública, reconexão, revanche, moedas e ranking |
| `src/arena-brawl/arena-brawl.gateway.ts` / `.publisher.ts` | Socket.IO: login, validação, limite de envio |

Os quatro `contracts/` vão para o front com `npm run contracts:sync` (roda no back e reescreve
`go-bingo-front/src/contracts/`). Importe de `@/contracts`; não copie números à mão.

**Ordem de publicação:** o front com os contratos novos vai ao ar **antes** (ou junto) do back. O front
antigo recusa o jogo `ARENA_BRAWL` que o back novo passa a listar em `GET /me/stats`, e a tela de perfil quebra.
Ao sincronizar, complete também `LUCK` em `features/arena/arena-rules.tsx`.

## Conexão

```ts
const socket = io(`${API_URL}/arena`, { auth: { token: supabaseAccessToken }, transports: ['websocket'] });
```

- Token inválido: `connect_error` com `message: 'UNAUTHENTICATED'`.
- Quem já está numa sala recebe tudo de novo ao conectar, sem pedir: `room_state` e, conforme a fase,
  `match_start` ou `match_end`. É só redesenhar com o que chegar.
- Caiu: a CPU joga no lugar por 15 s. Não voltou, ou saiu: a CPU fica até o fim e conta como abandono.
- Ao receber `match_start`, recomece `seq` em **1** e jogue fora previsões antigas.

## Cliente → servidor

Todos aceitam ack `{ ok: true, data } | { ok: false, error: { code, message } }`. Erros vão também em
`arena:error`; mostre `message`, já em português. `arena:input` não tem ack.

| Evento | Payload | Observação |
|---|---|---|
| `arena:create_room` | `{ mode, teamSize, visibility, mapId?, heroId, playerName?, maxPlayers? }` | ack `{ room, mySlot }`. Sem `mapId`, sorteia. `maxPlayers` só no solo: 2 a 6, padrão 4 |
| `arena:join_room` | `{ roomCode, heroId }` ou `{ mode, teamSize, heroId }` | com código entra na sala; sem código procura partida pública (ou abre uma) |
| `arena:leave_room` | `{}` | |
| `arena:select_hero` | `{ heroId }` | só no lobby |
| `arena:switch_team` | `{ team: 0 \| 1, slotIndex? }` | privada. `slotIndex`: anfitrião move outra pessoa ou CPU |
| `arena:toggle_bot` | `{ slotIndex, enabled }` | privada, anfitrião |
| `arena:update_settings` | `{ mode?, teamSize?, mapId?, maxPlayers? }` | privada, anfitrião. Não estava no pedido original: é como se troca modo e mapa no lobby |
| `arena:start_match` | `{}` | privada, anfitrião, com `canStart: true` |
| `arena:input` | `{ seq, moveX, moveZ, aimX, aimZ, fire, super, autoAim }` | ver *Comandos* |
| `arena:request_rematch` | `{}` | ver *Revanche* |

- `mode`: `solo_showdown` (`teamSize: 1`), `knockout` ou `brawl_ball` (`teamSize: 2 | 3`).
- `heroId`: `titan`, `blaster`, `spark`, `bard`.
- `mapId`: `clareira`, `ruinas` (solo) · `canion`, `trincheira` (knockout) · `campinho`, `beco` (bola).
- `playerName` é aceito e **ignorado**: o nome vem do perfil logado. Sem apelido: erro `NICKNAME_REQUIRED`.
- Times são números: `0` = A (embaixo, z positivo), `1` = B. No solo, `team` = `slot`.

## Servidor → cliente

| Evento | Conteúdo |
|---|---|
| `arena:room_state` | Sala inteira. Ignore `version` menor que a última. `autoStartAt - serverTime` = espera da fila pública |
| `arena:match_start` | `{ mySlot, mode, teamSize, mapData, initialSnapshot, heroesConfig }` |
| `arena:snapshot` | Estado a 20 Hz, pode ser descartado em rede ruim. Só o que você pode ver |
| `arena:event` | Efeitos e sons, um por mensagem, garantidos e em ordem |
| `arena:match_end` | `{ winner, score, placements, stats, rankedEligible }`. `winner: null` = empate (só na bola) |
| `arena:removed` | `{ code, reason: 'left' \| 'expired' \| 'no_rematch' }`: volte para a tela inicial |
| `arena:error` | `{ code, message }` |

Numa sala pública que acabou de encher, `match_start` pode chegar **antes** do ack de `join_room`.

### Snapshot

- Inimigo ausente de `players` = escondido no arbusto. Abatido vem com `alive: false`.
- `ammo` (0 a 3, fração = recarga) e `super` (0 a 100) só vêm para você e seu time.
- `rot = atan2(x, z)`. `leap` de 0 a 1 = no ar (desenhe a altura, por exemplo `sin(leap * π)`).
- `timer`: segundos que faltam da contagem, da pausa, do tempo de jogo (bola) ou até a nuvem fechar (outros).
- `ball.holder`: quem carrega; a posição é a do jogador, desenhe a bola à frente dele.

### Eventos (`type`)

`attack`, `hit` (`by: null` = nuvem), `kill`, `wall_break`, `super_used`, `super_land`, `heal`, `cube_taken`,
`turret_down`, `ball_kick`, `goal`, `round_start`, `round_end`, `overtime`, `respawn`.

**Mapa:** `wall_break` traz os índices (`linha * width + coluna`) que viraram chão, inclusive caixas;
`round_start` traz `rows` completo. Aplique os dois na grade usada na previsão.

## Comandos e previsão

- Mande um `arena:input` a cada 50 ms, com `seq` crescente a partir de 1. Mais rápido não anda mais: sobra é
  descartada. Mais de 40 por segundo é ignorado.
- `aimX/aimZ`: direção; o tamanho (0 a 1) é a distância do salto do titan e da torreta.
- `fire` / `super`: mande `true` ao soltar o botão. Segurar `fire` repete no ritmo do herói.
- Toque rápido sem mirar: `autoAim: true`. Com a bola: chuta se o gol está aberto, senão passa para o aliado à frente.
- Com a bola, `fire` chuta (sem gastar munição) e `super` dá um chute forte que quebra parede.

```ts
// a cada 50 ms: prever o próprio personagem
brawlWalk(grid, me, input.moveX, input.moveZ, speed, BRAWL.playerRadius, BRAWL_DT);
// a cada snapshot: volte à posição recebida e reaplique os comandos com seq > lastProcessedSeq
```

`grid = brawlGrid(mapData.rows)`; `speed = heroesConfig[heroId].speed`, vezes `BRAWL.ballCarrySpeed` com a bola.
Não preveja na contagem, na pausa, morto, no salto ou sendo empurrado. Os outros: interpole ~100 ms atrás.

## Regras

- **Solo:** último vivo vence. Caixa solta cubo (+400 HP, +10% de dano); quem cai solta os seus e mais um.
  A nuvem começa aos 30 s e fecha aos 120 s.
- **Knockout:** vence quem fizer 2 rodadas, sem renascer. Nuvem dos 45 s aos 80 s. O mapa volta inteiro a cada rodada; a barra de super fica.
- **Bola:** 2 gols ou mais gols em 2min30. Empate: prorrogação de até 60 s sem paredes quebráveis, gol de ouro;
  sem gol, empate. Renasce em 4 s.
- **Todos:** 3 munições; cura depois de 3 s sem atacar nem apanhar; arbusto esconde além de 2,5 blocos e revela
  por 1 s quem atira ou apanha.

## Revanche

- Privada: volta ao lobby quando o anfitrião pede ou todos os conectados pedem.
- Pública: do primeiro pedido, os outros têm 15 s. Quem não aceitar recebe `removed`; os demais voltam à fila.

## Moedas e ranking

`rankedEligible` é `true` em sala pública e `false` em privada (que não paga nada nem pontua).

Na pública, com gente em lados opostos, os **humanos disputam entre si** entrada de 30 moedas e pontos, mesmo que
CPUs completem a mesa. Isso é uma exceção à regra geral de `docs/arena.md`. Sem adversário humano vira *partida contra a CPU*
(10 ou 5 moedas, sem ranking). Empate não paga. O resultado está em `GET /arena/latest`, como nos outros jogos.

Banco: valor `ARENA_BRAWL` no enum `ArenaGame` (migration `20261229230000_arena_brawl`); cada partida pública grava
`MatchResult` por humano. Salas ficam em memória: reiniciar o servidor as derruba.

## Variáveis de ambiente (opcionais)

| Variável | Padrão | |
|---|---|---|
| `ARENA_BRAWL_RECONNECT_GRACE_MS` | 15000 | Tempo para voltar depois de cair |
| `ARENA_BRAWL_FILL_MS` | 15000 | Espera na fila antes de completar com CPU |
| `ARENA_BRAWL_MAX_ROOMS` | 200 | Salas ao mesmo tempo |

## Novo herói ou mapa

Herói: id em `BRAWL_HERO_IDS` e ficha em `BRAWL_HEROES`. Mapa: id em `BRAWL_MAP_IDS` e desenho em `BRAWL_MAPS`;
os testes conferem se é fechado, simétrico e sem canto preso.
