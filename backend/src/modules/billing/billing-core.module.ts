import { Global, Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';
import { LoyaltyLedgerService } from '../loyalty/loyalty-ledger.service';
import { MembershipEvalService } from '../memberships/membership-eval.service';
import { PaymentsCoreService } from '../payments/payments-core.service';
import { MockPaymentProvider, PAYMENT_PROVIDER, RazorpayTestModeProvider, type PaymentProvider } from '../payments/provider';

/** Mock gateway secrets exist only outside production; in production the mock gateway is refused by PaymentsService. */
export function createPaymentProvider(c: AppConfig): PaymentProvider {
  if (c.paymentProvider === 'razorpay') {
    return new RazorpayTestModeProvider(c.razorpayKeyId!, c.razorpayKeySecret!, c.razorpayWebhookSecret!);
  }
  return new MockPaymentProvider(c.razorpayKeySecret ?? 'mock-key-secret-not-for-production', c.razorpayWebhookSecret ?? 'mock-webhook-secret-not-for-production');
}

/** Low-level benefit and payment services that bookings depend on (kept free of booking imports to avoid cycles). */
@Global()
@Module({
  providers: [
    { provide: PAYMENT_PROVIDER, inject: [APP_CONFIG], useFactory: createPaymentProvider },
    MembershipEvalService,
    LoyaltyLedgerService,
    PaymentsCoreService,
  ],
  exports: [PAYMENT_PROVIDER, MembershipEvalService, LoyaltyLedgerService, PaymentsCoreService],
})
export class BillingCoreModule {}
