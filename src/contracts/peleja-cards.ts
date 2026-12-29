/**
 * Cartas do Capas em Duelo (código interno "peleja"): a única tabela de balanceamento, lida pelo servidor, pela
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
  solar: 'Guarda Solar',
  plantao: 'Plantão da Chuva',
  noite: 'Turno da Noite',
  esquadrilha: 'Esquadrilha Alta',
  sindicato: 'Sindicato da Sombra',
  raiz: 'Raiz Urbana',
  fornalha: 'Brigada da Fornalha',
  linha: 'Linha Fantasma',
  titanio: 'Oficina Titânio',
  arquivo: 'Arquivo Secreto',
} as const;
export type PelejaWorld = keyof typeof PELEJA_WORLDS;
/** Dois universos próprios, com cinco equipes cada. */
export const PELEJA_UNIVERSES: readonly {
  name: string;
  worlds: readonly PelejaWorld[];
}[] = [
  { name: 'Universo Alvorada', worlds: ['solar', 'plantao', 'esquadrilha', 'raiz', 'fornalha'] },
  { name: 'Universo Penumbra', worlds: ['noite', 'sindicato', 'linha', 'titanio', 'arquivo'] },
]; // prettier-ignore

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
  'recrutas', 'heliografa', 'arrancada', 'aurora', 'holofote', 'prumo', 'queimada', 'zenite',
  'respingos', 'represa', 'pararraio', 'mergulhao', 'reflexa', 'enchente', 'garua', 'furacao',
  'vigias', 'atalho', 'corujas', 'toque', 'nocaute', 'folego', 'sepulcro', 'badalada',
  'planadores', 'dirigivel', 'termica', 'correnteza', 'hangar', 'quedalivre', 'barao', 'monarca',
  'capangas', 'guindaste', 'fumaca', 'granada', 'helice', 'morteiro', 'ninguem', 'chefona',
  'mudas', 'casca', 'espinho', 'esporos', 'trepadeira', 'reator', 'jurema', 'musgo',
  'fagulhas', 'bigorna', 'ariete', 'macarico', 'blindagem', 'estopim', 'vulcanica', 'voraz',
  'vultos', 'maquinista', 'algema', 'expresso', 'telhado', 'vortice', 'coveiro', 'compressor',
  'robozinhos', 'chavemestra', 'torreta', 'bobina', 'britadeira', 'frigorifico', 'apagao', 'monolito',
  'dossies', 'nanquim', 'virgula', 'antena', 'serena', 'replay', 'breu', 'censora',
] as const; // prettier-ignore
export type PelejaCardId = (typeof PELEJA_CARD_IDS)[number];
type Extra = 'onca' | 'torre' | 'castelo';
export type PelejaBodyId = PelejaCardId | Extra;

