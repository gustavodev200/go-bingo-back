import {
  PELEJA_CARDS,
  PELEJA_FIELD,
  pelejaBody,
  type PelejaCardId,
  type PelejaSide,
  type PelejaSim,
  type PelejaUnit,
} from '../contracts';
import type { RandomInt } from '../core/random';

export interface BotMove {
  card: PelejaCardId;
  x: number;
  y: number;
}

/**
 * Máquina do treino: defende quem atravessou, guarda mana e empurra por um
 * lado. Vê só o que um jogador vê (campo e a própria mão).
 */
export function botThink(
  sim: PelejaSim,
  side: PelejaSide,
  hand: readonly PelejaCardId[],
  random: RandomInt,
  seat: number = side,
): BotMove | null {
  const breath = sim.spare(seat) / 1000;
  const flip = (y: number) => (side === 0 ? y : PELEJA_FIELD.h - y);
  const can = hand.filter((c) => PELEJA_CARDS[c].cost <= breath);
  if (!can.length) return null;
  const at = (card: PelejaCardId, x: number, depth: number): BotMove | null => {
    const spot = { card, x: x + random(-60, 61), y: flip(depth) };
    return sim.canDrop(side, card, spot.x, spot.y) ? spot : null;
  };
  const foes = sim.units.filter((u) => u.side !== side && !u.tower);
  const near = foes.filter((u) => flip(u.y) > 1300);

  const crowd = densest(foes);
  if (crowd && crowd.n >= 2) {
    const spell = can.find((c) => PELEJA_CARDS[c].spell?.dmg);
    if (spell && random(0, 100) < 60)
      return { card: spell, x: crowd.x, y: crowd.y };
  }
  if (near.length) {
    const lead = near.reduce((a, b) => (flip(b.y) > flip(a.y) ? b : a));
    const flying = pelejaBody(lead.body).air;
    const party = near.length >= 3;
    const best = can
      .filter((c) => PELEJA_CARDS[c].body)
      .map((c) => {
        const b = PELEJA_CARDS[c].body!;
        let score = random(0, 30) - PELEJA_CARDS[c].cost * 3;
        if (b.hits === 'build') score -= 80;
        if (flying && b.hits !== 'all') score -= 90;
        if (party && b.splash) score += 40;
        if (b.speed === 0) score += 15;
        if (b.mend && near.length) score -= 25;
        return { c, score };
      })
      .sort((a, b) => b.score - a.score)[0];
    if (best && best.score > -60)
      return at(
        best.c,
        lead.x,
        Math.min(2350, Math.max(1700, flip(lead.y) + 260)),
      );
  }
  const mine = sim.units.filter(
    (u) => u.side === side && !u.tower && flip(u.y) < 1500,
  );
  if (mine.length) {
    const party = can.find((c) => PELEJA_CARDS[c].spell?.party);
    if (party && mine.length >= 3 && random(0, 100) < 50)
      return { card: party, x: mine[0].x, y: mine[0].y };
  }
  // Mão cheia de carta cara: junta mana em vez de travar.
  const want = Math.min(9, Math.max(...hand.map((c) => PELEJA_CARDS[c].cost)));
  if (
    breath < (sim.tick < 200 ? 7 : Math.max(8, want)) &&
    !(mine.length && breath >= 5)
  )
    return null;
  const troops = can.filter((c) => PELEJA_CARDS[c].kind !== 'spell');
  if (!troops.length) return null;
  const top = troops.filter((c) => PELEJA_CARDS[c].cost >= 6);
  const from = top.length && random(0, 100) < 60 ? top : troops;
  const card = from[random(0, from.length)];
  const lane = mine.length ? mine[0].x : [320, 900, 1480][random(0, 3)];
  const heavy = pelejaBody(card).hp > 1200;
  return at(card, lane, heavy ? 2300 : random(1650, 2050));
}

function densest(
  list: PelejaUnit[],
): { x: number; y: number; n: number } | null {
  let best: { x: number; y: number; n: number } | null = null;
  for (const u of list) {
    const n = list.filter(
      (o) => Math.abs(o.x - u.x) < 200 && Math.abs(o.y - u.y) < 200,
    ).length;
    if (!best || n > best.n) best = { x: u.x, y: u.y, n };
  }
  return best;
}
