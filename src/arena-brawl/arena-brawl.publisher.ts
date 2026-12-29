import { Injectable } from '@nestjs/common';
import type { Namespace } from 'socket.io';
import {
  BrawlServerEvents,
  roomChannel,
  userChannel,
  type BrawlServerEventPayloads,
  type BrawlSnapshot,
} from '../contracts';

type EventName = keyof BrawlServerEventPayloads;

/** Where the rooms service sends things; the Socket.IO implementation lives below. */
export interface ArenaBrawlPublisher {
  toRoom<E extends EventName>(
    code: string,
    event: E,
    payload: BrawlServerEventPayloads[E],
  ): void;
  toUser<E extends EventName>(
    userId: string,
    event: E,
    payload: BrawlServerEventPayloads[E],
  ): void;
  /** May be dropped for slow clients: the next one replaces it. */
  snapshot(userId: string, snapshot: BrawlSnapshot): void;
  /** Removes every socket of the user from the room broadcast channel. */
  removeFromRoom(userId: string, code: string): void;
}

export const ARENA_BRAWL_PUBLISHER = Symbol('ARENA_BRAWL_PUBLISHER');

/** Channels live inside the /arena namespace, so they never collide with other games. */
@Injectable()
export class SocketArenaBrawlPublisher implements ArenaBrawlPublisher {
  private server?: Namespace;

  attach(server: Namespace): void {
    this.server = server;
  }

  toRoom<E extends EventName>(
    code: string,
    event: E,
    payload: BrawlServerEventPayloads[E],
  ): void {
    this.server?.to(roomChannel(code)).emit(event, payload);
  }

  toUser<E extends EventName>(
    userId: string,
    event: E,
    payload: BrawlServerEventPayloads[E],
  ): void {
    this.server?.to(userChannel(userId)).emit(event, payload);
  }

  snapshot(userId: string, snapshot: BrawlSnapshot): void {
    this.server
      ?.to(userChannel(userId))
      .volatile.emit(BrawlServerEvents.SNAPSHOT, snapshot);
  }

  removeFromRoom(userId: string, code: string): void {
    this.server?.in(userChannel(userId)).socketsLeave(roomChannel(code));
  }
}
