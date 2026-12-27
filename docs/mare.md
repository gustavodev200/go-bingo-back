# Maré Brava — sobrevivência multiplayer em primeira pessoa

Jogo **original** do gênero survival (coletar → craftar → construir → raidar), leve o bastante para o navegador do celular.
Nome, ilha, criaturas, itens, visual e interface são próprios; de outros jogos vêm só as mecânicas comuns do gênero.

**Cenário:** uma ilha brasileira isolada depois que o Projeto Farol, uma estação de energia, foi abandonado. Os náufragos
disputam o que sobrou, e as **sentinelas** (autômatos com cabeça de lampião) ainda guardam as instalações. A moeda de
pesquisa é o **lúmen**, cristal que o farol produzia.

## Decisões

| Tema | Escolha | Por quê |
|---|---|---|
| Motor | three.js direto, sem React no loop | já é dependência; React só no HUD, menos lixo de memória por quadro |
| Modelos | gerados por código, cores por vértice | nenhum download de asset, sem licença de terceiros, poucas draw calls |
| Rede | Socket.IO no NestJS atual, namespace `/mare` | mesma auth, deploy e observabilidade dos outros jogos |
| Autoridade | servidor simula comandos; cliente prevê e reconcilia | cliente nunca envia posição, dano ou item |
| Mapa | função determinística da semente | servidor e cliente geram a mesma ilha; só diferenças trafegam |
| Persistência | um snapshot JSON por mundo | mochilas e baús salvos juntos, numa escrita atômica: queda não duplica item |
| Moedas/ranking | fora da Arena | mundo contínuo, sem partida que termine para liquidar |

## Camadas

```
contracts/mare-items.ts   itens, receitas, pesquisa, peças e custos       (back + front)
contracts/mare-world.ts   relevo, recursos, locais, colisão, movimento    (back + front)
contracts/mare.ts         eventos e schemas Zod                           (back + front)
mare/engine/*             regras puras: inventário, construção, criaturas, mundo
mare/mare-worlds.service  carrega, roda, salva e reinicia mundos
mare/mare.gateway         auth, Zod, rate limit
front features/mare/*     game (loop/predição), scene (3D), telas (HUD/painéis)
```

## Fases

| Fase | Situação |
|---|---|
| 1. Protótipo: FPS, mapa, coleta, mochila, fabricação | pronta |
| 2. Sobrevivência: fome, sede, temperatura, sangramento, veneno, radiação, animais | pronta |
| 3. Construção: peças, 4 materiais, portas, baús, armário, manutenção, desgaste | pronta |
| 4. Multiplayer: mundos persistentes, chat geral/privado/clã, reconexão | pronta |
| 5. Combate: corpo a corpo, arco, armas de fogo, armadura, dano por região, saque | pronta |
| 6. Progressão: bancadas 1 a 3, pesquisa, mesa de estudo, ruínas, sentinelas, mercador | pronta |
| 7. Otimização: qualidade automática, limites de taxa, testes | pronta; falta medir em celulares reais |

## Regras

- Até 30 pessoas por ilha. Um dia dura 24 minutos.
- Morrer larga tudo no corpo por 15 minutos; o retorno é numa praia ou numa esteira própria (recarga de 2 min).
- Ao desconectar, o corpo fica no mundo por 45 s.
- Construir é proibido perto dos locais fixos; o armário reserva o território, e o clã (até 6) compartilha o acesso.
- Sem manutenção no armário a base se desgasta. O mundo se atualiza pelo tempo parado quando alguém volta.
- Cada conta registrada tem uma ilha própria; convidados jogam, mas não criam. A oficial é `MAREAA` (PvP, 2x, 30 dias).
- Reinício opcional do mundo em 7, 15 ou 30 dias.

## Controles

| | Computador | Celular |
|---|---|---|
| Andar / correr | WASD / Shift | analógico / até o fim |
| Olhar | mouse | arrastar à direita |
| Agir / mirar | clique / botão direito | botão grande (arrastar também mira) |
| Pular, agachar | Espaço, C | botões |
| Interagir, recarregar | E, R | botões |
| Mochila, fabricar, peças, girar | Tab, F, Q, Z | botões e abas |
| Mapa, clã, chat | M, K, T | botões e abas |

## Eventos (`/mare`)

Cliente: `mare:list`, `mare:create`, `mare:join`, `mare:leave`, `mare:input`, `mare:act`.
Servidor: `mare:frame` (posições próximas), `mare:world` (diferenças), `mare:me` (só do jogador), `mare:fx`, `mare:chat`,
`mare:dead`, `mare:reset`.

## Operação

- `MARE_MAX_LIVE` (6): ilhas rodando ao mesmo tempo. `MARE_MAX_WORLDS` (200): ilhas criadas por jogadores.
- Salva a cada 20 s e ao desligar: uma queda brusca perde no máximo os últimos 20 s, para todos igualmente.
- Uma única instância do back: `epoch` impede que um processo antigo salve por cima.

## Testes

`npx jest src/mare contracts/mare` no back; `npx vitest run src/features/mare` no front. A cena 3D (`scene/`) depende de
WebGL e é conferida no navegador.

## Fora desta versão

Eletricidade e irrigação automática, veículos, animais domesticáveis, mercado entre jogadores, rios, reciclador, missões
e lista de amigos.
