// coverage: justificativa — declaração de módulo NestJS (wiring de DI puro,
// sem branch/lógica de decisão); cada provider listado já tem spec própria.
/* istanbul ignore file */
import { Module } from '@nestjs/common';
import { ENV, type Env } from '../core/env';
import { DRAW_TIMER, realDrawTimer } from '../game/draw-timer';
import { ArenaModule } from '../arena/arena.module';
import { ProfilesModule } from '../profiles/profiles.module';
import {
  TIJOLADA_PUBLISHER,
  SocketTijoladaPublisher,
} from './tijolada-publisher';
import {
  TIJOLADA_CONFIG,
  TijoladaRoomsService,
} from './tijolada-rooms.service';
import { TijoladaGateway } from './tijolada.gateway';

@Module({
  imports: [ProfilesModule, ArenaModule],
  providers: [
    SocketTijoladaPublisher,
    { provide: TIJOLADA_PUBLISHER, useExisting: SocketTijoladaPublisher },
    {
      provide: TIJOLADA_CONFIG,
      inject: [ENV],
      useFactory: (env: Env) => ({
        reconnectGraceMs: env.TIJOLADA_RECONNECT_GRACE_MS,
        maxRooms: env.TIJOLADA_MAX_ROOMS,
      }),
    },
    { provide: DRAW_TIMER, useValue: realDrawTimer },
    TijoladaRoomsService,
    TijoladaGateway,
  ],
  exports: [TijoladaRoomsService],
})
export class TijoladaModule {}
