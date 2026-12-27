// coverage: justificativa — declaração de módulo NestJS (wiring de DI puro,
// sem branch/lógica de decisão); os serviços têm specs próprias.
/* istanbul ignore file */
import { Module } from '@nestjs/common';
import { ProfilesModule } from '../profiles/profiles.module';
import { BattleService } from './battle.service';
import { ClanService } from './clan.service';
import { ReinosHub } from './reinos-hub';
import { ReinosGateway } from './reinos.gateway';
import { ReinosJobs } from './reinos.jobs';
import { SocialService } from './social.service';
import { VillageService } from './village.service';
import { WarService } from './war.service';

@Module({
  imports: [ProfilesModule],
  providers: [
    ReinosHub,
    VillageService,
    BattleService,
    ClanService,
    WarService,
    SocialService,
    ReinosJobs,
    ReinosGateway,
  ],
})
export class ReinosModule {}
