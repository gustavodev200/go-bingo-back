import { Injectable } from '@nestjs/common';
import type { Namespace } from 'socket.io';
import type { MareServerEvent, MareServerPayloads } from '../contracts';
import type { MarePublisher } from './mare-worlds.service';

@Injectable()
export class SocketMarePublisher implements MarePublisher {
  private server?: Namespace;

  attach(server: Namespace): void {
    this.server = server;
  }

  toSocket<E extends MareServerEvent>(
    socketId: string,
    event: E,
    payload: MareServerPayloads[E],
  ): void {
    const to = this.server?.to(socketId);
    // A late position is worthless, so a slow phone skips frames instead of piling them up.
    if (event === 'mare:frame') to?.volatile.emit(event, payload);
    else to?.emit(event, payload);
  }
}
