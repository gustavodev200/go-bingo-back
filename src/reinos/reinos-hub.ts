import { Injectable } from '@nestjs/common';
import type { Namespace } from 'socket.io';
import {
  ReinosEvents,
  userChannel,
  type ReinosChatMessage,
  type ReinosNotice,
} from '../contracts';

const clanChannel = (id: string) => `reinos:clan:${id}`;
const GLOBAL_CHANNEL = 'reinos:global';

/** Quem está online no jogo e os empurrões do servidor para os sockets. Uma instância, como os outros jogos. */
@Injectable()
export class ReinosHub {
  private server: Namespace | null = null;
  private readonly online = new Map<string, number>();

  attach(server: Namespace): void {
    this.server = server;
  }
  enter(userId: string): void {
    this.online.set(userId, (this.online.get(userId) ?? 0) + 1);
  }
  leave(userId: string): void {
    const left = (this.online.get(userId) ?? 0) - 1;
    if (left > 0) this.online.set(userId, left);
    else this.online.delete(userId);
  }
  isOnline(userId: string): boolean {
    return this.online.has(userId);
  }

  /** Troca o canal de clã de todos os sockets do jogador. */
  setClan(userId: string, from: string | null, to: string | null): void {
    const sockets = this.server?.in(userChannel(userId));
    if (from) sockets?.socketsLeave(clanChannel(from));
    if (to) sockets?.socketsJoin(clanChannel(to));
  }
  channels(userId: string, clanId: string | null): string[] {
    return [
      userChannel(userId),
      GLOBAL_CHANNEL,
      ...(clanId ? [clanChannel(clanId)] : []),
    ];
  }

  chat(message: ReinosChatMessage, clanId: string | null): void {
    this.server
      ?.to(clanId ? clanChannel(clanId) : GLOBAL_CHANNEL)
      .emit(ReinosEvents.CHAT, message);
  }
  notice(userId: string, notice: ReinosNotice): void {
    this.server?.to(userChannel(userId)).emit(ReinosEvents.NOTICE, notice);
  }
  villageChanged(userId: string): void {
    this.server?.to(userChannel(userId)).emit(ReinosEvents.VILLAGE);
  }
  clanChanged(clanId: string): void {
    this.server?.to(clanChannel(clanId)).emit(ReinosEvents.CLAN);
  }
}
