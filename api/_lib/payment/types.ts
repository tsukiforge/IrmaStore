export interface QrisChargeInput {
  orderId: string;
  grossAmount: number;
  itemId: string;
  itemName: string;
  customerUsername: string;
  expiryMinutes?: number;
}

export interface QrisChargeResult {
  gateway: string;
  transactionId: string;
  orderId: string;
  grossAmount: number;
  qrString: string | null;
  qrImageUrl: string | null;
  expiryTimeIso: string | null;
  rawStatus: string;
}

export interface NormalizedWebhookEvent {
  orderId: string;
  transactionId: string;
  statusCode: string;
  grossAmount: string;
  transactionStatus: string;
  fraudStatus: string;
  expiryTimeIso: string | null;
}

export interface GatewayStatusResult {
  orderId: string;
  transactionId: string;
  statusCode: string;
  grossAmount: string;
  transactionStatus: string;
  fraudStatus: string;
  expiryTimeIso: string | null;
}

export interface PaymentGatewayAdapter {
  readonly name: string;
  createQrisCharge(input: QrisChargeInput): Promise<QrisChargeResult>;
  verifyWebhookSignature(payload: Record<string, unknown>): boolean;
  normalizeWebhookEvent(payload: Record<string, unknown>): NormalizedWebhookEvent | null;
  getTransactionStatus(orderId: string): Promise<GatewayStatusResult>;
}

export class PaymentConfigError extends Error {
  readonly statusCode = 503;
  constructor(message: string) {
    super(message);
    this.name = 'PaymentConfigError';
  }
}

export class PaymentGatewayError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = 'PaymentGatewayError';
    this.statusCode = statusCode;
  }
}