/** Sete cartas por equipe e um chefe, que só se libera subindo de patente. */
// prettier-ignore
export const PELEJA_CARDS: Record<PelejaCardId, PelejaCard> = {
  recrutas: {
    name: 'Recrutas da Alvorada', cost: 3, rarity: 'ferro', world: 'solar', kind: 'troop', count: 3,
    text: 'Primeiro dia de uniforme. O tamanho ainda está errado.',
    tip: 'Bons para cercar quem anda sozinho.',
    body: { hp: 320, dmg: 66, hit: 22, range: 40, speed: 5, radius: 34, hits: 'ground' },
  },
  heliografa: {
    name: 'Heliógrafa', cost: 4, rarity: 'ferro', world: 'solar', kind: 'troop',
    text: 'Dobra a luz do meio-dia num fio que fura parede.',
    tip: 'O maior alcance entre as tropas comuns. Deixe bem atrás.',
    body: { hp: 350, dmg: 127, hit: 30, range: 620, speed: 4.6, radius: 32, hits: 'all', shot: true },
  },
  arrancada: {
    name: 'Arrancada', cost: 4, rarity: 'prata', world: 'solar', kind: 'troop',
    text: 'Três passos para embalar. O quarto ninguém viu.',
    tip: 'Solte de longe para dar tempo de embalar.',
    body: { hp: 980, dmg: 164, hit: 28, range: 60, speed: 5.4, radius: 42, hits: 'ground', charge: true },
  },
  aurora: {
    name: 'Chuva de Aurora', cost: 4, rarity: 'prata', world: 'solar', kind: 'spell',
    text: 'O céu abre e cobra a conta em quatro parcelas.',
    tip: 'Some com o Toque de Recolher: ninguém sai de baixo.',
    spell: { radius: 290, delay: 14, dmg: 91, pulses: 4 },
  },
  holofote: {
    name: 'Holofote', cost: 3, rarity: 'prata', world: 'solar', kind: 'building',
    text: 'Quem entra na luz é convidado a sair.',
    tip: 'Plante no meio do seu lado para atrair quem só quer construção.',
    body: { hp: 790, dmg: 77, hit: 22, range: 520, speed: 0, radius: 55, hits: 'ground', shot: true, knock: 45, life: 600 },
  },
  prumo: {
    name: 'Prumo', cost: 4, rarity: 'ouro', world: 'solar', kind: 'troop',
    text: 'Decide para que lado fica o chão.',
    tip: 'Deixa turmas inteiras lentas.',
    body: { hp: 400, dmg: 69, hit: 28, range: 430, speed: 4.6, radius: 34, hits: 'all', shot: true, splash: 130, slow: 36 },
  },
  queimada: {
    name: 'Doutor Queimada', cost: 5, rarity: 'coroa', world: 'solar', kind: 'troop', villain: true,
    text: 'Prometeu energia limpa. Entregou incêndio.',
    tip: 'A bola de fogo atinge em área e deixa brasas no chão.',
    body: { hp: 970, dmg: 80, hit: 30, range: 230, speed: 5.8, radius: 44, hits: 'ground', shot: true, splash: 120, embers: 'hit' },
  },
  zenite: {
    name: 'Zênite, a Última Estrela', cost: 10, rarity: 'coroa', world: 'solar', kind: 'troop', unlock: 3,
    text: 'Quando todas as outras apagaram, ela desceu para lutar.',
    tip: 'A mais forte do jogo. Custa a mana inteira: escolha bem a hora.',
    body: { hp: 3800, dmg: 380, hit: 26, range: 120, speed: 5.2, radius: 52, hits: 'all', splash: 170, guard: 20, combo: 12, entry: { r: 300, dmg: 160, knock: 140 } },
  },
  respingos: {
    name: 'Respingos', cost: 2, rarity: 'ferro', world: 'plantao', kind: 'troop', count: 4,
    text: 'Quatro irmãos, uma poça e nenhum juízo.',
    tip: 'Baratas: distraem gigantes e fazem a mão girar.',
    body: { hp: 109, dmg: 62, hit: 20, range: 35, speed: 8, radius: 24, hits: 'ground' },
  },
  represa: {
    name: 'Represa', cost: 3, rarity: 'ferro', world: 'plantao', kind: 'troop',
    text: 'Segura um rio com a mão esquerda.',
    tip: 'O escudo apanha primeiro. Ótima na frente de atiradores.',
    body: { hp: 650, dmg: 100, hit: 24, range: 50, speed: 5, radius: 36, hits: 'ground', guard: 45 },
  },
  pararraio: {
    name: 'Para-Raio', cost: 4, rarity: 'prata', world: 'plantao', kind: 'troop',
    text: 'Todo raio da cidade procura por ele.',
    tip: 'O raio salta para mais dois inimigos.',
    body: { hp: 460, dmg: 92, hit: 26, range: 430, speed: 4.8, radius: 32, hits: 'all', shot: true, chain: 2 },
  },
  mergulhao: {
    name: 'Mergulhão', cost: 3, rarity: 'prata', world: 'plantao', kind: 'troop',
    text: 'Mora no canal e conhece cada cano.',
    tip: 'Atravessa o rio e empurra quem acerta.',
    body: { hp: 810, dmg: 124, hit: 24, range: 45, speed: 5.6, radius: 38, hits: 'ground', swims: true, knock: 60 },
  },
  reflexa: {
    name: 'Reflexa', cost: 4, rarity: 'ouro', world: 'plantao', kind: 'troop',
    text: 'Está em todo vidro da avenida, menos no seu.',
    tip: 'Fica escondida até chegar perto ou atirar.',
    body: { hp: 420, dmg: 129, hit: 24, range: 420, speed: 5.4, radius: 32, hits: 'all', shot: true, sneaky: true },
  },
  enchente: {
    name: 'Enchente', cost: 3, rarity: 'ouro', world: 'plantao', kind: 'spell',
    text: 'A avenida vira rio e leva todo mundo de volta.',
    tip: 'Empurra longe e deixa lento: ganha segundos preciosos.',
    spell: { radius: 300, delay: 12, dmg: 174, knock: 200, slow: 80 },
  },
  garua: {
    name: 'Madame Garoa', cost: 4, rarity: 'coroa', world: 'plantao', kind: 'troop', villain: true,
    text: 'Alugou uma nuvem e nunca mais devolveu.',
    tip: 'Cada gota pesada deixa a turma inteira lenta.',
    body: { hp: 440, dmg: 45, hit: 26, range: 520, speed: 4.6, radius: 36, hits: 'all', shot: true, splash: 130, slow: 50, swims: true },
  },
  furacao: {
    name: 'Olho do Furacão', cost: 7, rarity: 'coroa', world: 'plantao', kind: 'troop', villain: true, unlock: 2,
    text: 'No centro dele é calmo. Só no centro.',
    tip: 'Voa, e o golpe salta por toda a defesa.',
    body: { hp: 1080, dmg: 105, hit: 28, range: 260, speed: 4.2, radius: 56, hits: 'all', air: true, shot: true, chain: 4 },
  },
  vigias: {
    name: 'Vigias Gêmeos', cost: 3, rarity: 'ferro', world: 'noite', kind: 'troop', count: 2,
    text: 'Um olha a rua, o outro olha o relógio.',
    tip: 'Acertam terra e ar. Deixe sempre atrás de alguém resistente.',
    body: { hp: 179, dmg: 50, hit: 20, range: 480, speed: 5, radius: 30, hits: 'all', shot: true },
  },
  atalho: {
    name: 'Atalho', cost: 3, rarity: 'ferro', world: 'noite', kind: 'troop',
    text: 'Conhece uma porta que sai atrás de você.',
    tip: 'Surge do lado do alvo sem andar o caminho todo.',
    body: { hp: 650, dmg: 124, hit: 20, range: 40, speed: 6, radius: 30, hits: 'ground', blink: 110 },
  },
  corujas: {
    name: 'Drones Coruja', cost: 3, rarity: 'ferro', world: 'noite', kind: 'troop', count: 3,
    text: 'Patrulham o centro das dez às seis.',
    tip: 'Muita gente não alcança o céu. Aproveite.',
    body: { hp: 184, dmg: 65, hit: 21, range: 70, speed: 7, radius: 30, hits: 'all', air: true },
  },
  toque: {
    name: 'Toque de Recolher', cost: 3, rarity: 'prata', world: 'noite', kind: 'spell',
    text: 'A sirene toca e a cidade inteira para.',
    tip: 'Prenda o ataque debaixo das suas torres.',
    spell: { radius: 260, delay: 10, dmg: 119, root: 90 },
  },
  nocaute: {
    name: 'Nocaute', cost: 4, rarity: 'prata', world: 'noite', kind: 'troop',
    text: 'Perdeu nos pontos uma vez. Uma.',
    tip: 'Cada golpe no mesmo alvo dói mais. Boa contra gigantes.',
    body: { hp: 870, dmg: 80, hit: 14, range: 45, speed: 5.4, radius: 34, hits: 'ground', combo: 35 },
  },
  folego: {
    name: 'Segundo Fôlego', cost: 3, rarity: 'ouro', world: 'noite', kind: 'spell',
    text: 'Quando a perna falha, a equipe empurra.',
    tip: 'Solte em cima do ataque que já chegou na torre.',
    spell: { radius: 320, delay: 6, party: 110, heal: 12 },
  },
  sepulcro: {
    name: 'Lorde Sepulcro', cost: 6, rarity: 'coroa', world: 'noite', kind: 'troop', villain: true,
    text: 'Enterrado três vezes. Reclamou do serviço em todas.',
    tip: 'Levanta uma vez, com metade da vida.',
    body: { hp: 860, dmg: 121, hit: 28, range: 70, speed: 4.4, radius: 46, hits: 'all', splash: 110, rises: 50 },
  },
  badalada: {
    name: 'Madame Badalada', cost: 6, rarity: 'coroa', world: 'noite', kind: 'troop', villain: true, unlock: 4,
    text: 'Quando o sino dela toca, ninguém mexe um dedo.',
    tip: 'A badalada prende todos em volta do alvo.',
    body: { hp: 750, dmg: 100, hit: 40, range: 460, speed: 4.2, radius: 42, hits: 'all', shot: true, splash: 140, stun: 18 },
  },
  planadores: {
    name: 'Dupla Planador', cost: 4, rarity: 'ferro', world: 'esquadrilha', kind: 'troop', count: 2,
    text: 'Dois pilotos, um par de asas para cada e zero paciência.',
    tip: 'Voam e atiram de longe, mas caem fácil.',
    body: { hp: 240, dmg: 76, hit: 24, range: 330, speed: 6, radius: 30, hits: 'all', air: true, shot: true },
  },
  dirigivel: {
    name: 'Comandante Dirigível', cost: 4, rarity: 'ferro', world: 'esquadrilha', kind: 'troop',
    text: 'Pousa onde quer. O telhado que se cuide.',
    tip: 'Voa direto para as construções. Leve antiaéreo contra ele.',
    body: { hp: 1440, dmg: 270, hit: 36, range: 40, speed: 4.6, radius: 50, hits: 'build', air: true },
  },
  termica: {
    name: 'Térmica', cost: 3, rarity: 'prata', world: 'esquadrilha', kind: 'troop',
    text: 'Sobe no ar quente e traz a equipe junto.',
    tip: 'Voa atrás da tropa e cura quem estiver perto.',
    body: { hp: 360, dmg: 35, hit: 26, range: 260, speed: 4.8, radius: 32, hits: 'all', air: true, shot: true, mend: 18, splash: 230 },
  },
  correnteza: {
    name: 'Correnteza', cost: 4, rarity: 'prata', world: 'esquadrilha', kind: 'troop',
    text: 'Não paga pedágio de ponte: chega pela água.',
    tip: 'Cruza o rio e aparece onde ninguém defendeu.',
    body: { hp: 870, dmg: 176, hit: 26, range: 50, speed: 6.4, radius: 36, hits: 'ground', swims: true },
  },
  hangar: {
    name: 'Hangar', cost: 5, rarity: 'prata', world: 'esquadrilha', kind: 'building',
    text: 'Tem sempre mais um planador na pista.',
    tip: 'Deixe no fundo: a pressão nunca acaba.',
    body: { hp: 500, dmg: 0, hit: 20, range: 0, speed: 0, radius: 60, hits: 'ground', life: 700, spawns: { body: 'planadores', every: 190, count: 1 } },
  },
  quedalivre: {
    name: 'Queda-Livre', cost: 4, rarity: 'ouro', world: 'esquadrilha', kind: 'troop', anywhere: true,
    text: 'O paraquedas é opcional. O barulho, não.',
    tip: 'Cai em qualquer canto e machuca quem estiver embaixo.',
    body: { hp: 1020, dmg: 171, hit: 26, range: 50, speed: 5.4, radius: 38, hits: 'ground', entry: { r: 220, dmg: 150, knock: 90 } },
  },
  barao: {
    name: 'Barão Chumbo', cost: 5, rarity: 'ouro', world: 'esquadrilha', kind: 'troop', villain: true,
    text: 'Cobra imposto de tudo que voa.',
    tip: 'Bombardeia turmas do alto. Não alcança quem voa.',
    body: { hp: 860, dmg: 118, hit: 30, range: 220, speed: 4.6, radius: 44, hits: 'ground', air: true, shot: true, splash: 130 },
  },
  monarca: {
    name: 'Monarca Alada', cost: 8, rarity: 'coroa', world: 'esquadrilha', kind: 'troop', unlock: 5,
    text: 'Quando ela abre as asas, o bairro anoitece.',
    tip: 'Voa, aguenta muito e explode ao cair.',
    body: { hp: 1480, dmg: 143, hit: 36, range: 110, speed: 3.4, radius: 66, hits: 'all', air: true, splash: 170, burst: { r: 280, dmg: 260, knock: 120 } },
  },
  capangas: {
    name: 'Capangas-Bomba', cost: 2, rarity: 'ferro', world: 'sindicato', kind: 'troop', count: 3,
    text: 'Leram o contrato pela metade.',
    tip: 'Cada um explode ao cair. Perigo para turmas.',
    body: { hp: 120, dmg: 48, hit: 20, range: 35, speed: 7.4, radius: 26, hits: 'ground', burst: { r: 110, dmg: 60 } },
  },
  guindaste: {
    name: 'Guindaste', cost: 5, rarity: 'ferro', world: 'sindicato', kind: 'troop',
    text: 'Um giro de braço e a rua fica vazia.',
    tip: 'Aguenta muito e limpa turmas inteiras.',
    body: { hp: 1530, dmg: 122, hit: 32, range: 60, speed: 3.6, radius: 54, hits: 'ground', splash: 190, around: true },
  },
  fumaca: {
    name: 'Bomba de Impacto', cost: 2, rarity: 'ferro', world: 'sindicato', kind: 'spell',
    text: 'Pequena, barulhenta e nada discreta.',
    tip: 'Limpa turmas pequenas e empurra quem estiver leve.',
    spell: { radius: 210, delay: 12, dmg: 147, knock: 90 },
  },
  granada: {
    name: 'Dona Granada', cost: 3, rarity: 'prata', world: 'sindicato', kind: 'troop',
    text: 'Aposentada do exército. Do hábito, não.',
    tip: 'As granadas acertam em área, terra e ar.',
    body: { hp: 370, dmg: 81, hit: 26, range: 400, speed: 5, radius: 32, hits: 'all', shot: true, splash: 110 },
  },
  helice: {
    name: 'Hélice', cost: 4, rarity: 'prata', world: 'sindicato', kind: 'troop',
    text: 'Gira até o vento pedir desculpas.',
    tip: 'Acerta terra e ar em volta. Pesadelo de turma pequena.',
    body: { hp: 820, dmg: 95, hit: 24, range: 110, speed: 5.4, radius: 34, hits: 'all', splash: 200, around: true },
  },
  morteiro: {
    name: 'Morteiro', cost: 4, rarity: 'ouro', world: 'sindicato', kind: 'building',
    text: 'Sai caro, faz barulho e nunca erra o quarteirão.',
    tip: 'Alcança longe e acerta em área, mas só no chão.',
    body: { hp: 730, dmg: 144, hit: 44, range: 640, speed: 0, radius: 56, hits: 'ground', shot: true, splash: 140, life: 600 },
  },
  ninguem: {
    name: 'Ninguém', cost: 3, rarity: 'coroa', world: 'sindicato', kind: 'troop', villain: true, anywhere: true,
    text: 'A testemunha jura que não viu. Ela está certa.',
    tip: 'Entra em qualquer canto. A chegada empurra quem estiver perto.',
    body: { hp: 630, dmg: 140, hit: 22, range: 45, speed: 6.4, radius: 32, hits: 'ground', entry: { r: 230, knock: 140 } },
  },
  chefona: {
    name: 'A Chefona', cost: 6, rarity: 'coroa', world: 'sindicato', kind: 'troop', villain: true, unlock: 1,
    text: 'Manda flores antes. E capangas depois.',
    tip: 'Chama Capangas-Bomba enquanto anda. Não deixe viva.',
    body: { hp: 640, dmg: 61, hit: 28, range: 300, speed: 3.8, radius: 42, hits: 'all', shot: true, spawns: { body: 'capangas', every: 150, count: 2 } },
  },
  mudas: {
    name: 'Mudas', cost: 1, rarity: 'ferro', world: 'raiz', kind: 'troop', count: 2,
    text: 'Nasceram na rachadura da calçada. Já brigam.',
    tip: 'A carta mais barata: segura um golpe pesado por quase nada.',
    body: { hp: 132, dmg: 47, hit: 20, range: 35, speed: 6.4, radius: 24, hits: 'ground' },
  },
  casca: {
    name: 'Casca-Grossa', cost: 4, rarity: 'ferro', world: 'raiz', kind: 'troop',
    text: 'Meio homem, meio jequitibá, inteiro teimoso.',
    tip: 'Firme na frente, bate forte de perto.',
    body: { hp: 1250, dmg: 136, hit: 24, range: 45, speed: 4.4, radius: 44, hits: 'ground' },
  },
  espinho: {
    name: 'Espinho', cost: 4, rarity: 'prata', world: 'raiz', kind: 'troop',
    text: 'Atira primeiro, desabrocha depois.',
    tip: 'Atira rápido em terra e ar.',
    body: { hp: 450, dmg: 76, hit: 15, range: 440, speed: 5, radius: 32, hits: 'all', shot: true },
  },
  esporos: {
    name: 'Nuvem de Esporos', cost: 3, rarity: 'prata', world: 'raiz', kind: 'spell',
    text: 'Respire fundo. Ou melhor, não.',
    tip: 'Machuca e deixa tudo lento por um bom tempo.',
    spell: { radius: 280, delay: 10, dmg: 174, slow: 120 },
  },
  trepadeira: {
    name: 'Trepadeira', cost: 4, rarity: 'prata', world: 'raiz', kind: 'troop', villain: true,
    text: 'Abraça prédio até ele desistir.',
    tip: 'Quase imbatível no um contra um; sofre contra turmas.',
    body: { hp: 850, dmg: 139, hit: 24, range: 45, speed: 4.6, radius: 36, hits: 'ground', drain: 60 },
  },
  reator: {
    name: 'Reator Verde', cost: 3, rarity: 'ouro', world: 'raiz', kind: 'building',
    text: 'Fotossíntese em escala industrial.',
    tip: 'Derrete turmas. Ponha no caminho, não atrás da torre.',
    body: { hp: 1020, dmg: 0, hit: 20, range: 0, speed: 0, radius: 55, hits: 'all', life: 520, aura: 75, splash: 270 },
  },
  jurema: {
    name: 'Jurema e Onça', cost: 5, rarity: 'ouro', world: 'raiz', kind: 'troop',
    text: 'Ela atira, a onça avança. Se ela cai, a onça continua.',
    tip: 'São duas tropas numa carta só.',
    body: { hp: 560, dmg: 90, hit: 22, range: 380, speed: 5.4, radius: 46, hits: 'all', shot: true, leaves: 'onca' },
  },
  musgo: {
    name: 'Imperatriz Musgo', cost: 6, rarity: 'coroa', world: 'raiz', kind: 'troop', villain: true, unlock: 3,
    text: 'A cidade era dela antes do asfalto. Vai voltar a ser.',
    tip: 'Fere em área e se cura com cada ferida.',
    body: { hp: 1090, dmg: 98, hit: 28, range: 150, speed: 4, radius: 46, hits: 'all', splash: 150, drain: 45 },
  },
  fagulhas: {
    name: 'Fagulhas', cost: 3, rarity: 'ferro', world: 'fornalha', kind: 'troop', count: 3,
    text: 'Três faíscas à procura de confusão.',
    tip: 'Rápidas: ótimas para punir torre sozinha.',
    body: { hp: 210, dmg: 71, hit: 18, range: 35, speed: 7, radius: 28, hits: 'ground' },
  },
  bigorna: {
    name: 'Bigorna', cost: 4, rarity: 'ferro', world: 'fornalha', kind: 'troop',
    text: 'Bateram nela a vida toda. Agora ela devolve.',
    tip: 'Cada pancada joga longe. Segura gigantes na ponte.',
    body: { hp: 1200, dmg: 145, hit: 28, range: 50, speed: 4.4, radius: 40, hits: 'ground', knock: 70 },
  },
  ariete: {
    name: 'Aríete', cost: 4, rarity: 'ferro', world: 'fornalha', kind: 'troop',
    text: 'Porta fechada é só um convite.',
    tip: 'Ignora tropas e corre direto para as torres.',
    body: { hp: 1720, dmg: 230, hit: 32, range: 35, speed: 7, radius: 46, hits: 'build' },
  },
  macarico: {
    name: 'Maçarico', cost: 5, rarity: 'prata', world: 'fornalha', kind: 'troop',
    text: 'Solda, corta e discute, tudo a três mil graus.',
    tip: 'O jato em área alcança o ar.',
    body: { hp: 710, dmg: 110, hit: 30, range: 320, speed: 4.6, radius: 40, hits: 'all', shot: true, splash: 140 },
  },
  blindagem: {
    name: 'Blindagem', cost: 3, rarity: 'prata', world: 'fornalha', kind: 'spell',
    text: 'Uma camada de aço, cortesia da casa.',
    tip: 'Dá escudo e cura leve para quem está na área.',
    spell: { radius: 280, delay: 6, party: 40, heal: 6, guard: 139 },
  },
  estopim: {
    name: 'Estopim', cost: 4, rarity: 'ouro', world: 'fornalha', kind: 'troop',
    text: 'Tem pavio curto e sabe disso.',
    tip: 'Com pouca vida, bate e corre muito mais.',
    body: { hp: 940, dmg: 129, hit: 22, range: 45, speed: 5.4, radius: 38, hits: 'ground', fury: true },
  },
  vulcanica: {
    name: 'Vulcânica', cost: 6, rarity: 'coroa', world: 'fornalha', kind: 'troop',
    text: 'O asfalto derrete para ela passar.',
    tip: 'O chão continua queimando por onde ele passa.',
    body: { hp: 1710, dmg: 167, hit: 28, range: 90, speed: 4.6, radius: 54, hits: 'all', embers: 'trail' },
  },
  voraz: {
    name: 'Barão Voraz', cost: 7, rarity: 'coroa', world: 'fornalha', kind: 'troop', villain: true, unlock: 5,
    text: 'Engoliu a concorrência. Depois, o prédio dela.',
    tip: 'Cada mordida enche a barriga e a vida.',
    body: { hp: 1840, dmg: 149, hit: 30, range: 55, speed: 3.6, radius: 64, hits: 'ground', drain: 50 },
  },
  vultos: {
    name: 'Vultos', cost: 3, rarity: 'ferro', world: 'linha', kind: 'troop', count: 3,
    text: 'Três sombras que perderam o dono.',
    tip: 'Voam em trio e estouram luz ao apagar.',
    body: { hp: 167, dmg: 59, hit: 20, range: 60, speed: 6.4, radius: 26, hits: 'all', air: true, burst: { r: 100, dmg: 45 } },
  },
  maquinista: {
    name: 'Maquinista', cost: 4, rarity: 'ferro', world: 'linha', kind: 'troop',
    text: 'Conduz o último trem da noite. Na mão.',
    tip: 'O golpe a vapor acerta todos na frente.',
    body: { hp: 1030, dmg: 125, hit: 28, range: 60, speed: 4.8, radius: 40, hits: 'ground', splash: 120 },
  },
  algema: {
    name: 'Algema', cost: 3, rarity: 'prata', world: 'linha', kind: 'troop',
    text: 'Detém qualquer um. Por um segundo, pelo menos.',
    tip: 'A algema de luz prende o alvo por um instante.',
    body: { hp: 410, dmg: 83, hit: 30, range: 420, speed: 4.8, radius: 32, hits: 'all', shot: true, stun: 12 },
  },
  expresso: {
    name: 'Expresso', cost: 5, rarity: 'prata', world: 'linha', kind: 'troop',
    text: 'Próxima parada: a sua parede.',
    tip: 'Embala e só para numa construção.',
    body: { hp: 1870, dmg: 220, hit: 32, range: 40, speed: 5, radius: 52, hits: 'build', charge: true },
  },
  telhado: {
    name: 'Zé Telhado', cost: 3, rarity: 'ouro', world: 'linha', kind: 'troop',
    text: 'Atravessa a cidade sem pisar na rua.',
    tip: 'Pula por cima da água e empurra quem acerta.',
    body: { hp: 770, dmg: 142, hit: 24, range: 45, speed: 7, radius: 32, hits: 'ground', swims: true, knock: 120 },
  },
  vortice: {
    name: 'Vórtice', cost: 3, rarity: 'ouro', world: 'linha', kind: 'spell',
    text: 'Um buraco no ar que puxa todo mundo para o meio.',
    tip: 'Junta a turma inimiga. Emende com dano em área.',
    spell: { radius: 320, delay: 12, dmg: 200, knock: -260, root: 24 },
  },
  coveiro: {
    name: 'O Coveiro', cost: 6, rarity: 'coroa', world: 'linha', kind: 'troop', villain: true,
    text: 'Cava fundo, cobra adiantado e sempre volta.',
    tip: 'Só ataca construções. Levanta uma vez, com 45% da vida.',
    body: { hp: 2580, dmg: 240, hit: 34, range: 45, speed: 3.6, radius: 60, hits: 'build', rises: 45 },
  },
  compressor: {
    name: 'Rolo Compressor', cost: 8, rarity: 'coroa', world: 'linha', kind: 'troop', villain: true, unlock: 6,
    text: 'Não tem freio, não tem ré, não tem piedade.',
    tip: 'Embalada, bate em dobro e atropela a turma toda.',
    body: { hp: 1990, dmg: 177, hit: 34, range: 60, speed: 4.6, radius: 66, hits: 'ground', charge: true, splash: 160, knock: 80 },
  },
  robozinhos: {
    name: 'Robôs de Bolso', cost: 2, rarity: 'ferro', world: 'titanio', kind: 'troop', count: 2,
    text: 'Dois ajudantes de lata com coragem de sobra.',
    tip: 'A lataria aguenta o primeiro tranco.',
    body: { hp: 220, dmg: 66, hit: 22, range: 35, speed: 6, radius: 28, hits: 'ground', guard: 40 },
  },
  chavemestra: {
    name: 'Chave-Mestra', cost: 4, rarity: 'ferro', world: 'titanio', kind: 'troop',
    text: 'Construiu a própria armadura com peça de geladeira.',
    tip: 'Boa de briga e difícil de derrubar.',
    body: { hp: 930, dmg: 152, hit: 26, range: 50, speed: 5, radius: 36, hits: 'ground', guard: 25 },
  },
  torreta: {
    name: 'Torreta', cost: 3, rarity: 'ferro', world: 'titanio', kind: 'building',
    text: 'Três canos, uma mola e excelente pontaria.',
    tip: 'Defesa barata que alcança o ar.',
    body: { hp: 690, dmg: 62, hit: 14, range: 480, speed: 0, radius: 48, hits: 'all', shot: true, life: 560 },
  },
  bobina: {
    name: 'Bobina', cost: 4, rarity: 'prata', world: 'titanio', kind: 'troop',
    text: 'Carrega o celular da rua inteira só de passar.',
    tip: 'A faísca salta entre inimigos próximos.',
    body: { hp: 770, dmg: 94, hit: 26, range: 140, speed: 4.8, radius: 38, hits: 'all', chain: 3 },
  },
  britadeira: {
    name: 'Britadeira', cost: 4, rarity: 'prata', world: 'titanio', kind: 'troop',
    text: 'Obra das sete da manhã, todo dia.',
    tip: 'Quanto mais tempo na parede, mais fundo vai.',
    body: { hp: 1930, dmg: 109, hit: 16, range: 40, speed: 4.6, radius: 46, hits: 'build', combo: 40 },
  },
  frigorifico: {
    name: 'Frigorífico', cost: 6, rarity: 'ouro', world: 'titanio', kind: 'troop',
    text: 'Coração quente, punhos a quarenta negativos.',
    tip: 'Gigante lento que esfria quem apanha e estoura no fim.',
    body: { hp: 1530, dmg: 99, hit: 32, range: 60, speed: 3.4, radius: 60, hits: 'ground', splash: 130, slow: 40, burst: { r: 240, dmg: 140, knock: 60 } },
  },
  apagao: {
    name: 'Apagão', cost: 4, rarity: 'ouro', world: 'titanio', kind: 'spell',
    text: 'Alguém puxou a tomada da cidade.',
    tip: 'Dano alto e um segundo sem reação.',
    spell: { radius: 230, delay: 10, dmg: 350, root: 22 },
  },
  monolito: {
    name: 'Monolito', cost: 8, rarity: 'coroa', world: 'titanio', kind: 'troop', villain: true, unlock: 6,
    text: 'Uma máquina de demolir que aprendeu a guardar rancor.',
    tip: 'Escudo grosso, pancada em área e explosão no fim.',
    body: { hp: 1600, dmg: 141, hit: 36, range: 70, speed: 3.4, radius: 68, hits: 'ground', splash: 190, guard: 35, burst: { r: 300, dmg: 220, knock: 120 } },
  },
  dossies: {
    name: 'Dossiês Voadores', cost: 3, rarity: 'ferro', world: 'arquivo', kind: 'troop', count: 4,
    text: 'Segredos de Estado com as pontas afiadas.',
    tip: 'Quatro no ar por pouca mana. Fuja de dano em área.',
    body: { hp: 116, dmg: 56, hit: 20, range: 50, speed: 7.4, radius: 24, hits: 'all', air: true },
  },
  nanquim: {
    name: 'Nanquim', cost: 3, rarity: 'ferro', world: 'arquivo', kind: 'troop',
    text: 'Desenha o golpe e ele acontece.',
    tip: 'Atiradora simples e certeira.',
    body: { hp: 350, dmg: 100, hit: 24, range: 420, speed: 5, radius: 32, hits: 'all', shot: true },
  },
  virgula: {
    name: 'Agente Vírgula', cost: 4, rarity: 'prata', world: 'arquivo', kind: 'troop',
    text: 'Entra no meio da frase dos outros.',
    tip: 'Salta até o alvo e golpeia forte.',
    body: { hp: 830, dmg: 157, hit: 26, range: 50, speed: 5.2, radius: 36, hits: 'ground', blink: 90 },
  },
  antena: {
    name: 'Antena Pirata', cost: 4, rarity: 'prata', world: 'arquivo', kind: 'building',
    text: 'Vaza um segredo a cada minuto.',
    tip: 'Solta dossiês sem parar. Boa contra quem não alcança o ar.',
    body: { hp: 990, dmg: 0, hit: 20, range: 0, speed: 0, radius: 58, hits: 'ground', life: 640, spawns: { body: 'dossies', every: 90, count: 1 } },
  },
  serena: {
    name: 'Serena', cost: 3, rarity: 'ouro', world: 'arquivo', kind: 'troop',
    text: 'Fala direto na sua cabeça. Baixinho.',
    tip: 'Cura a tropa em volta e ainda atira.',
    body: { hp: 320, dmg: 41, hit: 24, range: 360, speed: 4.8, radius: 32, hits: 'all', shot: true, mend: 19, splash: 240 },
  },
  replay: {
    name: 'Replay', cost: 4, rarity: 'ouro', world: 'arquivo', kind: 'troop',
    text: 'Errou? Volta a fita e tenta de novo.',
    tip: 'Levanta de novo com 60% da vida.',
    body: { hp: 790, dmg: 141, hit: 24, range: 45, speed: 5.6, radius: 36, hits: 'ground', rises: 60 },
  },
  breu: {
    name: 'Breu', cost: 4, rarity: 'ouro', world: 'arquivo', kind: 'troop', villain: true,
    text: 'O pedaço de noite que ninguém varreu.',
    tip: 'Invisível até chegar perto. Suga quem alcança.',
    body: { hp: 760, dmg: 160, hit: 24, range: 45, speed: 6, radius: 36, hits: 'ground', sneaky: true, drain: 30 },
  },
  censora: {
    name: 'A Censora', cost: 7, rarity: 'coroa', world: 'arquivo', kind: 'troop', villain: true, unlock: 7,
    text: 'Risca você da história com uma caneta só.',
    tip: 'Surge em cima do alvo e apaga tudo em volta.',
    body: { hp: 1320, dmg: 153, hit: 30, range: 80, speed: 4.8, radius: 48, hits: 'all', splash: 170, blink: 100, stun: 8 },
  },
};

