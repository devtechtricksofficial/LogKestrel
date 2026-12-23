import type { LogInput, MetricSample, Scenario } from '@logkestrel/shared';

/** Pure generators for the fictional shop. Used both to backfill history and to simulate live traffic. */

export const DEMO_SERVICES = {
  'api-gateway': {
    description: 'Public entry point, routing and rate limits',
    latency: 45,
    cpu: 34,
    memory: 48,
  },
  catalog: { description: 'Product search and stock levels', latency: 90, cpu: 42, memory: 61 },
  checkout: { description: 'Carts and order placement', latency: 180, cpu: 38, memory: 55 },
  notifications: { description: 'Order emails and push messages', latency: 120, cpu: 18, memory: 36 },
  payments: { description: 'Card charges and refunds', latency: 310, cpu: 27, memory: 44 },
} as const;
export type DemoService = keyof typeof DEMO_SERVICES;

export interface DemoLog {
  service: DemoService;
  log: LogInput;
}

const pick = <T>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)] as T;
const between = (min: number, max: number) => Math.round(min + Math.random() * (max - min));
const chance = (p: number) => Math.random() < p;
const hex = (length: number) => Array.from({ length }, () => between(0, 15).toString(16)).join('');
const hosts = (service: DemoService) => [`${service}-1`, `${service}-2`];

const PRODUCTS = ['walnut-desk', 'linen-throw', 'brass-lamp', 'oak-stool', 'wool-rug', 'clay-planter'];

/** Everything one shopper request logs, across the services it touches. */
export function shopperRequest(at: Date, outage: Scenario | null): DemoLog[] {
  const traceId = hex(16);
  const out: DemoLog[] = [];
  let clock = at.getTime();
  const log = (
    service: DemoService,
    level: LogInput['level'],
    message: string,
    attributes: LogInput['attributes'] = {},
    after = between(2, 40),
  ) => {
    clock += after;
    out.push({
      service,
      log: {
        timestamp: new Date(clock).toISOString(),
        level,
        message,
        traceId,
        host: pick(hosts(service)),
        attributes,
      },
    });
  };
  const respond = (method: string, path: string, status: number) => {
    const ms = clock - at.getTime() + between(3, 12);
    log(
      'api-gateway',
      status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info',
      `${method} ${path} ${status} in ${ms} ms`,
      { method, path, status, duration_ms: ms },
      3,
    );
  };

  const buying = outage === 'payments-timeout' ? chance(0.75) : chance(0.35);
  if (!buying) {
    const product = pick(PRODUCTS);
    const path = chance(0.5) ? `/products/${product}` : '/search';
    if (outage === 'catalog-db' && chance(0.7)) {
      log('catalog', 'warn', `Waiting for a database connection, ${between(18, 60)} requests queued`, {
        pool_size: 20,
      });
      log(
        'catalog',
        'error',
        'Could not get a database connection from the pool within 5000 ms',
        {
          pool_size: 20,
          query: 'select_product',
        },
        between(4_900, 5_100),
      );
      if (chance(0.08))
        log('catalog', 'fatal', 'Health check failed 3 times, restarting worker', { exit_code: 1 });
      respond('GET', path, 503);
      return out;
    }
    if (chance(0.4)) log('catalog', 'debug', `Cache hit for product:${product}`, { cache: 'hit' });
    if (path === '/search') {
      log('catalog', 'info', `Search returned ${between(0, 48)} products`, {
        term: product.split('-')[1] ?? product,
      });
    }
    if (chance(0.02)) {
      log('catalog', 'warn', `Slow query: select_product took ${between(800, 2_400)} ms`, {
        query: 'select_product',
      });
    }
    respond('GET', path, chance(0.02) ? 404 : 200);
    return out;
  }

  const order = `ord_${hex(8)}`;
  const total = between(1_900, 48_000) / 100;
  log('checkout', 'info', `Order ${order} created with ${between(1, 5)} items`, {
    order_id: order,
    total_eur: total,
  });
  if (outage === 'payments-timeout' && chance(0.8)) {
    for (const attempt of [1, 2]) {
      log(
        'payments',
        'warn',
        `Card provider did not respond, retrying (attempt ${attempt} of 3)`,
        {
          provider: 'northbank',
          attempt,
        },
        between(1_800, 2_200),
      );
    }
    log(
      'payments',
      'error',
      `Charge for ${order} failed: no answer from card provider in 2000 ms`,
      {
        order_id: order,
        provider: 'northbank',
        error_code: 'PROVIDER_TIMEOUT',
      },
      between(1_800, 2_200),
    );
    log('checkout', 'error', `Could not place order ${order}: payments returned 504`, {
      order_id: order,
      upstream: 'payments',
      status: 504,
    });
    respond('POST', '/orders', 502);
    return out;
  }
  if (chance(0.03)) {
    log('payments', 'warn', `Card declined for ${order}: insufficient funds`, {
      order_id: order,
      decline_code: 'insufficient_funds',
    });
    respond('POST', '/orders', 402);
    return out;
  }
  log(
    'payments',
    'info',
    `Charged €${total.toFixed(2)} for ${order}`,
    { order_id: order, provider: 'northbank', amount_eur: total },
    between(120, 420),
  );
  if (chance(0.006)) {
    log(
      'checkout',
      'error',
      `TypeError: Cannot read properties of undefined (reading 'postcode')\n    at formatAddress (/app/src/orders/address.ts:42:18)\n    at placeOrder (/app/src/orders/place.ts:88:21)`,
      { order_id: order },
    );
    respond('POST', '/orders', 500);
    return out;
  }
  log('checkout', 'info', `Order ${order} confirmed`, { order_id: order });
  respond('POST', '/orders', 201);
  if (chance(0.012)) {
    log(
      'notifications',
      'error',
      `Email for ${order} rejected: mailbox full`,
      { order_id: order, template: 'order_confirmation' },
      between(300, 900),
    );
  } else {
    log(
      'notifications',
      'info',
      `Sent order confirmation for ${order}`,
      { order_id: order, template: 'order_confirmation' },
      between(300, 900),
    );
  }
  return out;
}

/** Traffic relative to the average: quiet at night, busiest in the evening (UTC). */
export const trafficLevel = (at: Date) =>
  1 + 0.5 * Math.sin(((at.getUTCHours() + at.getUTCMinutes() / 60 - 12) / 24) * 2 * Math.PI);

export function hostMetrics(service: DemoService, at: Date, outage: Scenario | null): MetricSample[] {
  const base = DEMO_SERVICES[service];
  const traffic = trafficLevel(at);
  const slow = outage === 'payments-timeout' && (service === 'payments' || service === 'checkout');
  const starved = outage === 'catalog-db' && service === 'catalog';
  const wobble = (spread: number) => 1 + (Math.random() - 0.5) * spread;
  const clamp = (n: number) => Math.min(99, Math.max(1, n));
  return hosts(service).map((host, i) => ({
    timestamp: at.toISOString(),
    host,
    cpu: clamp(base.cpu * (0.65 + 0.35 * traffic) * wobble(0.2) * (starved ? 2.1 : 1)),
    memory: clamp((base.memory + i * 2 + 3 * Math.sin(at.getTime() / 7_200_000 + i)) * (starved ? 1.3 : 1)),
    latency: base.latency * (0.8 + 0.2 * traffic) * wobble(0.25) * (slow ? 9 : starved ? 14 : 1),
    throughput: Math.max(0, base.latency > 200 ? 9 * traffic * wobble(0.3) : 24 * traffic * wobble(0.3)),
  }));
}
