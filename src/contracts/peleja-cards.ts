/**
 * Cartas do Dez Mundos (código interno "peleja"): a única tabela de balanceamento, lida pelo servidor, pela
 * simulação e pela interface. Distâncias em centésimos de passo (100 = 1 passo);
 * tempos em tiques de 50 ms.
 */
export const PELEJA_RARITIES = ['ferro', 'prata', 'ouro', 'coroa'] as const;
export type PelejaRarity = (typeof PELEJA_RARITIES)[number];
export const PELEJA_RARITY_NAMES: Record<PelejaRarity, string> = {
  ferro: 'Comum',
  prata: 'Rara',
  ouro: 'Épica',
  coroa: 'Lendária',
};

export interface PelejaBody {
  hp: number;
  dmg: number;
  /** Tiques entre golpes. */
  hit: number;
  /** Alcance medido de borda a borda. */
  range: number;
  /** Passo por tique; 0 = construção. */
  speed: number;
  radius: number;
  /** O que consegue atingir. */
  hits: 'all' | 'ground' | 'build';
  air?: boolean;
  /** Raio do dano em área no alvo. */
  splash?: number;
  /** O dano em área sai em volta do próprio corpo. */
  around?: boolean;
  /** Dispara algo que viaja até o alvo. */
  shot?: boolean;
  /** Atravessa a água. */
  swims?: boolean;
  /** Embala na corrida: golpe seguinte em dobro. */
  charge?: boolean;
  /** Cura este percentual do dano causado. */
  drain?: number;
  /** Empurra o alvo. */
  knock?: number;
  /** Deixa o alvo lento por tantos tiques. */
  slow?: number;
  /** Deixa brasas por onde passa ou bate. */
  embers?: 'trail' | 'hit';
  /** Invisível até chegar perto ou bater. */
  sneaky?: boolean;
  /** Enfurece com menos da metade da vida. */
  fury?: boolean;
  /** Levanta de novo uma vez, com este percentual da vida. */
  rises?: number;
  /** Quem entra em cena quando ele cai. */
  leaves?: PelejaBodyId;
  /** Solta crias de tempos em tempos. */
  spawns?: { body: PelejaBodyId; every: number; count: number };
  /** Queima em volta sem parar (dano a cada 10 tiques). */
  aura?: number;
  /** Tiques de vida de uma construção. */
  life?: number;
  /** Escudo que apanha antes da vida, em percentual dela. */
  guard?: number;
  /** O golpe salta para até tantos inimigos vizinhos, com 60% do dano. */
  chain?: number;
  /** Prende o alvo por tantos tiques a cada golpe. */
  stun?: number;
  /** Cada golpe seguido no mesmo alvo soma este percentual (até 4 vezes). */
  combo?: number;
  /** Surge ao lado do alvo; tiques até poder repetir. */
  blink?: number;
  /** Cura aliados em volta a cada 10 tiques. */
  mend?: number;
  /** Pancada em volta ao chegar e ao cair. */
  entry?: PelejaBlast;
  burst?: PelejaBlast;
}
export interface PelejaBlast {
  r: number;
  dmg?: number;
  knock?: number;
}

export interface PelejaSpell {
  radius: number;
  /** Tiques até acontecer. */
  delay: number;
  dmg?: number;
  pulses?: number;
  root?: number;
  /** Tiques de bênção: aliados mais rápidos e curados. */
  party?: number;
  heal?: number;
  /** Negativo puxa para o centro. */
  knock?: number;
  slow?: number;
  /** Escudo dado aos aliados na área. */
  guard?: number;
}

export const PELEJA_WORLDS = {
  cometas: 'Rota dos Cometas',
  chuva: 'Cidade da Chuva',
  relogios: 'Academia dos Relógios',
  nuvens: 'Mar de Nuvens',
  circo: 'Circo da Meia-Lua',
  jardim: 'Jardim de Vidro',
  cozinha: 'Cozinha em Chamas',
  expresso: 'Expresso das Lanternas',
  sucata: 'Oficina Sucata',
  biblioteca: 'Biblioteca Viva',
} as const;
export type PelejaWorld = keyof typeof PELEJA_WORLDS;

export interface PelejaCard {
  name: string;
  cost: number;
  rarity: PelejaRarity;
  world: PelejaWorld;
  villain?: boolean;
  /** Só aparece em baús e no mercado a partir desta patente. */
  unlock?: number;
  kind: 'troop' | 'building' | 'spell';
  text: string;
  tip: string;
  body?: PelejaBody;
  count?: number;
  /** Pode entrar em qualquer ponto do campo. */
  anywhere?: boolean;
  spell?: PelejaSpell;
}

export const PELEJA_CARD_IDS = [
  'faiscas', 'astra', 'nilo', 'pacote', 'farol', 'vega', 'eclipse', 'zenite',
  'goteiras', 'garoa', 'trovao', 'poca', 'neon', 'enxurrada', 'moncao', 'tufao',
  'ponteiros', 'tique', 'cuco', 'pausa', 'iris', 'hora', 'ampulheta', 'meianoite',
  'pipas', 'baleote', 'brisa', 'arpao', 'ninho', 'ciro', 'nimbo', 'leviata',
  'palhacos', 'forcudo', 'confete', 'malabar', 'lola', 'canhao', 'mascara', 'rainha',
  'brotos', 'cacto', 'rosa', 'polen', 'erva', 'estufa', 'jade', 'orquidea',
  'pimentas', 'rolo', 'bolinho', 'wok', 'sopa', 'ramiro', 'caramelo', 'gula',
  'lanternas', 'brasa', 'sonia', 'vagao', 'gato', 'tunel', 'condutor', 'locomotiva',
  'parafusos', 'bia', 'torreta', 'ima', 'britadeira', 'geladeira', 'curto', 'mega',
  'origamis', 'nina', 'marcador', 'estante', 'poeta', 'rascunho', 'borrao', 'pagina',
] as const; // prettier-ignore
export type PelejaCardId = (typeof PELEJA_CARD_IDS)[number];
type Extra = 'louva' | 'torre' | 'castelo';
export type PelejaBodyId = PelejaCardId | Extra;

