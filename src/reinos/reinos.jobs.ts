import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import * as Sentry from '@sentry/nestjs';
import { BattleService } from './battle.service';
import { SocialService } from './social.service';
import { WarService } from './war.service';

/** Rotinas do jogo. Todas idempotentes: podem repetir ou pular uma volta sem estragar nada. */
@Injectable()
export class ReinosJobs implements OnApplicationBootstrap {
  private readonly logger = new Logger(ReinosJobs.name);
  private busy = false;

  constructor(
    private readonly battles: BattleService,
    private readonly wars: WarService,
    private readonly social: SocialService,
  ) {}

  /** Batalhas que ficaram abertas numa queda do servidor fecham já na subida. */
  async onApplicationBootstrap(): Promise<void> {
    await this.sweep();
  }

  @Cron('*/20 * * * * *')
  async sweep(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.guard(() => this.battles.closeExpired());
      await this.guard(() => this.wars.settleEnded());
      await this.guard(() => this.wars.matchmake());
    } finally {
      this.busy = false;
    }
  }

  @Cron('5 5 * * * *')
  async hourly(): Promise<void> {
    await this.guard(() => this.social.paySeasons());
    await this.guard(() => this.social.cleanup());
  }

  private async guard(job: () => Promise<unknown>): Promise<void> {
    try {
      await job();
    } catch (error) {
      this.logger.error(error);
      Sentry.captureException(error);
    }
  }
}
