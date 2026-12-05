import { randomBytes } from 'node:crypto';
import { Global, Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';
import { DuesService } from './dues.service';
import { InvoicesService } from './invoices.service';
import { LoyaltyLedgerService } from '../loyalty/loyalty-ledger.service';
import { IncludedUsageService } from '../memberships/included-usage.service';
import { MembershipEvalService } from '../memberships/membership-eval.service';
import { PaymentIntentsService } from '../payments/payment-intents.service';
import { PaymentsCoreService } from '../payments/payments-core.service';
import { MockPaymentProvider, PAYMENT_PROVIDER, RazorpayTestModeProvider, type PaymentProvider } from '../payments/provider';

/** In production the mock gateway is refused by PaymentsService. */
export function createPaymentProvider(c: AppConfig): PaymentProvider {
  if (c.paymentProvider === 'razorpay') {
    return new RazorpayTestModeProvider(c.razorpayKeyId!, c.razorpayKeySecret!, c.razorpayWebhookSecret!);
  }
  // Published default secrets exist only under NODE_ENV=test. Any other environment gets explicit secrets or random per-process
  // ones, so a reachable development or staging host cannot have webhooks forged with a known key.
  const fallback = (name: string) => (c.nodeEnv === 'test' ? `${name}-not-for-production` : randomBytes(32).toString('hex'));
  return new MockPaymentProvider(c.razorpayKeySecret ?? fallback('mock-key-secret'), c.razorpayWebhookSecret ?? fallback('mock-webhook-secret'));
}

/** Low-level benefit and payment services that bookings depend on (kept free of booking imports to avoid cycles). */
@Global()
@Module({
  providers: [
    { provide: PAYMENT_PROVIDER, inject: [APP_CONFIG], useFactory: createPaymentProvider },
    MembershipEvalService,
    IncludedUsageService,
    LoyaltyLedgerService,
    PaymentsCoreService,
    PaymentIntentsService,
    InvoicesService,
    DuesService,
  ],
  exports: [PAYMENT_PROVIDER, MembershipEvalService, IncludedUsageService, LoyaltyLedgerService, PaymentsCoreService, PaymentIntentsService, InvoicesService, DuesService],
})
export class BillingCoreModule {}
