# Dez Mundos (`peleja`)

Duelo de cartas em tempo real, um contra um. Jogo original do gênero "cartas + torres", em estilo anime: heróis e
vilões de dez mundos próprios (`PELEJA_WORLDS`). Nomes, personagens, poderes, arte e sons são criação do projeto:
não use personagens, golpes, lugares ou marcas de animes, séries e jogos conhecidos. Tela: `/peleja` no front.

O jogo nasceu como "Peleja", com tema de folclore, e depois foi "Coroa de Cinzas", medieval. Rota, tabelas, eventos e nomes internos continuam `peleja` para
manter links e dados. Cartas trocaram de id duas vezes: `PELEJA_OLD_CARDS` liga cada id antigo ao atual e `modernize()`
(`src/peleja/economy.ts`) converte coleção e baralhos ao carregar o jogador. Leia o estado sempre por `load()`.

## Partida

- Campo de 1800 × 2800 unidades, tique de 50 ms. Time Azul (lado 0) contra Vermelho (lado 1); cada jogador
  sempre se vê embaixo e de azul (o cliente do lado 1 espelha o desenho).
- Cada lado: duas torres e um castelo. Torre = 1 estrela; castelo = 3 e fim.
- 3 minutos, mana em dobro no último; empate abre 1 minuto de desempate (primeira torre decide; no fim,
  perde quem tiver a torre mais machucada).
- **Portal**: quem fica sozinho no centro por 1,5 s recarrega mana mais rápido até o rival tomar.
- 8 cartas no baralho, 4 na mão, a usada vai para o fim da fila.

## Cartas

- 80 cartas: 70 abertas (sujeitas à patente da raridade) e 10 presas a uma patente própria (`unlock`).
  `pelejaUnlocked(carta, patente)` decide o que cápsulas e mercado podem oferecer.
- Zênite é, de propósito, a mais forte no mano a mano e a mais cara (10 de mana). Um teste garante as duas coisas.
- Poderes são campos de `PelejaBody` (escudo, raio em cadeia, paralisia, sequência, salto, cura, pancada ao entrar e
  ao cair...). A interface descreve cada um a partir da tabela (`pelejaPowers`, no front).

## Arquitetura

| Parte | Onde |
| --- | --- |
| Cartas e balanceamento | `src/contracts/peleja-cards.ts` |
| Simulação determinística (só inteiros) | `src/contracts/peleja-sim.ts` |
| Eventos, operações (Zod), patentes, cápsulas | `src/contracts/peleja.ts` |
| Conexão, fila, salas, desafios | `src/peleja/peleja.gateway.ts`, `peleja-hub.ts` |
| Laço da partida, mão, CPU, W.O. | `src/peleja/match.service.ts`, `bot.ts` |
| Carteira, coleção, ranking, amigos | `src/peleja/player.service.ts`, `economy.ts` |
| Banco | `PelejaPlayer`, `PelejaFriendship`, `PelejaMatch` |

O servidor é a autoridade: valida carta, mana e lugar, carimba a jogada 6 tiques à frente e a transmite. Cada
aparelho roda a mesma simulação; a cada 10 tiques o servidor manda uma impressão digital do estado. Divergiu ou
caiu: o cliente pede `hello` e refaz a partida a partir da lista de jogadas. O cliente nunca envia resultado.
A mão do rival não é transmitida. Fora por 60 s = derrota.

## Desenho e animação (front, `src/features/peleja`)

- `art/`: figuras articuladas desenhadas em canvas (`anime.ts` base, `heroes.ts` gente, `creatures.ts` bichos e
  construções, `spells.ts` magias, `cast.ts` junta tudo e o tipo acusa carta sem arte). `puppet(id, lado, escala, pose)` devolve o quadro pronto de um
  cache limitado; poses: `idle`, `walk`, `hit` (0 a 0,5 prepara, 0,5 acerta, até 1 recolhe).
- `stage.ts`: escolhe a pose pelo estado da simulação (o preparo termina no tique do golpe), projéteis e magias.
- `fx.ts`: partículas, clarões, tremor, corpos caindo. Nada aqui altera a partida.
- "Modo leve" e "reduzir movimento" do sistema cortam partículas, tremor e clarão.

## Economia

Só moeda do jogo ("florins"); não há compra com dinheiro. Os números ficam em `PELEJA_PRIZES`, `PELEJA_PACKS`,
`PELEJA_ODDS` e `pelejaUpgrade`. Tetos diários de cápsulas e de treinos pagos evitam repetição infinita, e mais
de 5 ranqueadas em 24 h entre o mesmo par não rendem nada. Enquanto faltar carta, uma inédita sai garantida a cada
3 cápsulas. Amistosos usam todas as cartas no nível 5 e não valem prêmio.

Patentes: 8, de Novato a Lenda dos Mundos. A patente alcançada nunca se perde (só a divisão).

## Limites conhecidos

- Partidas, fila e salas ficam na memória de **uma** instância: reinício do servidor encerra partidas abertas sem
  mexer em troféus. Para várias instâncias seria preciso Redis e afinidade de sala.
- Mudar carta ou simulação muda o resultado das jogadas: publique o servidor antes do site e evite horários cheios.

## Ajustar o equilíbrio

Altere `peleja-cards.ts`, rode `npm test -- src/peleja` e `npm run contracts:sync` (o front precisa da mesma cópia).
Confira com muitas partidas de CPU contra CPU: na última medição (3229 partidas), toda carta ficou entre 45% e 58%
de vitórias.
