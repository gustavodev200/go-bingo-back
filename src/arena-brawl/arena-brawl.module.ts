// coverage: justificativa — declaração de módulo NestJS (wiring de DI puro,
// sem branch/lógica de decisão); cada provider listado já tem spec própria.
/* istanbul ignore file */
import { Module } from '@nestjs/common';
import { ArenaModule } from '../arena/arena.module';
import { ENV, type Env } from '../core/env';
import { DRAW_TIMER, realDrawTimer } from '../game/draw-timer';
import { ProfilesModule } from '../profiles/profiles.module';
import { ArenaBrawlGateway } from './arena-brawl.gateway';
import {
  ARENA_BRAWL_PUBLISHER,
  SocketArenaBrawlPublisher,
} from './arena-brawl.publisher';
import { ARENA_BRAWL_CONFIG, ArenaBrawlService } from './arena-brawl.service';

@Module({
  imports: [ProfilesModule, ArenaModule],
  providers: [
    SocketArenaBrawlPublisher,
    { provide: ARENA_BRAWL_PUBLISHER, useExisting: SocketArenaBrawlPublisher },
    {
      provide: ARENA_BRAWL_CONFIG,
      inject: [ENV],
      useFactory: (env: Env) => ({
        reconnectGraceMs: env.ARENA_BRAWL_RECONNECT_GRACE_MS,
        fillMs: env.ARENA_BRAWL_FILL_MS,
        maxRooms: env.ARENA_BRAWL_MAX_ROOMS,
      }),
    },
    { provide: DRAW_TIMER, useValue: realDrawTimer },
    ArenaBrawlService,
    ArenaBrawlGateway,
  ],
})
export class ArenaBrawlModule {}
