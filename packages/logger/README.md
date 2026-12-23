# logkestrel-logger

Send structured logs from Node.js to [LogKestrel](../../README.md). No dependencies.

It isn't on npm yet. Build a tarball with `npm pack -w logkestrel-logger` in this repository, then `npm install ./logkestrel-logger-1.0.0.tgz` in your app.

```ts
import { createLogger } from 'logkestrel-logger';

const log = createLogger({
  url: 'http://localhost:4000',
  apiKey: process.env.LOGKESTREL_API_KEY, // from the Services page
});

log.info('Order created', { orderId: 'ord_42', total: 99.5 });
log.error('Charge failed', { orderId: 'ord_42', error }); // keeps the stack trace
```

Attributes are searchable in LogKestrel: `@orderId:ord_42`.

## Express

```ts
import { httpLogger } from 'logkestrel-logger';

app.use(httpLogger(log, { skip: (req) => req.url === '/health' }));

app.post('/orders', async (req, res) => {
  req.log.info('Checking stock'); // carries the request's trace id
  await fetch('http://payments/charge', { headers: { 'x-trace-id': req.traceId } });
  res.sendStatus(201);
});
```

Passing `x-trace-id` on puts every service the request touches on one timeline. Incoming W3C `traceparent` headers are understood too.

## What you can rely on

- **It never throws into your app and never blocks it.** Logs are queued and sent in the background.
- **Outages are retried** with exponential backoff. Each log has an id, so a retry can't store it twice.
- **Memory is bounded.** After 10,000 unsent logs the oldest are dropped, and `onError` tells you how many.
- **Odd values are handled.** Nested objects, dates, circular references and long strings are converted, not rejected.

A script that ends by itself sends what's left. Before `process.exit()` or on a signal, flush first:

```ts
process.on('SIGTERM', async () => {
  await log.flush();
  process.exit(0);
});
```

All options are documented on `LoggerOptions`.
