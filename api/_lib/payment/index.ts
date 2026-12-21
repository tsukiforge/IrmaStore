import { MidtransQrisAdapter } from './midtransAdapter';
import { PaymentConfigError, PaymentGatewayAdapter } from './types';

let cachedAdapter: PaymentGatewayAdapter | null = null;
let cachedGatewayName = '';

export function getPaymentGateway(): PaymentGatewayAdapter {
  const gatewayName = (process.env.PAYMENT_GATEWAY || 'midtrans').trim().toLowerCase();
  if (cachedAdapter && cachedGatewayName === gatewayName) {
    return cachedAdapter;
  }

  switch (gatewayName) {
    case 'midtrans':
      cachedAdapter = new MidtransQrisAdapter();
      cachedGatewayName = gatewayName;
      return cachedAdapter;
    default:
      throw new PaymentConfigError(`Payment gateway "${gatewayName}" belum didukung.`);
  }
}
