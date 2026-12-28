// coverage: justificativa — declaração de módulo NestJS (wiring de DI puro,
// sem branch/lógica de decisão); os serviços têm specs próprias.
/* istanbul ignore file */
import { Module } from '@nestjs/common';
import { ProfilesModule } from '../profiles/profiles.module';
import { PelejaMatchService } from './match.service';
import { PelejaHub } from './peleja-hub';
import { PelejaGateway } from './peleja.gateway';
import { PelejaPlayerService } from './player.service';

@Module({
  imports: [ProfilesModule],
  providers: [
    PelejaHub,
    PelejaPlayerService,
    PelejaMatchService,
    PelejaGateway,
  ],
})
export class PelejaModule {}
