import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module';
import { SimModule } from '../sim/sim.module';
import { AlertsController } from './alerts.controller';
import { AlertsService } from './alerts.service';

/** Price alerts. From `SimModule` it uses the prices only; an alert can never place an order. */
@Module({ imports: [SimModule, MailModule], controllers: [AlertsController], providers: [AlertsService] })
export class AlertsModule {}
