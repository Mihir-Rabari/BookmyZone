import { AppException } from '../../common/errors/app-exception';
import type { AppConfig } from '../../config/validation';

export type PaymentMethod = 'cash' | 'upi' | 'razorpay';

/** Methods the venue can use right now. Razorpay stays in the code and the enum but is off unless RAZORPAY_ENABLED is set. */
export function enabledPaymentMethods(config: Pick<AppConfig, 'razorpayEnabled'>): PaymentMethod[] {
  return config.razorpayEnabled ? ['cash', 'upi', 'razorpay'] : ['cash', 'upi'];
}

export function assertPaymentMethodEnabled(config: Pick<AppConfig, 'razorpayEnabled'>, method: PaymentMethod | undefined, path = 'paymentMethod'): void {
  if (method === 'razorpay' && !config.razorpayEnabled) {
    throw new AppException('PAYMENT_METHOD_DISABLED', 'Razorpay payments are turned off for this venue; use cash or UPI', { fieldErrors: [{ path, message: 'razorpay is disabled', code: 'payment_method_disabled' }] });
  }
}
