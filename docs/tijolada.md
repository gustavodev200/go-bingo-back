# Tijolada — tiro em primeira pessoa com bonecos de blocos

Mata-mata ao vivo para até 10 (5 contra 5 ou todos contra todos), com loja de armas, granadas e CPU, no
mesmo servidor NestJS dos outros jogos (namespace `/tijolada`). Roda no navegador e no PWA, no computador
e no celular. Nome, armas, mapa e bonecos são próprios: não usar marcas nem nomes de LEGO ou Counter-Strike.

## Arquitetura

| Arquivo | Responsabilidade |
|---|---|
| `src/contracts/tijolada.ts` | Regras da mesa, tipos, schemas Zod e eventos. |
| `src/contracts/tijolada-items.ts` | Tabela das armas, equipamentos e dinheiro (balanceamento). A ordem das armas é o índice que viaja na rede: novas entram no fim. |
| `src/contracts/tijolada-map.ts` | Mapa "Caixote" (44×30 m): só caixas alinhadas aos eixos, metade espelhada a 180°. |
| `src/contracts/tijolada-sim.ts` | **Simulação compartilhada** de um boneco: andar, pular, agachar, recarga, cadência, coice, espalhamento, acertos e loja. O front prevê com o mesmo código. |
| `src/tijolada/engine/match.ts` | Partida: comandos, tiros com compensação de lag, granadas, dinheiro, nascedouro, placar, prorrogação. |
| `src/tijolada/engine/bot.ts`, `nav.ts` | CPU: vê só o que está na frente (paredes, fumaça e clarão valem), mira com atraso e erro, anda por uma grade de 0,5 m. |
| `src/tijolada/tijolada-rooms.service.ts` | Salas em memória, times, CPU, reconexão, entrada no meio da partida, Arena. |

## Regras

- Contagem de 6 s parado (dá para comprar), depois mata-mata por 3, 5 ou 10 min ou até o limite (15, 30, 50 ou sem limite).
- Morreu, renasce em 3,5 s sem as armas. Compra-se morto, na contagem ou até 12 s depois de nascer; 2 s de proteção (acaba ao atirar).
- Dinheiro: começa com $800; eliminar rende conforme a arma (faca 1200, submetralhadora 500–600, escopeta 900, fuzil 300, Gavião 100), assistência 100, morrer rende de 500 a 1500 (cresce a cada morte seguida), +100 a cada 5 s, teto 12000.
- Cabeça multiplica o dano; capacete e colete reduzem conforme a arma; perna leva 75%. Facada pelas costas vale o triplo.
- Correr e pular abrem a mira; parar, agachar e atirar em rajadas curtas fecham. Armas de precisão só acertam com a luneta.
- Não há fogo amigo. A própria granada machuca (60%).
- Empate no fim do tempo: prorrogação até alguém abrir vantagem (máx. 60 s; depois decide o dano).

## Rede

- 30 Hz. O cliente manda `tijolada:input` por tick; o servidor consome um por tick (até três para esvaziar atraso, com orçamento contra acelerar o jogo).
- O próximo tick é marcado pela hora em que o anterior devia ter rodado (`tickDue`), com até 6 ticks de compensação por engasgo. Um `setTimeout` encadeado simples roda abaixo de 30 Hz, a fila de comandos enche e o jogador sente ~400 ms de atraso.
- Cada humano recebe um `tijolada:frame` volátil por tick com o mundo (~500 bytes para 10 jogadores) e o próprio estado em `me`. É **um pacote só** de propósito: o segundo volátil do mesmo tick é descartado pelo Socket.IO.
- `t` no comando é o tick em que o cliente desenhava os outros; o servidor confere o tiro contra as posições daquele instante (no máximo 0,4 s atrás).
- Eliminações vão também no anúncio confiável `tijolada:kill`.

## Entrar no meio da partida

Quem chega toma o lugar de uma CPU ou um lugar vago. Joga normalmente, mas aquela partida não cobra aposta nem rende pontos para ele, e sair não é abandono.

## Arena

`TIJOLADA` (entrada 30, vitória +50, peso 1, mínimo 90 s). Times: campeão em 1º. Todos contra todos: por eliminações entre quem começou. Com CPU vira partida contra a CPU. Migration `20261229200000_arena_tijolada`.

## Configuração (opcional)

- `TIJOLADA_RECONNECT_GRACE_MS` (padrão 30000) e `TIJOLADA_MAX_ROOMS` (padrão 200). Uma sala cheia de CPU custa ~0,06 ms por tick.
