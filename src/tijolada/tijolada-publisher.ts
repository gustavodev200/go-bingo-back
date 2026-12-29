import { Injectable, OnModuleDestroy } from '@nestjs/common';
import type { Namespace } from 'socket.io';
import {
  TIJO_PUBLIC_ROOMS_CHANNEL,
  TijoServerEvents,
  roomChannel,
  userChannel,
  type TijoFrameMessage,
  type TijoPublicRoom,
  type TijoServerEventName,
  type TijoServerEventPayloads,
} from '../contracts';

/** Where the rooms service sends things; the Socket.IO implementation lives below. */
export interface TijoladaPublisher {
  toRoom<E extends TijoServerEventName>(
    code: string,
    event: E,
    payload: TijoServerEventPayloads[E],
  ): void;
  /** World and own state of the current tick, for one player; may be dropped for slow clients (the next one replaces it). */
  frame(userId: string, frame: TijoFrameMessage): void;
  /** Removes every socket of the user from the room broadcast channel. */
  removeFromRoom(userId: string, code: string): void;
  /** Something that may change the public list happened; `list` is read when it is sent. */
  publicRoomsChanged(list: () => TijoPublicRoom[]): void;
}

const PUBLIC_DEBOUNCE_MS = 300;

export const TIJOLADA_PUBLISHER = Symbol('TIJOLADA_PUBLISHER');

/** Channels live inside the /tijolada namespace, so they never collide with other games. */
@Injectable()
export class SocketTijoladaPublisher
  implements TijoladaPublisher, OnModuleDestroy
{
  private server?: Namespace;
  private publicTimer?: NodeJS.Timeout;

  attach(server: Namespace): void {
    this.server = server;
  }

  toRoom<E extends TijoServerEventName>(
    code: string,
    event: E,
    payload: TijoServerEventPayloads[E],
  ): void {
    this.server?.to(roomChannel(code)).emit(event, payload);
  }

  frame(userId: string, frame: TijoFrameMessage): void {
    this.server
      ?.to(userChannel(userId))
      .volatile.emit(TijoServerEvents.FRAME, frame);
  }

  removeFromRoom(userId: string, code: string): void {
    this.server?.in(userChannel(userId)).socketsLeave(roomChannel(code));
  }

  /** Coalesces bursts into one list per window. */
  publicRoomsChanged(list: () => TijoPublicRoom[]): void {
    if (this.publicTimer) return;
    this.publicTimer = setTimeout(() => {
      this.publicTimer = undefined;
      this.server
        ?.to(TIJO_PUBLIC_ROOMS_CHANNEL)
        .emit(TijoServerEvents.ROOMS_UPDATED, { rooms: list() });
    }, PUBLIC_DEBOUNCE_MS);
  }

  onModuleDestroy(): void {
    clearTimeout(this.publicTimer);
  }
}
