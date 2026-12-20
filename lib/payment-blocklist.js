// Payment and banking blocklist for JARVIS's own browser.
// The owner's rule: no card, no checkout, no bank sign-in through any agentic path.
// Every navigation and every subresource request is checked against these hosts.
export const PAYMENT_BLOCKED_DOMAINS = [
  // Egyptian banks
  'nbe.com.eg', 'banquemisr.com', 'banquemisr.com.eg', 'bmisr.com', 'aaib.com', 'cibeg.com',
  'qnb.com.eg', 'hsbc.com.eg', 'albaraka.com.eg', 'faisalbank.com.eg', 'aub.com.eg', 'saib.com.eg',
  'credit-agricole.com.eg', 'edbebank.com', 'nbk.com', 'emiratesnbd.com.eg', 'adib.eg', 'midbank.com.eg',
  // card networks
  'visa.com', 'visa.com.eg', 'mastercard.com', 'mastercard.com.eg', 'americanexpress.com', 'amex.com',
  'discover.com', 'unionpay.com', 'meeza.com.eg',
  // wallets and payment processors
  'paypal.com', 'paypal.me', 'stripe.com', 'checkout.stripe.com', 'js.stripe.com', 'shop.app',
  'checkout.shopify.com', 'klarna.com', 'affirm.com', 'wise.com', 'paymob.com', 'fawry.com',
  'valu.com.eg', 'instapay.com.eg', 'pay.google.com', 'payments.google.com', 'wallet.google.com',
  'secure.store.apple.com', 'checkout.apple.com', 'applepay.apple.com', 'cash.app', 'venmo.com',
  '2checkout.com', 'adyen.com', 'checkout.com', 'squareup.com', 'braintreepayments.com',
];

const BLOCKED = PAYMENT_BLOCKED_DOMAINS.map((d) => d.toLowerCase());

export function blockedHostname(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^www\./, '');
  if (!host) return null;
  return BLOCKED.find((domain) => host === domain || host.endsWith(`.${domain}`)) || null;
}

export function assertNotPaymentHost(hostname) {
  const hit = blockedHostname(hostname);
  if (hit) {
    throw Object.assign(new Error(`Blocked by the owner's card-safety rule: ${hostname} is a banking or payment domain (${hit}). JARVIS never opens banking, card or checkout pages.`), { statusCode: 403, blockedDomain: hit });
  }
}
