import { MidtransQrisAdapter } from './midtransAdapter.js';
import { PaymentConfigError, type PaymentGatewayAdapter } from './types.js';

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