/** Corpos que não são carta. */
// prettier-ignore
export const PELEJA_EXTRAS: Record<Extra, PelejaBody> = {
  onca: { hp: 520, dmg: 88, hit: 20, range: 35, speed: 7, radius: 38, hits: 'ground' },
  torre: { hp: 1450, dmg: 50, hit: 17, range: 620, speed: 0, radius: 95, hits: 'all', shot: true },
  castelo: { hp: 2300, dmg: 62, hit: 20, range: 580, speed: 0, radius: 130, hits: 'all', shot: true },
};
export const pelejaBody = (id: PelejaBodyId): PelejaBody =>
  id in PELEJA_EXTRAS
    ? PELEJA_EXTRAS[id as Extra]
    : PELEJA_CARDS[id as PelejaCardId].body!;

/** Nomes das versões anteriores do jogo, para converter coleções salvas. */
export const PELEJA_OLD_CARDS: Readonly<Record<string, PelejaCardId>> = {
  lanceiros: 'recrutas',
  cacadoras: 'vigias',
  ladroes: 'respingos',
  corvos: 'corujas',
  javali: 'ariete',
  carrasco: 'guindaste',
  frasco: 'fumaca',
  cavaleiro: 'arrancada',
  conde: 'trepadeira',
  balista: 'holofote',
  taverna: 'hangar',
  raizes: 'toque',
  estrelas: 'aurora',
  corsaria: 'correnteza',
  dancarina: 'helice',
  reiladrao: 'reflexa',
  lobisomem: 'estopim',
  princesa: 'jurema',
  bencao: 'folego',
  braseiro: 'reator',
  gargula: 'telhado',
  dragao: 'vulcanica',
  piromante: 'queimada',
  arquimago: 'ninguem',
  bruxa: 'garua',
  rei: 'coveiro',
  barro: 'recrutas',
  rendeira: 'vigias',
  calangos: 'respingos',
  urubus: 'corujas',
  bode: 'ariete',
  zabumba: 'guindaste',
  buscape: 'fumaca',
  vaqueiro: 'arrancada',
  corposeco: 'trepadeira',
  carranca: 'holofote',
  forno: 'hangar',
  rede: 'toque',
  caju: 'aurora',
  boto: 'correnteza',
  fulozinha: 'helice',
  curupira: 'reflexa',
  caipora: 'jurema',
  frevo: 'folego',
  fogueira: 'reator',
  perna: 'telhado',
  boitata: 'vulcanica',
  mula: 'queimada',
  saci: 'ninguem',
  iara: 'garua',
  boi: 'coveiro',
  faiscas: 'recrutas',
  astra: 'heliografa',
  nilo: 'arrancada',
  pacote: 'aurora',
  farol: 'holofote',
  vega: 'prumo',
  eclipse: 'queimada',
  goteiras: 'respingos',
  garoa: 'represa',
  trovao: 'pararraio',
  poca: 'mergulhao',
  neon: 'reflexa',
  enxurrada: 'enchente',
  moncao: 'garua',
  tufao: 'furacao',
  ponteiros: 'vigias',
  tique: 'atalho',
  cuco: 'corujas',
  pausa: 'toque',
  iris: 'nocaute',
  hora: 'folego',
  ampulheta: 'sepulcro',
  meianoite: 'badalada',
  pipas: 'planadores',
  baleote: 'dirigivel',
  brisa: 'termica',
  arpao: 'correnteza',
  ninho: 'hangar',
  ciro: 'quedalivre',
  nimbo: 'barao',
  leviata: 'monarca',
  palhacos: 'capangas',
  forcudo: 'guindaste',
  confete: 'fumaca',
  malabar: 'granada',
  lola: 'helice',
  canhao: 'morteiro',
  mascara: 'ninguem',
  rainha: 'chefona',
  brotos: 'mudas',
  cacto: 'casca',
  rosa: 'espinho',
  polen: 'esporos',
  erva: 'trepadeira',
  estufa: 'reator',
  jade: 'jurema',
  orquidea: 'musgo',
  pimentas: 'fagulhas',
  rolo: 'bigorna',
  bolinho: 'ariete',
  wok: 'macarico',
  sopa: 'blindagem',
  ramiro: 'estopim',
  caramelo: 'vulcanica',
  gula: 'voraz',
  lanternas: 'vultos',
  brasa: 'maquinista',
  sonia: 'algema',
  vagao: 'expresso',
  gato: 'telhado',
  tunel: 'vortice',
  condutor: 'coveiro',
  locomotiva: 'compressor',
  parafusos: 'robozinhos',
  bia: 'chavemestra',
  ima: 'bobina',
  geladeira: 'frigorifico',
  curto: 'apagao',
  mega: 'monolito',
  origamis: 'dossies',
  nina: 'nanquim',
  marcador: 'virgula',
  estante: 'antena',
  poeta: 'serena',
  rascunho: 'replay',
  borrao: 'breu',
  pagina: 'censora',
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
