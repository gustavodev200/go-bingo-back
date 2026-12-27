# Reinos da Mata

Jogo de estratégia online (`/reinos`): vila persistente, exército, invasões entre jogadores, clãs e guerras. Universo, personagens, arte, sons e vilas são próprios.

## Arquitetura

| Papel | Onde |
| --- | --- |
| Balanceamento, tipos e validação das operações | `src/contracts/reinos.ts` (espelhado no front) |
| Motor de batalha determinístico | `src/contracts/reinos-battle.ts` (roda igual no servidor e no cliente) |
| Regras puras da vila / rivais | `src/reinos/engine/village.ts`, `opponent.ts` |
| Jogador, vila e economia | `village.service.ts` |
| Matchmaking e batalha | `battle.service.ts` |
| Clãs e doações / guerras | `clan.service.ts`, `war.service.ts` |
| Ranking, amigos, chat, avisos | `social.service.ts` |
| Rotinas (batalha abandonada, guerras, temporada, limpeza) | `reinos.jobs.ts` |
| Entrada única | `reinos.gateway.ts`: evento `reinos:call` com `{ op, data }` e ack |

A autenticação é a do site (JWT do Supabase no handshake). No front tudo fica em `src/features/reinos`: `engine/` (canvas, sem React), `store.ts`, `battle.ts`, `panels/`.

## Autoridade do servidor

- O cliente nunca envia recursos, resultado ou troféus; só pede operações, validadas com Zod.
- Cada operação trava a linha da vila (`FOR UPDATE`, sempre em ordem de `userId`), então pedidos simultâneos não duplicam gasto. Há `CHECK` de carteira não negativa.
- Batalha: o servidor congela a vila rival, recebe só comandos com o tick (tolerância +10/−160 contra o relógio dele) e refaz a simulação para decidir estrelas, saque e troféus.
- Reenvio de comandos é inofensivo (`from`), e `battle_finish` é idempotente. Batalha abandonada fecha sozinha após 3 min 15 s.
- O motor usa só `+ - * /`, `sqrt`, `floor`, `min`, `max`. Não use `Math.random`, `pow` ou `sin` nele: quebraria a igualdade entre máquinas.

## Balancear

Mude as tabelas em `src/contracts/reinos.ts`, rode `npm run contracts:sync` e os testes `src/reinos`. O manual do jogo lê os nomes, os requisitos e boa parte dos números das mesmas tabelas. Mudar atributos altera replays antigos, que são re-simulados.

## Limites conhecidos

- Presença e notificações em tempo real ficam na memória de uma instância. Para várias instâncias é preciso um adaptador Redis no Socket.IO.
- Avisos aparecem dentro do jogo; não há push com o app fechado.
- Cristais só se ganham jogando; não há compra com dinheiro.