/** Sete cartas por mundo e um chefe, que só se libera subindo de patente. */
// prettier-ignore
export const PELEJA_CARDS: Record<PelejaCardId, PelejaCard> = {
  faiscas: {
    name: 'Trio Faísca', cost: 3, rarity: 'ferro', world: 'cometas', kind: 'troop', count: 3,
    text: 'Três entregadores novatos e uma aposta: quem chega primeiro?',
    tip: 'Bons para cercar quem anda sozinho.',
    body: { hp: 320, dmg: 66, hit: 22, range: 40, speed: 5, radius: 34, hits: 'ground' },
  },
  astra: {
    name: 'Astra Luneta', cost: 4, rarity: 'ferro', world: 'cometas', kind: 'troop',
    text: 'Mira estrelas de noite e encrenqueiros de dia.',
    tip: 'O maior alcance entre as tropas comuns. Deixe bem atrás.',
    body: { hp: 350, dmg: 127, hit: 30, range: 620, speed: 4.6, radius: 32, hits: 'all', shot: true },
  },
  nilo: {
    name: 'Nilo Rabo-de-Cometa', cost: 4, rarity: 'prata', world: 'cometas', kind: 'troop',
    text: 'Pega embalo no patinete estelar: a primeira pancada vale por duas.',
    tip: 'Solte de longe para dar tempo de embalar.',
    body: { hp: 980, dmg: 164, hit: 28, range: 60, speed: 5.4, radius: 42, hits: 'ground', charge: true },
  },
  pacote: {
    name: 'Encomenda Estelar', cost: 4, rarity: 'prata', world: 'cometas', kind: 'spell',
    text: 'Entrega expressa: quatro levas de estrela cadente na porta.',
    tip: 'Some com a Pausa Geral: ninguém sai de baixo.',
    spell: { radius: 290, delay: 14, dmg: 91, pulses: 4 },
  },
  farol: {
    name: 'Farol de Órbita', cost: 3, rarity: 'prata', world: 'cometas', kind: 'building',
    text: 'Guia viajantes. E empurra quem não foi convidado.',
    tip: 'Plante no meio do seu lado para atrair quem só quer construção.',
    body: { hp: 790, dmg: 77, hit: 22, range: 520, speed: 0, radius: 55, hits: 'ground', shot: true, knock: 45, life: 600 },
  },
  vega: {
    name: 'Vega Peso-Pena', cost: 4, rarity: 'ouro', world: 'cometas', kind: 'troop',
    text: 'Mexe na gravidade com dois dedos: tudo em volta fica pesado.',
    tip: 'Deixa turmas inteiras lentas.',
    body: { hp: 400, dmg: 69, hit: 28, range: 430, speed: 4.6, radius: 34, hits: 'all', shot: true, splash: 130, slow: 36 },
  },
  eclipse: {
    name: 'Capitão Eclipse', cost: 5, rarity: 'coroa', world: 'cometas', kind: 'troop', villain: true,
    text: 'Roubou um sol pequeno e agora não sabe onde guardar.',
    tip: 'A bola de sol atinge em área e deixa brasas no chão.',
    body: { hp: 970, dmg: 80, hit: 30, range: 230, speed: 5.8, radius: 44, hits: 'ground', shot: true, splash: 120, embers: 'hit' },
  },
  zenite: {
    name: 'Zênite, a Última Estrela', cost: 10, rarity: 'coroa', world: 'cometas', kind: 'troop', unlock: 3,
    text: 'A estrela mais antiga do céu cansou de olhar. Desceu para lutar.',
    tip: 'O mais forte dos Dez Mundos. Custa a mana inteira: escolha bem a hora.',
    body: { hp: 3800, dmg: 380, hit: 26, range: 120, speed: 5.2, radius: 52, hits: 'all', splash: 170, guard: 20, combo: 12, entry: { r: 300, dmg: 160, knock: 140 } },
  },
  goteiras: {
    name: 'Goteiras', cost: 2, rarity: 'ferro', world: 'chuva', kind: 'troop', count: 4,
    text: 'Pingam do teto em bando e somem no ralo.',
    tip: 'Baratas: distraem gigantes e fazem a mão girar.',
    body: { hp: 109, dmg: 62, hit: 20, range: 35, speed: 8, radius: 24, hits: 'ground' },
  },
  garoa: {
    name: 'Garoa Guarda-Chuva', cost: 3, rarity: 'ferro', world: 'chuva', kind: 'troop',
    text: 'Nada passa pelo guarda-chuva dela. Nem conversa fiada.',
    tip: 'O escudo apanha primeiro. Ótima na frente de atiradores.',
    body: { hp: 650, dmg: 100, hit: 24, range: 50, speed: 5, radius: 36, hits: 'ground', guard: 45 },
  },
  trovao: {
    name: 'Téo Trovão', cost: 4, rarity: 'prata', world: 'chuva', kind: 'troop',
    text: 'Engoliu um raio na infância. Soluça até hoje.',
    tip: 'O raio salta para mais dois inimigos.',
    body: { hp: 460, dmg: 92, hit: 26, range: 430, speed: 4.8, radius: 32, hits: 'all', shot: true, chain: 2 },
  },
  poca: {
    name: 'Poça Viva', cost: 3, rarity: 'prata', world: 'chuva', kind: 'troop',
    text: 'Parece só água. Até levantar.',
    tip: 'Atravessa o rio e empurra quem acerta.',
    body: { hp: 810, dmg: 124, hit: 24, range: 45, speed: 5.6, radius: 38, hits: 'ground', swims: true, knock: 60 },
  },
  neon: {
    name: 'Neon das Vielas', cost: 4, rarity: 'ouro', world: 'chuva', kind: 'troop',
    text: 'Você vê o reflexo na poça. Depois, mais nada.',
    tip: 'Fica escondida até chegar perto ou atirar.',
    body: { hp: 420, dmg: 129, hit: 24, range: 420, speed: 5.4, radius: 32, hits: 'all', shot: true, sneaky: true },
  },
  enxurrada: {
    name: 'Enxurrada', cost: 3, rarity: 'ouro', world: 'chuva', kind: 'spell',
    text: 'A rua vira rio e leva todo mundo de volta.',
    tip: 'Empurra longe e deixa lento: ganha segundos preciosos.',
    spell: { radius: 300, delay: 12, dmg: 174, knock: 200, slow: 80 },
  },
  moncao: {
    name: 'Dona Monção', cost: 4, rarity: 'coroa', world: 'chuva', kind: 'troop', villain: true,
    text: 'Onde ela pisa, chove há cem anos.',
    tip: 'Cada gota pesada deixa a turma inteira lenta.',
    body: { hp: 440, dmg: 45, hit: 26, range: 520, speed: 4.6, radius: 36, hits: 'all', shot: true, splash: 130, slow: 50, swims: true },
  },
  tufao: {
    name: 'Rei Tufão', cost: 7, rarity: 'coroa', world: 'chuva', kind: 'troop', villain: true, unlock: 2,
    text: 'Tem um olho só, bem no meio, e nunca pisca.',
    tip: 'Voa, e o golpe salta por toda a defesa.',
    body: { hp: 1080, dmg: 105, hit: 28, range: 260, speed: 4.2, radius: 56, hits: 'all', air: true, shot: true, chain: 4 },
  },
  ponteiros: {
    name: 'Dupla Ponteiro', cost: 3, rarity: 'ferro', world: 'relogios', kind: 'troop', count: 2,
    text: 'Ele atira nas horas, ela nos minutos.',
    tip: 'Acertam terra e ar. Deixe sempre atrás de alguém resistente.',
    body: { hp: 179, dmg: 50, hit: 20, range: 480, speed: 5, radius: 30, hits: 'all', shot: true },
  },
  tique: {
    name: 'Tique, a Atrasada', cost: 3, rarity: 'ferro', world: 'relogios', kind: 'troop',
    text: 'Perdeu o sinal, pulou o corredor e chegou antes.',
    tip: 'Surge do lado do alvo sem andar o caminho todo.',
    body: { hp: 650, dmg: 124, hit: 20, range: 40, speed: 6, radius: 30, hits: 'ground', blink: 110 },
  },
  cuco: {
    name: 'Cucos de Corda', cost: 3, rarity: 'ferro', world: 'relogios', kind: 'troop', count: 3,
    text: 'Saem do relógio de hora em hora, sempre zangados.',
    tip: 'Muita gente não alcança o céu. Aproveite.',
    body: { hp: 184, dmg: 65, hit: 21, range: 70, speed: 7, radius: 30, hits: 'all', air: true },
  },
  pausa: {
    name: 'Pausa Geral', cost: 3, rarity: 'prata', world: 'relogios', kind: 'spell',
    text: 'Todos os relógios param: ninguém anda nem bate.',
    tip: 'Prenda o ataque debaixo das suas torres.',
    spell: { radius: 260, delay: 10, dmg: 119, root: 90 },
  },
  iris: {
    name: 'Íris Mil Golpes', cost: 4, rarity: 'prata', world: 'relogios', kind: 'troop',
    text: 'Repete o mesmo segundo até acertar direito.',
    tip: 'Cada golpe no mesmo alvo dói mais. Boa contra gigantes.',
    body: { hp: 870, dmg: 80, hit: 14, range: 45, speed: 5.4, radius: 34, hits: 'ground', combo: 35 },
  },
  hora: {
    name: 'Hora Dobrada', cost: 3, rarity: 'ouro', world: 'relogios', kind: 'spell',
    text: 'Um minuto para eles, dois para você.',
    tip: 'Solte em cima do ataque que já chegou na torre.',
    spell: { radius: 320, delay: 6, party: 110, heal: 12 },
  },
  ampulheta: {
    name: 'Mestre Ampulheta', cost: 6, rarity: 'coroa', world: 'relogios', kind: 'troop', villain: true,
    text: 'Caiu? Ele vira a ampulheta e começa outra vez.',
    tip: 'Levanta uma vez, com metade da vida.',
    body: { hp: 860, dmg: 121, hit: 28, range: 70, speed: 4.4, radius: 46, hits: 'all', splash: 110, rises: 50 },
  },
  meianoite: {
    name: 'Diretora Meia-Noite', cost: 6, rarity: 'coroa', world: 'relogios', kind: 'troop', villain: true, unlock: 4,
    text: 'Quando ela bate o sino, a escola inteira congela.',
    tip: 'A badalada prende todos em volta do alvo.',
    body: { hp: 750, dmg: 100, hit: 40, range: 460, speed: 4.2, radius: 42, hits: 'all', shot: true, splash: 140, stun: 18 },
  },
  pipas: {
    name: 'Esquadrão Pipa', cost: 4, rarity: 'ferro', world: 'nuvens', kind: 'troop', count: 2,
    text: 'Dois pilotos, muita linha e nenhum freio.',
    tip: 'Voam e atiram de longe, mas caem fácil.',
    body: { hp: 240, dmg: 76, hit: 24, range: 330, speed: 6, radius: 30, hits: 'all', air: true, shot: true },
  },
  baleote: {
    name: 'Baleote', cost: 4, rarity: 'ferro', world: 'nuvens', kind: 'troop',
    text: 'Filhote de baleia-nuvem. Só quer deitar na sua torre.',
    tip: 'Voa direto para as construções. Leve antiaéreo contra ele.',
    body: { hp: 1440, dmg: 270, hit: 36, range: 40, speed: 4.6, radius: 50, hits: 'build', air: true },
  },
  brisa: {
    name: 'Brisa Cata-Vento', cost: 3, rarity: 'prata', world: 'nuvens', kind: 'troop',
    text: 'Sopra machucado e conta piada ruim. Os dois ajudam.',
    tip: 'Voa atrás da tropa e cura quem estiver perto.',
    body: { hp: 360, dmg: 35, hit: 26, range: 260, speed: 4.8, radius: 32, hits: 'all', air: true, shot: true, mend: 18, splash: 230 },
  },
  arpao: {
    name: 'Maré Arpão', cost: 4, rarity: 'prata', world: 'nuvens', kind: 'troop',
    text: 'Não paga pedágio de ponte: chega pela água.',
    tip: 'Cruza o rio e aparece onde ninguém defendeu.',
    body: { hp: 870, dmg: 176, hit: 26, range: 50, speed: 6.4, radius: 36, hits: 'ground', swims: true },
  },
  ninho: {
    name: 'Ninho de Pipas', cost: 5, rarity: 'prata', world: 'nuvens', kind: 'building',
    text: 'Tem sempre mais uma pipa saindo da oficina.',
    tip: 'Deixe no fundo: a pressão nunca acaba.',
    body: { hp: 500, dmg: 0, hit: 20, range: 0, speed: 0, radius: 60, hits: 'ground', life: 700, spawns: { body: 'pipas', every: 190, count: 1 } },
  },
  ciro: {
    name: 'Ciro Queda-Livre', cost: 4, rarity: 'ouro', world: 'nuvens', kind: 'troop', anywhere: true,
    text: 'Pula sem olhar. O chão que se cuide.',
    tip: 'Cai em qualquer canto e machuca quem estiver embaixo.',
    body: { hp: 1020, dmg: 171, hit: 26, range: 50, speed: 5.4, radius: 38, hits: 'ground', entry: { r: 220, dmg: 150, knock: 90 } },
  },
  nimbo: {
    name: 'Barão Nimbo', cost: 5, rarity: 'ouro', world: 'nuvens', kind: 'troop', villain: true,
    text: 'Cobra aluguel de quem olha para o céu.',
    tip: 'Bombardeia turmas do alto. Não alcança quem voa.',
    body: { hp: 860, dmg: 118, hit: 30, range: 220, speed: 4.6, radius: 44, hits: 'ground', air: true, shot: true, splash: 130 },
  },
  leviata: {
    name: 'Leviatã Branco', cost: 8, rarity: 'coroa', world: 'nuvens', kind: 'troop', unlock: 5,
    text: 'A nuvem mais antiga do mar. Acordou de mau humor.',
    tip: 'Voa, aguenta muito e explode ao cair.',
    body: { hp: 1480, dmg: 143, hit: 36, range: 110, speed: 3.4, radius: 66, hits: 'all', air: true, splash: 170, burst: { r: 280, dmg: 260, knock: 120 } },
  },
  palhacos: {
    name: 'Bobos de Mola', cost: 2, rarity: 'ferro', world: 'circo', kind: 'troop', count: 3,
    text: 'Saltam da caixa rindo. E estouram rindo também.',
    tip: 'Cada um explode ao cair. Perigo para turmas.',
    body: { hp: 120, dmg: 48, hit: 20, range: 35, speed: 7.4, radius: 26, hits: 'ground', burst: { r: 110, dmg: 60 } },
  },
  forcudo: {
    name: 'Bigorna, o Fortão', cost: 5, rarity: 'ferro', world: 'circo', kind: 'troop',
    text: 'Um giro do haltere e a fila inteira cai.',
    tip: 'Aguenta muito e limpa turmas inteiras.',
    body: { hp: 1530, dmg: 122, hit: 32, range: 60, speed: 3.6, radius: 54, hits: 'ground', splash: 190, around: true },
  },
  confete: {
    name: 'Bomba de Confete', cost: 2, rarity: 'ferro', world: 'circo', kind: 'spell',
    text: 'Colorida, barulhenta e nada inofensiva.',
    tip: 'Limpa turmas pequenas e empurra quem estiver leve.',
    spell: { radius: 210, delay: 12, dmg: 147, knock: 90 },
  },
  malabar: {
    name: 'Zuca Malabares', cost: 3, rarity: 'prata', world: 'circo', kind: 'troop',
    text: 'Nunca deixou cair um pino. Só em cima dos outros.',
    tip: 'Os pinos acertam em área, terra e ar.',
    body: { hp: 370, dmg: 81, hit: 26, range: 400, speed: 5, radius: 32, hits: 'all', shot: true, splash: 110 },
  },
  lola: {
    name: 'Lola Pião', cost: 4, rarity: 'prata', world: 'circo', kind: 'troop',
    text: 'Gira com duas fitas e corta para todo lado.',
    tip: 'Acerta terra e ar em volta. Pesadelo de turma pequena.',
    body: { hp: 820, dmg: 95, hit: 24, range: 110, speed: 5.4, radius: 34, hits: 'all', splash: 200, around: true },
  },
  canhao: {
    name: 'Canhão do Picadeiro', cost: 4, rarity: 'ouro', world: 'circo', kind: 'building',
    text: 'A atração principal voa. Sem volta.',
    tip: 'Alcança longe e acerta em área, mas só no chão.',
    body: { hp: 730, dmg: 144, hit: 44, range: 640, speed: 0, radius: 56, hits: 'ground', shot: true, splash: 140, life: 600 },
  },
  mascara: {
    name: 'Mestre Máscara', cost: 3, rarity: 'coroa', world: 'circo', kind: 'troop', villain: true, anywhere: true,
    text: 'Some no palco e aparece onde ninguém olhava.',
    tip: 'Entra em qualquer canto. A chegada empurra quem estiver perto.',
    body: { hp: 630, dmg: 140, hit: 22, range: 45, speed: 6.4, radius: 32, hits: 'ground', entry: { r: 230, knock: 140 } },
  },
  rainha: {
    name: 'Rainha do Picadeiro', cost: 6, rarity: 'coroa', world: 'circo', kind: 'troop', villain: true, unlock: 1,
    text: 'Estala os dedos e a plateia vira exército.',
    tip: 'Chama Bobos de Mola enquanto anda. Não deixe viva.',
    body: { hp: 640, dmg: 61, hit: 28, range: 300, speed: 3.8, radius: 42, hits: 'all', shot: true, spawns: { body: 'palhacos', every: 150, count: 2 } },
  },
  brotos: {
    name: 'Brotos', cost: 1, rarity: 'ferro', world: 'jardim', kind: 'troop', count: 2,
    text: 'Pequenos, verdes e muito convencidos.',
    tip: 'A carta mais barata: segura um golpe pesado por quase nada.',
    body: { hp: 132, dmg: 47, hit: 20, range: 35, speed: 6.4, radius: 24, hits: 'ground' },
  },
  cacto: {
    name: 'Cacto Boxeador', cost: 4, rarity: 'ferro', world: 'jardim', kind: 'troop',
    text: 'Treina abraço. Ninguém volta para o segundo.',
    tip: 'Firme na frente, bate forte de perto.',
    body: { hp: 1250, dmg: 136, hit: 24, range: 45, speed: 4.4, radius: 44, hits: 'ground' },
  },
  rosa: {
    name: 'Rosa Estilhaço', cost: 4, rarity: 'prata', world: 'jardim', kind: 'troop',
    text: 'Cada pétala é de vidro. Cada resposta, também.',
    tip: 'Atira rápido em terra e ar.',
    body: { hp: 450, dmg: 76, hit: 15, range: 440, speed: 5, radius: 32, hits: 'all', shot: true },
  },
  polen: {
    name: 'Nuvem de Pólen', cost: 3, rarity: 'prata', world: 'jardim', kind: 'spell',
    text: 'O exército inteiro começa a espirrar.',
    tip: 'Machuca e deixa tudo lento por um bom tempo.',
    spell: { radius: 280, delay: 10, dmg: 174, slow: 120 },
  },
  erva: {
    name: 'Erva Daninha', cost: 4, rarity: 'prata', world: 'jardim', kind: 'troop', villain: true,
    text: 'Cresce onde não chamam e suga o que encontra.',
    tip: 'Quase imbatível no um contra um; sofre contra turmas.',
    body: { hp: 850, dmg: 139, hit: 24, range: 45, speed: 4.6, radius: 36, hits: 'ground', drain: 60 },
  },
  estufa: {
    name: 'Estufa Ardente', cost: 3, rarity: 'ouro', world: 'jardim', kind: 'building',
    text: 'Lá dentro faz sempre meio-dia de verão.',
    tip: 'Derrete turmas. Ponha no caminho, não atrás da torre.',
    body: { hp: 1020, dmg: 0, hit: 20, range: 0, speed: 0, radius: 55, hits: 'all', life: 520, aura: 75, splash: 270 },
  },
  jade: {
    name: 'Jade e Louva', cost: 5, rarity: 'ouro', world: 'jardim', kind: 'troop',
    text: 'Ela atira, o louva-a-deus carrega. Se ela cai, ele continua.',
    tip: 'São duas tropas numa carta só.',
    body: { hp: 560, dmg: 90, hit: 22, range: 380, speed: 5.4, radius: 46, hits: 'all', shot: true, leaves: 'louva' },
  },
  orquidea: {
    name: 'Imperatriz Orquídea', cost: 6, rarity: 'coroa', world: 'jardim', kind: 'troop', villain: true, unlock: 3,
    text: 'O jardim inteiro cresce em volta do trono dela. Com raiz.',
    tip: 'Fere em área e se cura com cada ferida.',
    body: { hp: 1090, dmg: 98, hit: 28, range: 150, speed: 4, radius: 46, hits: 'all', splash: 150, drain: 45 },
  },
  pimentas: {
    name: 'Pimentinhas', cost: 3, rarity: 'ferro', world: 'cozinha', kind: 'troop', count: 3,
    text: 'Três ardidas que não sabem falar baixo.',
    tip: 'Rápidas: ótimas para punir torre sozinha.',
    body: { hp: 210, dmg: 71, hit: 18, range: 35, speed: 7, radius: 28, hits: 'ground' },
  },
  rolo: {
    name: 'Vó Rolo-de-Massa', cost: 4, rarity: 'ferro', world: 'cozinha', kind: 'troop',
    text: 'Ninguém sai da mesa sem repetir.',
    tip: 'Cada pancada joga longe. Segura gigantes na ponte.',
    body: { hp: 1200, dmg: 145, hit: 28, range: 50, speed: 4.4, radius: 40, hits: 'ground', knock: 70 },
  },
  bolinho: {
    name: 'Bolinho Gigante', cost: 4, rarity: 'ferro', world: 'cozinha', kind: 'troop',
    text: 'Fofo, recheado e rolando na direção do seu portão.',
    tip: 'Ignora tropas e corre direto para as torres.',
    body: { hp: 1720, dmg: 230, hit: 32, range: 35, speed: 7, radius: 46, hits: 'build' },
  },
  wok: {
    name: 'Chef Labareda', cost: 5, rarity: 'prata', world: 'cozinha', kind: 'troop',
    text: 'Se não pegou fogo, ainda está cru.',
    tip: 'Panelada em área que alcança o ar.',
    body: { hp: 710, dmg: 110, hit: 30, range: 320, speed: 4.6, radius: 40, hits: 'all', shot: true, splash: 140 },
  },
  sopa: {
    name: 'Sopa da Casa', cost: 3, rarity: 'prata', world: 'cozinha', kind: 'spell',
    text: 'Uma colherada e ninguém sente mais nada.',
    tip: 'Dá escudo e cura leve para quem está na área.',
    spell: { radius: 280, delay: 6, party: 40, heal: 6, guard: 139 },
  },
  ramiro: {
    name: 'Ramiro Duas-Facas', cost: 4, rarity: 'ouro', world: 'cozinha', kind: 'troop',
    text: 'Com fome, ele é outra pessoa.',
    tip: 'Com pouca vida, bate e corre muito mais.',
    body: { hp: 940, dmg: 129, hit: 22, range: 45, speed: 5.4, radius: 38, hits: 'ground', fury: true },
  },
  caramelo: {
    name: 'Dragão Caramelo', cost: 6, rarity: 'coroa', world: 'cozinha', kind: 'troop',
    text: 'Doce por fora, mil graus por dentro.',
    tip: 'O chão continua queimando por onde ele passa.',
    body: { hp: 1710, dmg: 167, hit: 28, range: 90, speed: 4.6, radius: 54, hits: 'all', embers: 'trail' },
  },
  gula: {
    name: 'Barão Gula', cost: 7, rarity: 'coroa', world: 'cozinha', kind: 'troop', villain: true, unlock: 5,
    text: 'Comeu o cardápio, a mesa e o gerente.',
    tip: 'Cada mordida enche a barriga e a vida.',
    body: { hp: 1840, dmg: 149, hit: 30, range: 55, speed: 3.6, radius: 64, hits: 'ground', drain: 50 },
  },
  lanternas: {
    name: 'Lanterninhas', cost: 3, rarity: 'ferro', world: 'expresso', kind: 'troop', count: 3,
    text: 'Almas miúdas que perderam o trem.',
    tip: 'Voam em trio e estouram luz ao apagar.',
    body: { hp: 167, dmg: 59, hit: 20, range: 60, speed: 6.4, radius: 26, hits: 'all', air: true, burst: { r: 100, dmg: 45 } },
  },
  brasa: {
    name: 'Foguista Brasa', cost: 4, rarity: 'ferro', world: 'expresso', kind: 'troop',
    text: 'Alimenta a fornalha com carvão e desaforo.',
    tip: 'A pá quente acerta todos na frente.',
    body: { hp: 1030, dmg: 125, hit: 28, range: 60, speed: 4.8, radius: 40, hits: 'ground', splash: 120 },
  },
  sonia: {
    name: 'Sônia Bilheteira', cost: 3, rarity: 'prata', world: 'expresso', kind: 'troop',
    text: 'Sem bilhete, ninguém dá mais um passo.',
    tip: 'O carimbo prende o alvo por um instante.',
    body: { hp: 410, dmg: 83, hit: 30, range: 420, speed: 4.8, radius: 32, hits: 'all', shot: true, stun: 12 },
  },
  vagao: {
    name: 'Vagão Perdido', cost: 5, rarity: 'prata', world: 'expresso', kind: 'troop',
    text: 'Descarrilou em 1920 e ainda não parou.',
    tip: 'Embala e só para numa construção.',
    body: { hp: 1870, dmg: 220, hit: 32, range: 40, speed: 5, radius: 52, hits: 'build', charge: true },
  },
  gato: {
    name: 'Gato de Fumaça', cost: 3, rarity: 'ouro', world: 'expresso', kind: 'troop',
    text: 'Sai da chaminé, pula o rio e cai de pé.',
    tip: 'Passa por cima da água e empurra quem acerta.',
    body: { hp: 770, dmg: 142, hit: 24, range: 45, speed: 7, radius: 32, hits: 'ground', swims: true, knock: 120 },
  },
  tunel: {
    name: 'Túnel Sem Fim', cost: 3, rarity: 'ouro', world: 'expresso', kind: 'spell',
    text: 'A escuridão puxa todo mundo para o meio.',
    tip: 'Junta a turma inimiga. Emende com dano em área.',
    spell: { radius: 320, delay: 12, dmg: 200, knock: -260, root: 24 },
  },
  condutor: {
    name: 'Condutor Sem Rosto', cost: 6, rarity: 'coroa', world: 'expresso', kind: 'troop', villain: true,
    text: 'Já fez a última viagem. Voltou para buscar mais gente.',
    tip: 'Só ataca construções. Levanta uma vez, com 45% da vida.',
    body: { hp: 2580, dmg: 240, hit: 34, range: 45, speed: 3.6, radius: 60, hits: 'build', rises: 45 },
  },
  locomotiva: {
    name: 'Locomotiva Fantasma', cost: 8, rarity: 'coroa', world: 'expresso', kind: 'troop', villain: true, unlock: 6,
    text: 'Não tem trilho, não tem freio, não tem piedade.',
    tip: 'Embalada, bate em dobro e atropela a turma toda.',
    body: { hp: 1990, dmg: 177, hit: 34, range: 60, speed: 4.6, radius: 66, hits: 'ground', charge: true, splash: 160, knock: 80 },
  },
  parafusos: {
    name: 'Parafusos', cost: 2, rarity: 'ferro', world: 'sucata', kind: 'troop', count: 2,
    text: 'Dois robozinhos de lata e coragem de sobra.',
    tip: 'A lataria aguenta o primeiro tranco.',
    body: { hp: 220, dmg: 66, hit: 22, range: 35, speed: 6, radius: 28, hits: 'ground', guard: 40 },
  },
  bia: {
    name: 'Bia Chave-Inglesa', cost: 4, rarity: 'ferro', world: 'sucata', kind: 'troop',
    text: 'Conserta tudo. Principalmente gente metida.',
    tip: 'Boa de briga e difícil de derrubar.',
    body: { hp: 930, dmg: 152, hit: 26, range: 50, speed: 5, radius: 36, hits: 'ground', guard: 25 },
  },
  torreta: {
    name: 'Torreta Latinha', cost: 3, rarity: 'ferro', world: 'sucata', kind: 'building',
    text: 'Três latas, uma mola e excelente pontaria.',
    tip: 'Defesa barata que alcança o ar.',
    body: { hp: 690, dmg: 62, hit: 14, range: 480, speed: 0, radius: 48, hits: 'all', shot: true, life: 560 },
  },
  ima: {
    name: 'Zé Ímã', cost: 4, rarity: 'prata', world: 'sucata', kind: 'troop',
    text: 'Atrai prego, moeda e confusão.',
    tip: 'A faísca salta entre inimigos próximos.',
    body: { hp: 770, dmg: 94, hit: 26, range: 140, speed: 4.8, radius: 38, hits: 'all', chain: 3 },
  },
  britadeira: {
    name: 'Dona Britadeira', cost: 4, rarity: 'prata', world: 'sucata', kind: 'troop',
    text: 'Obra das sete da manhã, todo dia.',
    tip: 'Quanto mais tempo na parede, mais fundo vai.',
    body: { hp: 1930, dmg: 109, hit: 16, range: 40, speed: 4.6, radius: 46, hits: 'build', combo: 40 },
  },
  geladeira: {
    name: 'Robô Geladeira', cost: 6, rarity: 'ouro', world: 'sucata', kind: 'troop',
    text: 'Coração quente, gavetas a quarenta negativos.',
    tip: 'Gigante lento que esfria quem apanha e estoura no fim.',
    body: { hp: 1530, dmg: 99, hit: 32, range: 60, speed: 3.4, radius: 60, hits: 'ground', splash: 130, slow: 40, burst: { r: 240, dmg: 140, knock: 60 } },
  },
  curto: {
    name: 'Curto-Circuito', cost: 4, rarity: 'ouro', world: 'sucata', kind: 'spell',
    text: 'Alguém ligou tudo na mesma tomada.',
    tip: 'Dano alto e um segundo sem reação.',
    spell: { radius: 230, delay: 10, dmg: 350, root: 22 },
  },
  mega: {
    name: 'Mega Sucata', cost: 8, rarity: 'coroa', world: 'sucata', kind: 'troop', villain: true, unlock: 6,
    text: 'Feito de tudo que jogaram fora. Lembra de cada um.',
    tip: 'Escudo grosso, pancada em área e explosão no fim.',
    body: { hp: 1600, dmg: 141, hit: 36, range: 70, speed: 3.4, radius: 68, hits: 'ground', splash: 190, guard: 35, burst: { r: 300, dmg: 220, knock: 120 } },
  },
  origamis: {
    name: 'Bando de Origami', cost: 3, rarity: 'ferro', world: 'biblioteca', kind: 'troop', count: 4,
    text: 'Dobrados às pressas, afiados com capricho.',
    tip: 'Quatro no ar por pouca mana. Fuja de dano em área.',
    body: { hp: 116, dmg: 56, hit: 20, range: 50, speed: 7.4, radius: 24, hits: 'all', air: true },
  },
  nina: {
    name: 'Nina Nanquim', cost: 3, rarity: 'ferro', world: 'biblioteca', kind: 'troop',
    text: 'Desenha o golpe e ele acontece.',
    tip: 'Atiradora simples e certeira.',
    body: { hp: 350, dmg: 100, hit: 24, range: 420, speed: 5, radius: 32, hits: 'all', shot: true },
  },
  marcador: {
    name: 'Dom Marca-Página', cost: 4, rarity: 'prata', world: 'biblioteca', kind: 'troop',
    text: 'Sempre volta exatamente para onde parou.',
    tip: 'Salta até o alvo e golpeia forte.',
    body: { hp: 830, dmg: 157, hit: 26, range: 50, speed: 5.2, radius: 36, hits: 'ground', blink: 90 },
  },
  estante: {
    name: 'Estante Falante', cost: 4, rarity: 'prata', world: 'biblioteca', kind: 'building',
    text: 'Cada livro aberto solta um origami zangado.',
    tip: 'Solta origamis sem parar. Boa contra quem não alcança o ar.',
    body: { hp: 990, dmg: 0, hit: 20, range: 0, speed: 0, radius: 58, hits: 'ground', life: 640, spawns: { body: 'origamis', every: 90, count: 1 } },
  },
  poeta: {
    name: 'Poeta Sem Voz', cost: 3, rarity: 'ouro', world: 'biblioteca', kind: 'troop',
    text: 'Escreve versos no ar. Quem lê melhora.',
    tip: 'Cura a tropa em volta e ainda atira.',
    body: { hp: 320, dmg: 41, hit: 24, range: 360, speed: 4.8, radius: 32, hits: 'all', shot: true, mend: 19, splash: 240 },
  },
  rascunho: {
    name: 'Rascunho', cost: 4, rarity: 'ouro', world: 'biblioteca', kind: 'troop',
    text: 'Apagaram uma vez. Ele se redesenhou.',
    tip: 'Levanta de novo com 60% da vida.',
    body: { hp: 790, dmg: 141, hit: 24, range: 45, speed: 5.6, radius: 36, hits: 'ground', rises: 60 },
  },
  borrao: {
    name: 'O Borrão', cost: 4, rarity: 'ouro', world: 'biblioteca', kind: 'troop', villain: true,
    text: 'A mancha que come o fim das histórias.',
    tip: 'Invisível até chegar perto. Suga quem alcança.',
    body: { hp: 760, dmg: 160, hit: 24, range: 45, speed: 6, radius: 36, hits: 'ground', sneaky: true, drain: 30 },
  },
  pagina: {
    name: 'A Página em Branco', cost: 7, rarity: 'coroa', world: 'biblioteca', kind: 'troop', villain: true, unlock: 7,
    text: 'Antes de toda história havia ela. Quer voltar a ser assim.',
    tip: 'Surge em cima do alvo e apaga tudo em volta.',
    body: { hp: 1320, dmg: 153, hit: 30, range: 80, speed: 4.8, radius: 48, hits: 'all', splash: 170, blink: 100, stun: 8 },
  },
};

