import { Module } from '@nestjs/common';
import { AvailabilityService } from './availability.service';
import { BarController } from './bar.controller';
import { BarService } from './bar.service';
import { BookingChangesService } from './booking-changes.service';
import { BookingContextService } from './booking-context.service';
import { BookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';
import { MembershipReminderService } from '../memberships/membership-reminder.service';
import { OperationsService } from './operations.service';
import { QuotesService } from './quotes.service';

@Module({
  controllers: [BookingsController, BarController],
  providers: [BarService, BookingContextService, QuotesService, BookingsService, BookingChangesService, AvailabilityService, OperationsService, MembershipReminderService],
  exports: [BarService, AvailabilityService, MembershipReminderService, BookingContextService, BookingsService, BookingChangesService, QuotesService],
})
export class BookingsModule {}
