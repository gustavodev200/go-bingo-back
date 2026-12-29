/**
 * Heróis do Arena Brawl, só dados. Para criar outro: inclua o id em BRAWL_HERO_IDS e a ficha em
 * BRAWL_HEROES; se ataque e super forem de um tipo já existente, nada muda na simulação.
 *
 * Distâncias em blocos, tempos em segundos, ângulos em graus.
 */

export const BRAWL_HERO_IDS = ['titan', 'blaster', 'spark', 'bard'] as const;
export type BrawlHeroId = (typeof BRAWL_HERO_IDS)[number];

export type BrawlAttack =
  /** Golpe instantâneo em cone à frente. */
  | { type: 'cone'; damage: number; range: number; angle: number }
  /** Leque de projéteis; no fim do alcance o dano cai para `farDamage` (fração). */
  | {
      type: 'spread';
      damage: number;
      range: number;
      angle: number;
      pellets: number;
      speed: number;
      radius: number;
      farDamage: number;
    }
  /** Tiro único que salta para um inimigo próximo do atingido. */
  | {
      type: 'bounce';
      damage: number;
      range: number;
      speed: number;
      radius: number;
      bounceRange: number;
      bounceDamage: number;
    }
  /** Onda larga que atravessa inimigos (acerta cada um uma vez). */
  | {
      type: 'wave';
      damage: number;
      range: number;
      speed: number;
      radius: number;
    };

export type BrawlSuper =
  | {
      type: 'leap';
      damage: number;
      range: number;
      radius: number;
      airTime: number;
      knockback: number;
    }
  | {
      type: 'blast';
      damage: number;
      range: number;
      angle: number;
      pellets: number;
      speed: number;
      radius: number;
      knockback: number;
    }
  | {
      type: 'turret';
      hp: number;
      damage: number;
      castRange: number;
      range: number;
      interval: number;
      speed: number;
      radius: number;
    }
  | { type: 'heal'; amount: number; radius: number };

export interface BrawlHeroConfig {
  id: BrawlHeroId;
  name: string;
  role: string;
  description: string;
  hp: number;
  /** Blocos por segundo. */
  speed: number;
  /** Tempo para recuperar uma barra de munição. */
  reload: number;
  /** Espera mínima entre dois ataques. */
  cooldown: number;
  /** Dano causado que enche a barra de super. */
  superDamage: number;
  /** Dano recebido que enche a barra; null = apanhar não carrega. */
  superTaken: number | null;
  attack: BrawlAttack;
  super: BrawlSuper;
}

export const BRAWL_HEROES: Record<BrawlHeroId, BrawlHeroConfig> = {
  titan: {
    id: 'titan',
    name: 'Titã',
    role: 'Tanque',
    description:
      'Aguenta muito e bate de perto. Super: salta, empurra e quebra paredes.',
    hp: 7100,
    speed: 3.9,
    reload: 1.75,
    cooldown: 0.35,
    superDamage: 4200,
    superTaken: 12000,
    attack: { type: 'cone', damage: 700, range: 2.7, angle: 80 },
    super: {
      type: 'leap',
      damage: 600,
      range: 6.5,
      radius: 2.3,
      airTime: 0.6,
      knockback: 9,
    },
  },
  blaster: {
    id: 'blaster',
    name: 'Rajada',
    role: 'Dano',
    description:
      'Leque de cinco tiros, forte de perto. Super: empurra inimigos e destrói cobertura.',
    hp: 5900,
    speed: 3.7,
    reload: 2,
    cooldown: 0.4,
    superDamage: 3800,
    superTaken: null,
    attack: {
      type: 'spread',
      damage: 285,
      range: 7,
      angle: 28,
      pellets: 5,
      speed: 13,
      radius: 0.16,
      farDamage: 0.55,
    },
    super: {
      type: 'blast',
      damage: 220,
      range: 7,
      angle: 40,
      pellets: 9,
      speed: 14,
      radius: 0.2,
      knockback: 10,
    },
  },
  spark: {
    id: 'spark',
    name: 'Faísca',
    role: 'Controladora',
    description:
      'Tiro rápido que salta para outro alvo. Super: torreta que atira sozinha.',
    hp: 5000,
    speed: 3.7,
    reload: 2.05,
    cooldown: 0.4,
    superDamage: 3900,
    superTaken: null,
    attack: {
      type: 'bounce',
      damage: 650,
      range: 8.5,
      speed: 14,
      radius: 0.22,
      bounceRange: 4.5,
      bounceDamage: 0.8,
    },
    super: {
      type: 'turret',
      hp: 3000,
      damage: 170,
      castRange: 4.5,
      range: 7,
      interval: 0.6,
      speed: 13,
      radius: 0.18,
    },
  },
  bard: {
    id: 'bard',
    name: 'Bardo',
    role: 'Suporte',
    description:
      'Onda larga que atravessa inimigos. Super: cura você e aliados por perto.',
    hp: 5700,
    speed: 3.7,
    reload: 1.95,
    cooldown: 0.4,
    superDamage: 3600,
    superTaken: null,
    attack: { type: 'wave', damage: 500, range: 6.8, speed: 10, radius: 0.9 },
    super: { type: 'heal', amount: 1500, radius: 5.5 },
  },
};
