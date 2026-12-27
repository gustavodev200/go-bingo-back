import { MARE_ITEMS, type MareSlots, type MareStack } from '../../contracts';

const stackable = (s: MareStack) => s.d === undefined && s.a === undefined;

/** A fresh stack with full durability and an empty magazine. */
export function makeStack(item: string, n = 1): MareStack {
  const def = MARE_ITEMS[item];
  const stack: MareStack = { i: item, n };
  if (def.durability) stack.d = def.durability;
  if (def.gun?.magazine) stack.a = 0;
  return stack;
}

export function countItem(slots: MareSlots, item: string): number {
  let n = 0;
  for (const s of slots) if (s?.i === item) n += s.n;
  return n;
}

/** Adds what fits and returns how many were left out. */
export function giveItem(slots: MareSlots, item: string, n: number): number {
  const max = MARE_ITEMS[item].stack;
  if (max > 1)
    for (const s of slots) {
      if (n <= 0) return 0;
      if (s?.i !== item || s.n >= max || !stackable(s)) continue;
      const add = Math.min(n, max - s.n);
      s.n += add;
      n -= add;
    }
  for (let i = 0; i < slots.length && n > 0; i++) {
    if (slots[i]) continue;
    const add = Math.min(n, max);
    slots[i] = makeStack(item, add);
    n -= add;
  }
  return n;
}

/** Puts a whole stack (keeping wear and ammo); returns what did not fit. */
export function giveStack(
  slots: MareSlots,
  stack: MareStack,
): MareStack | null {
  if (stackable(stack)) {
    const left = giveItem(slots, stack.i, stack.n);
    return left ? { ...stack, n: left } : null;
  }
  const free = slots.indexOf(null);
  if (free < 0) return stack;
  slots[free] = stack;
  return null;
}

/** Removes exactly `n`, or nothing at all when there is not enough. */
export function takeItem(slots: MareSlots, item: string, n: number): boolean {
  if (countItem(slots, item) < n) return false;
  for (let i = slots.length - 1; i >= 0 && n > 0; i--) {
    const s = slots[i];
    if (s?.i !== item) continue;
    const take = Math.min(n, s.n);
    s.n -= take;
    n -= take;
    if (s.n === 0) slots[i] = null;
  }
  return true;
}

export function hasAll(
  slots: MareSlots,
  cost: Record<string, number>,
  times = 1,
): boolean {
  return Object.entries(cost).every(
    ([item, n]) => countItem(slots, item) >= n * times,
  );
}

export function takeAll(
  slots: MareSlots,
  cost: Record<string, number>,
  times = 1,
): boolean {
  if (!hasAll(slots, cost, times)) return false;
  for (const [item, n] of Object.entries(cost))
    takeItem(slots, item, n * times);
  return true;
}

export interface SlotRules {
  /** May this stack sit in that slot of the destination? */
  accepts(stack: MareStack, slot: number): boolean;
}

/**
 * Moves (part of) a stack between two grids: into an empty slot, merging equal
 * items, or swapping whole stacks. Nothing is ever created or lost; returns false when refused.
 */
export function moveStack(
  from: MareSlots,
  a: number,
  to: MareSlots,
  b: number,
  n: number | undefined,
  toRules: SlotRules,
  fromRules: SlotRules,
): boolean {
  if (a >= from.length || b >= to.length || (from === to && a === b))
    return false;
  const src = from[a];
  if (!src || !toRules.accepts(src, b)) return false;
  const amount = Math.min(n ?? src.n, src.n);
  const dst = to[b];
  if (!dst) {
    if (amount === src.n) {
      to[b] = src;
      from[a] = null;
    } else {
      to[b] = { ...src, n: amount };
      src.n -= amount;
    }
    return true;
  }
  if (dst.i === src.i && stackable(src) && stackable(dst)) {
    const add = Math.min(amount, MARE_ITEMS[src.i].stack - dst.n);
    if (add <= 0) return false;
    dst.n += add;
    src.n -= add;
    if (src.n === 0) from[a] = null;
    return true;
  }
  if (amount !== src.n || !fromRules.accepts(dst, a)) return false;
  to[b] = src;
  from[a] = dst;
  return true;
}
