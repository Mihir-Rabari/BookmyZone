import { Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { PaymentsController, WebhookController } from './payments.controller';
import { PaymentsService } from './payments.service';

@Module({ imports: [BookingsModule, MembershipsModule], controllers: [PaymentsController, WebhookController], providers: [PaymentsService], exports: [PaymentsService] })
export class PaymentsModule {}
