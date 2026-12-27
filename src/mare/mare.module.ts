// coverage: justificativa — declaração de módulo NestJS (wiring de DI puro,
// sem branch/lógica de decisão); cada provider listado já tem spec própria.
/* istanbul ignore file */
import { Module } from '@nestjs/common';
import { ENV, type Env } from '../core/env';
import { ProfilesModule } from '../profiles/profiles.module';
import { SocketMarePublisher } from './mare-publisher';
import {
  MARE_CONFIG,
  MARE_PUBLISHER,
  MareWorldsService,
} from './mare-worlds.service';
import { MareGateway } from './mare.gateway';

@Module({
  imports: [ProfilesModule],
  providers: [
    SocketMarePublisher,
    { provide: MARE_PUBLISHER, useExisting: SocketMarePublisher },
    {
      provide: MARE_CONFIG,
      inject: [ENV],
      useFactory: (env: Env) => ({
        maxLive: env.MARE_MAX_LIVE,
        maxWorlds: env.MARE_MAX_WORLDS,
      }),
    },
    MareWorldsService,
    MareGateway,
  ],
})
export class MareModule {}
