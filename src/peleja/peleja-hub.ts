import { Injectable } from '@nestjs/common';
import type { Namespace } from 'socket.io';
import { userChannel } from '../contracts';

/** Quem está com a Peleja aberta e o envio para os sockets de cada um. Uma instância, como os outros jogos. */
@Injectable()
export class PelejaHub {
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
  send(userId: string, event: string, data?: unknown): void {
    this.server?.to(userChannel(userId)).emit(event, data);
  }
}
