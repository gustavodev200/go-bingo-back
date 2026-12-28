# Peleja

Duelo de cartas em tempo real, um contra um. Jogo original do gênero "cartas + torres": nome, universo
(folclore e cordel), cartas, arte, som e regras do terreiro são próprios. Tela: `/peleja` no front.

## Partida

- Campo de 1800 × 2800 unidades, tique de 50 ms. Cordão Azul (lado 0) contra Encarnado (lado 1); cada jogador
  sempre se vê embaixo e de azul (o cliente do lado 1 espelha o desenho).
- Cada lado: duas torres de violeiro e um coreto. Torre = 1 estandarte; coreto = 3 e fim.
- 3 minutos, fôlego em dobro no último; empate abre 1 minuto de desempate (primeira torre decide; no fim,
  perde quem tiver a torre mais machucada).
- **Terreiro**: quem fica sozinho no centro por 1,5 s recarrega fôlego mais rápido até o rival tomar.
- 8 cartas no baralho, 4 na mão, a usada vai para o fim da fila.

## Arquitetura

| Parte | Onde |
| --- | --- |
| Cartas e balanceamento | `src/contracts/peleja-cards.ts` |
| Simulação determinística (só inteiros) | `src/contracts/peleja-sim.ts` |
| Eventos, operações (Zod), patentes, envelopes | `src/contracts/peleja.ts` |
| Conexão, fila, salas, desafios | `src/peleja/peleja.gateway.ts`, `peleja-hub.ts` |
| Laço da partida, mão, CPU, W.O. | `src/peleja/match.service.ts`, `bot.ts` |
| Carteira, coleção, ranking, amigos | `src/peleja/player.service.ts`, `economy.ts` |
| Banco | `PelejaPlayer`, `PelejaFriendship`, `PelejaMatch` |

O servidor é a autoridade: valida carta, fôlego e lugar, carimba a jogada 6 tiques à frente e a transmite. Cada
aparelho roda a mesma simulação; a cada 10 tiques o servidor manda uma impressão digital do estado. Divergiu ou
caiu: o cliente pede `hello` e refaz a partida a partir da lista de jogadas. O cliente nunca envia resultado.
A mão do rival não é transmitida. Fora por 60 s = derrota.

## Economia

Só moeda do jogo ("tostões"); não há compra com dinheiro. Os números ficam em `PELEJA_PRIZES`, `PELEJA_PACKS`,
`PELEJA_ODDS` e `pelejaUpgrade`. Tetos diários de envelopes e de treinos pagos evitam repetição infinita, e mais
de 5 ranqueadas em 24 h entre o mesmo par não rendem nada. Enquanto faltar carta, uma inédita sai garantida a cada
3 envelopes. Amistosos usam todas as cartas no nível 5 e não valem prêmio.

Patentes: 8, de Aprendiz a Lenda do Sertão. A patente alcançada nunca se perde (só a divisão).

## Limites conhecidos

- Partidas, fila e salas ficam na memória de **uma** instância: reinício do servidor encerra partidas abertas sem
  mexer em troféus. Para várias instâncias seria preciso Redis e afinidade de sala.
- Mudar carta ou simulação muda o resultado das jogadas: publique o servidor antes do site e evite horários cheios.

## Ajustar o equilíbrio

Altere `peleja-cards.ts`, rode `npm test -- src/peleja` e `npm run contracts:sync` (o front precisa da mesma cópia).
