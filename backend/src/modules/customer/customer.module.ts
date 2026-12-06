import { Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { CustomerAuthGuard } from './customer-auth.guard';
import { CustomerAuthService } from './customer-auth.service';
import { CustomerController } from './customer.controller';
import { CustomerPortalService } from './customer-portal.service';
import { OtpSender } from './otp-sender';

@Module({
  imports: [BookingsModule, MembershipsModule],
  controllers: [CustomerController],
  providers: [OtpSender, CustomerAuthService, CustomerAuthGuard, CustomerPortalService],
})
export class CustomerModule {}