/** Corpos que não são carta. */
// prettier-ignore
export const PELEJA_EXTRAS: Record<Extra, PelejaBody> = {
  louva: { hp: 520, dmg: 88, hit: 20, range: 35, speed: 7, radius: 38, hits: 'ground' },
  torre: { hp: 1450, dmg: 50, hit: 17, range: 620, speed: 0, radius: 95, hits: 'all', shot: true },
  castelo: { hp: 2300, dmg: 62, hit: 20, range: 580, speed: 0, radius: 130, hits: 'all', shot: true },
};
export const pelejaBody = (id: PelejaBodyId): PelejaBody =>
  id in PELEJA_EXTRAS
    ? PELEJA_EXTRAS[id as Extra]
    : PELEJA_CARDS[id as PelejaCardId].body!;

/** Nomes das duas primeiras versões do jogo, para converter coleções salvas. */
export const PELEJA_OLD_CARDS: Readonly<Record<string, PelejaCardId>> = {
  lanceiros: 'faiscas',
  cacadoras: 'ponteiros',
  ladroes: 'goteiras',
  corvos: 'cuco',
  javali: 'bolinho',
  carrasco: 'forcudo',
  frasco: 'confete',
  cavaleiro: 'nilo',
  conde: 'erva',
  balista: 'farol',
  taverna: 'ninho',
  raizes: 'pausa',
  estrelas: 'pacote',
  corsaria: 'arpao',
  dancarina: 'lola',
  reiladrao: 'neon',
  lobisomem: 'ramiro',
  princesa: 'jade',
  bencao: 'hora',
  braseiro: 'estufa',
  gargula: 'gato',
  dragao: 'caramelo',
  piromante: 'eclipse',
  arquimago: 'mascara',
  bruxa: 'moncao',
  rei: 'condutor',
  barro: 'faiscas',
  rendeira: 'ponteiros',
  calangos: 'goteiras',
  urubus: 'cuco',
  bode: 'bolinho',
  zabumba: 'forcudo',
  buscape: 'confete',
  vaqueiro: 'nilo',
  corposeco: 'erva',
  carranca: 'farol',
  forno: 'ninho',
  rede: 'pausa',
  caju: 'pacote',
  boto: 'arpao',
  fulozinha: 'lola',
  curupira: 'neon',
  caipora: 'jade',
  frevo: 'hora',
  fogueira: 'estufa',
  perna: 'gato',
  boitata: 'caramelo',
  mula: 'eclipse',
  saci: 'mascara',
  iara: 'moncao',
  boi: 'condutor',
};

// ----- Evolução das cartas ---------------------------------------------------

export const PELEJA_MAX_LEVEL = 10;
/** Amistosos e treino em pé de igualdade usam este nível para todos. */
export const PELEJA_FRIENDLY_LEVEL = 5;
/** Vida e dano por nível: +8% do valor base a cada um. */
export const pelejaScale = (value: number, level: number): number =>
  Math.round((value * (100 + 8 * (level - 1))) / 100);

const COPIES = [4, 8, 16, 30, 50, 80, 120, 170, 240];
const COINS = [30, 70, 150, 300, 550, 900, 1400, 2100, 3000];
const COPY_SHARE: Record<PelejaRarity, number> = {
  ferro: 1,
  prata: 2,
  ouro: 5,
  coroa: 12,
};
/** Preço para sair de `level`; null no nível máximo. */
export function pelejaUpgrade(
  card: PelejaCardId,
  level: number,
): { copies: number; coins: number } | null {
  if (level >= PELEJA_MAX_LEVEL) return null;
  return {
    copies: Math.ceil(
      COPIES[level - 1] / COPY_SHARE[PELEJA_CARDS[card].rarity],
    ),
    coins: COINS[level - 1],
  };
}
