'use strict';

/**
 * Cyan sandbox checkout example for the Shohra paid quota boundary.
 *
 * Shohra's paid quota boundary is the API payment handler in
 * apps/api/src/routes/payments.ts, where a buyer pays for credits with a card,
 * a crypto invoice or a wallet top-up. This module is an import-safe seller
 * example that creates one Cyan sandbox payment link per order and reads its
 * status. It does not grant credits, resume tool calls, accept payments or
 * move money. No real charges happen in the sandbox.
 *
 * Production requirements for the seller:
 *  - Inject a durable order store (for example a database table with unique
 *    constraints on order_id and link_id) that implements getOrderBinding,
 *    getLinkBinding and bindOrder.
 *  - Provide CYAN_API_KEY on the server only (for example from an ignored
 *    env file). The key is sent only as a bearer header to the sandbox API.
 *  - Never send order metadata to Cyan. Only amount and description are sent.
 *
 * Offline self-test: node cyan_checkout.cjs --self-test
 */

const CYAN_SANDBOX_API = 'https://sandbox.api.cyan.cash';
const CYAN_SANDBOX_ROOT = 'cyan.cash';
const DEFAULT_TIMEOUT_MS = 10000;
const MAX_TIMEOUT_MS = 30000;

const PAID_QUOTA = Object.freeze({
  amount: 4900,
  currency: 'USD',
  description: '100 credits',
  priceDisplay: '$49.00 USD',
});

const ORDER_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const LINK_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const API_KEY_RE = /^[\x21-\x7E]{1,512}$/;

const GENERIC_MESSAGES = Object.freeze({
  INVALID_ORDER_ID: 'A valid order id is required.',
  NOT_CONFIGURED: 'Cyan sandbox checkout is not configured.',
  TIMEOUT: 'Cyan sandbox request timed out.',
  AUTH_FAILED: 'Cyan sandbox rejected the request.',
  FORBIDDEN: 'Cyan sandbox rejected the request.',
  RATE_LIMITED: 'Cyan sandbox is busy. Try again later.',
  UNAVAILABLE: 'Cyan sandbox checkout is unavailable right now.',
  LINK_INVALID: 'Cyan sandbox returned an invalid payment link.',
  LINK_CONFLICT: 'This payment link is already bound to another order.',
  BINDING_INVALID: 'The stored order binding is invalid.',
});

class CyanCheckoutError extends Error {
  constructor(code) {
    const safeCode = Object.prototype.hasOwnProperty.call(GENERIC_MESSAGES, code) ? code : 'UNAVAILABLE';
    super(GENERIC_MESSAGES[safeCode]);
    this.name = 'CyanCheckoutError';
    this.code = safeCode;
  }
}

function pickApiKey(apiKey) {
  if (apiKey === undefined && typeof process !== 'undefined' && process.env && typeof process.env.CYAN_API_KEY === 'string') {
    return process.env.CYAN_API_KEY;
  }
  return apiKey;
}

/** Stable Idempotency-Key per order, so retries after a timeout reuse it. */
function idempotencyKeyForOrder(orderId) {
  return 'shohra-checkout-' + orderId;
}

/**
 * Validate a Cyan payment link URL for an exact link id.
 * The URL must be HTTPS on cyan.cash or a cyan.cash subdomain, path "/" plus
 * the exact id, no credentials and no custom port. The query is kept.
 */
function parsePaymentLinkUrl(rawUrl, linkId) {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > 2048) return null;
  if (typeof linkId !== 'string' || !LINK_ID_RE.test(linkId)) return null;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (_err) {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username !== '' || parsed.password !== '') return null;
  if (parsed.port !== '') return null;
  const host = parsed.hostname.toLowerCase();
  if (host !== CYAN_SANDBOX_ROOT && !host.endsWith('.' + CYAN_SANDBOX_ROOT)) return null;
  if (parsed.pathname !== '/' + linkId) return null;
  return parsed;
}

/** Validate the PaymentLink JSON shape and the expected sandbox price. */
function validatePaymentLink(link, expected) {
  if (!link || typeof link !== 'object' || Array.isArray(link)) return null;
  const id = link.id;
  const amount = link.amount;
  const currency = link.currency;
  const description = link.description;
  const customerName = link.customer_name;
  const status = link.status;
  const url = link.url;
  const createdAt = link.created_at;
  if (typeof id !== 'string' || !LINK_ID_RE.test(id)) return null;
  if (!Number.isInteger(amount) || amount !== expected.amount) return null;
  if (currency !== expected.currency) return null;
  if (description !== expected.description) return null;
  if (!(customerName === null || typeof customerName === 'string')) return null;
  if (typeof status !== 'string' || status.length === 0) return null;
  if (typeof createdAt !== 'string' || createdAt.length === 0) return null;
  if (!parsePaymentLinkUrl(url, id)) return null;
  return {
    id,
    amount,
    currency,
    description,
    customer_name: customerName,
    status,
    url,
    created_at: createdAt,
  };
}

function validateBinding(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
  const orderId = record.orderId;
  const linkId = record.linkId;
  const url = record.url;
  if (typeof orderId !== 'string' || !ORDER_ID_RE.test(orderId)) return null;
  if (typeof linkId !== 'string' || !LINK_ID_RE.test(linkId)) return null;
  if (!parsePaymentLinkUrl(url, linkId)) return null;
  return { orderId, linkId, url };
}

function requireStore(store) {
  if (
    !store ||
    typeof store.getOrderBinding !== 'function' ||
    typeof store.getLinkBinding !== 'function' ||
    typeof store.bindOrder !== 'function'
  ) {
    throw new CyanCheckoutError('NOT_CONFIGURED');
  }
}

async function getOrderBinding(store, orderId) {
  let record;
  try {
    record = await store.getOrderBinding(orderId);
  } catch (err) {
    if (err instanceof CyanCheckoutError) throw err;
    throw new CyanCheckoutError('UNAVAILABLE');
  }
  if (record === null || record === undefined) return null;
  const binding = validateBinding(record);
  if (!binding || binding.orderId !== orderId) throw new CyanCheckoutError('BINDING_INVALID');
  return binding;
}

async function getLinkBinding(store, linkId) {
  let record;
  try {
    record = await store.getLinkBinding(linkId);
  } catch (err) {
    if (err instanceof CyanCheckoutError) throw err;
    throw new CyanCheckoutError('UNAVAILABLE');
  }
  if (record === null || record === undefined) return null;
  const binding = validateBinding(record);
  if (!binding || binding.linkId !== linkId) throw new CyanCheckoutError('BINDING_INVALID');
  return binding;
}

async function saveOrderBinding(store, binding) {
  const valid = validateBinding(binding);
  if (!valid) throw new CyanCheckoutError('BINDING_INVALID');
  try {
    await store.bindOrder(valid);
  } catch (err) {
    if (err instanceof CyanCheckoutError) throw err;
    throw new CyanCheckoutError('UNAVAILABLE');
  }
}
/** Default transport: global fetch with manual redirect handling. */
async function defaultHttp(request) {
  if (typeof fetch !== 'function') throw new Error('fetch is not available');
  const res = await fetch(request.url, {
    method: request.method,
    headers: request.headers,
    body: request.body,
    redirect: 'manual',
    signal: request.signal,
  });
  let json = null;
  const text = await res.text();
  if (text) {
    try {
      json = JSON.parse(text);
    } catch (_err) {
      json = null;
    }
  }
  return { status: res.status, json };
}

function withTimeout(run, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const controller = new AbortController();
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      fn(value);
    };
    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        controller.abort();
      } catch (_err) {
        // ignore abort errors
      }
      reject(new CyanCheckoutError('TIMEOUT'));
    }, timeoutMs);
    Promise.resolve()
      .then(() => run(controller.signal))
      .then(
        (value) => settle(resolve, value),
        (err) => settle(reject, err instanceof CyanCheckoutError ? err : new CyanCheckoutError('UNAVAILABLE')),
      );
  });
}

async function cyanRequest(options) {
  const apiKey = options.apiKey;
  if (typeof apiKey !== 'string' || !API_KEY_RE.test(apiKey)) {
    throw new CyanCheckoutError('NOT_CONFIGURED');
  }
  const transport = typeof options.http === 'function' ? options.http : defaultHttp;
  const requested = Number(options.timeoutMs);
  const timeoutMs = Number.isFinite(requested) && requested > 0 ? Math.min(requested, MAX_TIMEOUT_MS) : DEFAULT_TIMEOUT_MS;
  const headers = {
    Accept: 'application/json',
    Authorization: 'Bearer ' + apiKey,
  };
  if (typeof options.idempotencyKey === 'string' && options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const request = {
    method: options.method,
    url: CYAN_SANDBOX_API + options.path,
    headers,
    body: options.body,
    signal: undefined,
  };
  let response;
  try {
    response = await withTimeout((signal) => {
      request.signal = signal;
      return transport({
        method: request.method,
        url: request.url,
        headers: Object.assign({}, headers),
        body: request.body,
        signal,
        timeoutMs,
        redirect: 'manual',
      });
    }, timeoutMs);
  } catch (err) {
    if (err instanceof CyanCheckoutError) throw err;
    throw new CyanCheckoutError('UNAVAILABLE');
  }
  if (!response || typeof response !== 'object' || !Number.isInteger(response.status)) {
    throw new CyanCheckoutError('UNAVAILABLE');
  }
  return response;
}

/**
 * Create or reuse the Cyan sandbox payment link bound to one order.
 *
 * The order store durably binds orderId -> { linkId, url }. A repeat call for a
 * bound order returns the stored link without a new POST. A link already bound
 * to another order is rejected. Only {"amount":4900,"description":"100 credits"}
 * is sent, with the stable per-order Idempotency-Key.
 */
async function createCheckoutLink(options) {
  const opts = options || {};
  const orderId = opts.orderId;
  if (typeof orderId !== 'string' || !ORDER_ID_RE.test(orderId)) {
    throw new CyanCheckoutError('INVALID_ORDER_ID');
  }
  requireStore(opts.store);
  const existing = await getOrderBinding(opts.store, orderId);
  if (existing) {
    return { link: { id: existing.linkId, url: existing.url }, reused: true };
  }
  const apiKey = pickApiKey(opts.apiKey);
  if (typeof apiKey !== 'string' || !API_KEY_RE.test(apiKey)) {
    throw new CyanCheckoutError('NOT_CONFIGURED');
  }
  const body = JSON.stringify({ amount: PAID_QUOTA.amount, description: PAID_QUOTA.description });
  const response = await cyanRequest({
    http: opts.http,
    method: 'POST',
    path: '/v1/payment-links',
    apiKey,
    idempotencyKey: idempotencyKeyForOrder(orderId),
    body,
    timeoutMs: opts.timeoutMs,
  });
  if (response.status === 401) throw new CyanCheckoutError('AUTH_FAILED');
  if (response.status === 403) throw new CyanCheckoutError('FORBIDDEN');
  if (response.status === 429) throw new CyanCheckoutError('RATE_LIMITED');
  if (response.status !== 200 && response.status !== 201) throw new CyanCheckoutError('UNAVAILABLE');
  const link = validatePaymentLink(response.json, PAID_QUOTA);
  if (!link) throw new CyanCheckoutError('LINK_INVALID');
  const linkOwner = await getLinkBinding(opts.store, link.id);
  if (linkOwner && linkOwner.orderId !== orderId) throw new CyanCheckoutError('LINK_CONFLICT');
  if (linkOwner && linkOwner.url !== link.url) throw new CyanCheckoutError('LINK_CONFLICT');
  const rebound = await getOrderBinding(opts.store, orderId);
  if (rebound) {
    if (rebound.linkId !== link.id || rebound.url !== link.url) throw new CyanCheckoutError('LINK_CONFLICT');
    return { link: { id: rebound.linkId, url: rebound.url }, reused: true };
  }
  await saveOrderBinding(opts.store, { orderId, linkId: link.id, url: link.url });
  return { link: { id: link.id, url: link.url }, reused: false };
}

/**
 * Read the bound sandbox payment link status for one order.
 *
 * GET /v1/payment-links/{id} is sent only when the order has a stored binding.
 * The returned link must match id, amount, description, currency and exact URL.
 * Only a matching "paid" link verifies the sandbox payment. Pending, processing,
 * canceled, unknown statuses and mismatches stay paused. No credits are granted
 * and the paused tool call is never resumed here.
 */
async function checkCheckoutLink(options) {
  const opts = options || {};
  const paused = (code, extra) => Object.assign(
    {
      state: 'paused',
      paused: true,
      verified: false,
      paid: false,
      grantCredits: false,
      resumeTool: false,
      code,
    },
    extra || {},
  );
  const orderId = opts.orderId;
  if (typeof orderId !== 'string' || !ORDER_ID_RE.test(orderId)) return paused('INVALID_ORDER_ID');
  let binding;
  try {
    requireStore(opts.store);
    binding = await getOrderBinding(opts.store, orderId);
  } catch (err) {
    return paused(err instanceof CyanCheckoutError ? err.code : 'UNAVAILABLE');
  }
  if (!binding) return paused('UNBOUND_ORDER');
  const apiKey = pickApiKey(opts.apiKey);
  if (typeof apiKey !== 'string' || !API_KEY_RE.test(apiKey)) return paused('NOT_CONFIGURED');
  let response;
  try {
    response = await cyanRequest({
      http: opts.http,
      method: 'GET',
      path: '/v1/payment-links/' + encodeURIComponent(binding.linkId),
      apiKey,
      timeoutMs: opts.timeoutMs,
    });
  } catch (err) {
    return paused(err instanceof CyanCheckoutError ? err.code : 'UNAVAILABLE');
  }
  if (response.status === 401) return paused('AUTH_FAILED');
  if (response.status === 403) return paused('FORBIDDEN');
  if (response.status === 429) return paused('RATE_LIMITED');
  if (response.status !== 200) return paused('UNAVAILABLE');
  const link = validatePaymentLink(response.json, PAID_QUOTA);
  if (!link) return paused('LINK_MISMATCH');
  if (link.id !== binding.linkId || link.url !== binding.url) return paused('LINK_MISMATCH');
  if (link.status === 'paid') {
    return {
      state: 'paid',
      paused: false,
      verified: true,
      paid: true,
      grantCredits: false,
      resumeTool: false,
      code: 'SANDBOX_PAYMENT_VERIFIED',
      linkId: binding.linkId,
      url: binding.url,
      observedStatus: 'paid',
    };
  }
  let code = 'UNKNOWN_STATUS';
  if (link.status === 'pending' || link.status === 'processing') code = 'AWAITING_PAYMENT';
  else if (link.status === 'canceled') code = 'CANCELED';
  return paused(code, { linkId: binding.linkId, observedStatus: link.status });
}

function pausedQuotaResponse(code, status) {
  return {
    status,
    paused: true,
    grantCredits: false,
    headers: { 'Content-Type': 'application/json' },
    body: {
      content: [
        {
          type: 'text',
          text: 'Paid quota checkout is not available for this request. No payment link was created.',
        },
      ],
      structuredContent: {
        paused: true,
        reason: code,
        credits_granted: false,
      },
    },
  };
}

function paidQuotaResult(link) {
  const text =
    'Payment required: 100 credits for $49.00 USD (Cyan sandbox test price, no real charges). ' +
    'Open this checkout link: ' + link.url + '. ' +
    'A sandbox payment only verifies payment and does not add credits by itself.';
  return {
    status: 402,
    paused: false,
    grantCredits: false,
    headers: { 'Content-Type': 'application/json' },
    body: {
      content: [{ type: 'text', text }],
      structuredContent: {
        link: { id: link.id, url: link.url },
        checkout_url: link.url,
        payment_link_id: link.id,
        amount: PAID_QUOTA.amount,
        currency: PAID_QUOTA.currency,
        price: PAID_QUOTA.priceDisplay,
        description: PAID_QUOTA.description,
        sandbox: true,
        credits_granted: false,
      },
    },
  };
}

/**
 * Paid-quota handler response for an MCP tool call.
 * Returns HTTP 402 with MCP text and structuredContent that carries the exact
 * link and the $49.00 USD sandbox test price. A free limit, or an upstream
 * 401, 403 or 429, returns no link.
 */
async function buildPaidQuotaResponse(options) {
  const opts = options || {};
  const isFree = opts.limit === 'free' || opts.limit === 0 || opts.free === true;
  if (isFree) return pausedQuotaResponse('FREE_LIMIT', 402);
  try {
    const created = await createCheckoutLink(opts);
    return paidQuotaResult(created.link);
  } catch (err) {
    const code = err instanceof CyanCheckoutError ? err.code : 'UNAVAILABLE';
    return pausedQuotaResponse(code, 503);
  }
}

/**
 * In-memory order store for the offline self-test and local examples only.
 * Production must use a durable store with unique constraints on order_id and
 * link_id, so each order stays bound to its own link id and exact URL.
 */
function createMemoryOrderStore() {
  const byOrder = new Map();
  const byLink = new Map();
  const copy = (record) => ({ orderId: record.orderId, linkId: record.linkId, url: record.url });
  return {
    async getOrderBinding(orderId) {
      const record = byOrder.get(orderId);
      return record ? copy(record) : null;
    },
    async getLinkBinding(linkId) {
      const record = byLink.get(linkId);
      return record ? copy(record) : null;
    },
    async bindOrder(binding) {
      const valid = validateBinding(binding);
      if (!valid) throw new CyanCheckoutError('BINDING_INVALID');
      const orderHit = byOrder.get(valid.orderId);
      if (orderHit && (orderHit.linkId !== valid.linkId || orderHit.url !== valid.url)) {
        throw new CyanCheckoutError('LINK_CONFLICT');
      }
      const linkHit = byLink.get(valid.linkId);
      if (linkHit && (linkHit.orderId !== valid.orderId || linkHit.url !== valid.url)) {
        throw new CyanCheckoutError('LINK_CONFLICT');
      }
      if (orderHit && linkHit) return;
      const record = copy(valid);
      byOrder.set(record.orderId, record);
      byLink.set(record.linkId, record);
    },
  };
}
async function runSelfTest() {
  const assert = require('node:assert/strict');
  const TEST_KEY = 'inert-self-test-key';
  const ORDER_1 = 'order_1';
  const LINK_1 = 'pl_lab_order_1';
  const URL_1 = 'https://pay.cyan.cash/pl_lab_order_1?payment_methods=card,bank';
  const fixtureLink = (overrides) => Object.assign(
    {
      id: LINK_1,
      amount: 4900,
      currency: 'USD',
      description: '100 credits',
      customer_name: 'Test Buyer',
      status: 'pending',
      url: URL_1,
      created_at: '2026-01-01T00:00:00.000Z',
    },
    overrides || {},
  );
  const createFakeHttp = (handler) => {
    const calls = [];
    const http = async (req) => {
      calls.push({
        method: req.method,
        url: req.url,
        headers: Object.assign({}, req.headers || {}),
        body: req.body,
      });
      return handler(req);
    };
    return { http, calls };
  };
  const rejectsWith = async (fn, code) => {
    await assert.rejects(fn, (err) => {
      assert.ok(err instanceof CyanCheckoutError, 'expected CyanCheckoutError');
      assert.strictEqual(err.code, code);
      assert.ok(!String(err.message).includes(TEST_KEY), 'error must not include the key');
      return true;
    });
  };
  let checks = 0;
  const ok = (value, msg) => {
    assert.ok(value, msg);
    checks += 1;
  };
  const eq = (actual, expected, msg) => {
    assert.strictEqual(actual, expected, msg);
    checks += 1;
  };
  const assertNoLink = (response, label) => {
    const serialized = JSON.stringify(response.body);
    ok(!serialized.includes('checkout_url'), label + ': no checkout_url');
    ok(!serialized.includes('payment_link_id'), label + ': no payment_link_id');
    ok(!serialized.includes('https://'), label + ': no url');
    ok(!serialized.includes('cyan.cash'), label + ': no cyan host');
    eq(response.body.structuredContent.link, undefined, label + ': no link field');
    eq(response.body.structuredContent.credits_granted, false, label + ': no credit grant');
  };

  // 1. URL validation rules.
  ok(parsePaymentLinkUrl(URL_1, LINK_1) !== null, 'accepts exact sandbox link URL with query');
  eq(parsePaymentLinkUrl('http://pay.cyan.cash/pl_lab_order_1', LINK_1), null, 'rejects http');
  eq(parsePaymentLinkUrl('https://pay.cyan.cash/pl_other', LINK_1), null, 'rejects wrong path');
  eq(parsePaymentLinkUrl('https://pay.cyan.cash:8443/pl_lab_order_1', LINK_1), null, 'rejects custom port');
  eq(parsePaymentLinkUrl('https://user:pass@pay.cyan.cash/pl_lab_order_1', LINK_1), null, 'rejects credentials');
  eq(parsePaymentLinkUrl('https://evil.example/pl_lab_order_1', LINK_1), null, 'rejects other host');
  eq(parsePaymentLinkUrl('https://evilcyan.cash/pl_lab_order_1', LINK_1), null, 'rejects lookalike host');

  // 2. Create sends the exact two-field request and binds the order.
  const store = createMemoryOrderStore();
  const fake = createFakeHttp((req) => {
    if (req.method === 'POST') return { status: 201, json: fixtureLink() };
    throw new Error('unexpected transport call ' + req.method);
  });
  const created = await createCheckoutLink({ orderId: ORDER_1, apiKey: TEST_KEY, store, http: fake.http });
  eq(created.reused, false, 'fresh create is not reused');
  eq(created.link.id, LINK_1, 'created link id');
  eq(created.link.url, URL_1, 'created link url keeps query');
  eq(fake.calls.length, 1, 'one POST only');
  const post = fake.calls[0];
  eq(post.method, 'POST', 'create uses POST');
  eq(post.url, 'https://sandbox.api.cyan.cash/v1/payment-links', 'create URL');
  eq(post.headers.Authorization, 'Bearer ' + TEST_KEY, 'bearer header');
  eq(post.headers['Content-Type'], 'application/json', 'json content type');
  eq(post.headers['Idempotency-Key'], idempotencyKeyForOrder(ORDER_1), 'stable order idempotency key');
  eq(post.body, '{"amount":4900,"description":"100 credits"}', 'exact two-field body');
  eq(JSON.stringify(Object.keys(JSON.parse(post.body))), '["amount","description"]', 'no order metadata');
  ok(!post.body.includes('order_1'), 'order id is not in the request body');
  const bound = await store.getOrderBinding(ORDER_1);
  eq(bound.linkId, LINK_1, 'order bound to link id');
  eq(bound.url, URL_1, 'order bound to exact url');
  const boundByLink = await store.getLinkBinding(LINK_1);
  eq(boundByLink.orderId, ORDER_1, 'link bound to order');

  // 3. Repeat create reuses the stored link with no new POST.
  const repeated = await createCheckoutLink({ orderId: ORDER_1, apiKey: TEST_KEY, store, http: fake.http });
  eq(repeated.reused, true, 'repeat create reuses link');
  eq(repeated.link.url, URL_1, 'repeat keeps exact url');
  eq(fake.calls.length, 1, 'no new POST after binding');

  // 4. Simulated timeout, then retry with the same body and Idempotency-Key.
  const timeoutStore = createMemoryOrderStore();
  const timeoutCalls = [];
  const hangingHttp = (req) => new Promise((resolve, reject) => {
    timeoutCalls.push({
      method: req.method,
      url: req.url,
      headers: Object.assign({}, req.headers),
      body: req.body,
    });
    if (req.signal) {
      req.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    }
  });
  await rejectsWith(
    () => createCheckoutLink({ orderId: 'order_timeout', apiKey: TEST_KEY, store: timeoutStore, http: hangingHttp, timeoutMs: 40 }),
    'TIMEOUT',
  );
  eq(timeoutCalls.length, 1, 'timeout path sent one POST');
  eq(await timeoutStore.getOrderBinding('order_timeout'), null, 'timeout leaves order unbound');
  const retryCalls = [];
  const retryHttp = async (req) => {
    retryCalls.push({
      method: req.method,
      url: req.url,
      headers: Object.assign({}, req.headers),
      body: req.body,
    });
    return { status: 201, json: fixtureLink({ id: 'pl_lab_order_2', url: 'https://pay.cyan.cash/pl_lab_order_2' }) };
  };
  const retried = await createCheckoutLink({ orderId: 'order_timeout', apiKey: TEST_KEY, store: timeoutStore, http: retryHttp });
  eq(retried.link.id, 'pl_lab_order_2', 'retry binds the returned link');
  eq(retryCalls.length, 1, 'retry sent one POST');
  eq(retryCalls[0].body, timeoutCalls[0].body, 'retry keeps the same body');
  eq(retryCalls[0].headers['Idempotency-Key'], timeoutCalls[0].headers['Idempotency-Key'], 'retry keeps the same Idempotency-Key');

  // 5. Reject a link already bound to another order.
  const conflictStore = createMemoryOrderStore();
  await conflictStore.bindOrder({ orderId: 'order_other', linkId: 'pl_other', url: 'https://pay.cyan.cash/pl_other' });
  const conflictFake = createFakeHttp(() => ({
    status: 201,
    json: fixtureLink({ id: 'pl_other', url: 'https://pay.cyan.cash/pl_other' }),
  }));
  await rejectsWith(
    () => createCheckoutLink({ orderId: 'order_2', apiKey: TEST_KEY, store: conflictStore, http: conflictFake.http }),
    'LINK_CONFLICT',
  );
  eq(await conflictStore.getOrderBinding('order_2'), null, 'conflict leaves new order unbound');
  eq((await conflictStore.getLinkBinding('pl_other')).orderId, 'order_other', 'existing link binding kept');

  // 6. Invalid link URLs from the API are rejected without binding.
  for (const badUrl of [
    'http://pay.cyan.cash/pl_lab_order_1?payment_methods=card,bank',
    'https://evil.example/pl_lab_order_1?payment_methods=card,bank',
    'https://pay.cyan.cash:8443/pl_lab_order_1?payment_methods=card,bank',
    'https://user:pass@pay.cyan.cash/pl_lab_order_1?payment_methods=card,bank',
    'https://pay.cyan.cash/pl_other?payment_methods=card,bank',
  ]) {
    const badStore = createMemoryOrderStore();
    const badFake = createFakeHttp(() => ({ status: 201, json: fixtureLink({ url: badUrl }) }));
    await rejectsWith(
      () => createCheckoutLink({ orderId: 'order_bad', apiKey: TEST_KEY, store: badStore, http: badFake.http }),
      'LINK_INVALID',
    );
    eq(await badStore.getOrderBinding('order_bad'), null, 'invalid link is not bound');
  }

  // 7. Missing key sends nothing.
  let noKeyCalls = 0;
  const noKeyHttp = async () => {
    noKeyCalls += 1;
    return { status: 201, json: fixtureLink() };
  };
  await rejectsWith(
    () => createCheckoutLink({ orderId: 'order_nokey', apiKey: '', store: createMemoryOrderStore(), http: noKeyHttp }),
    'NOT_CONFIGURED',
  );
  eq(noKeyCalls, 0, 'missing key makes no HTTP call');
  // 8. Paid quota 402 response carries the exact link, $49.00 USD and MCP output.
  const paidStore = createMemoryOrderStore();
  const PAID_URL = 'https://pay.cyan.cash/pl_lab_order_9?payment_methods=card,bank';
  let paidCalls = 0;
  const paidHttp = async () => {
    paidCalls += 1;
    return { status: 201, json: fixtureLink({ id: 'pl_lab_order_9', url: PAID_URL }) };
  };
  const quota = await buildPaidQuotaResponse({
    orderId: 'order_9',
    limit: 'paid',
    apiKey: TEST_KEY,
    store: paidStore,
    http: paidHttp,
  });
  eq(paidCalls, 1, 'paid quota creates one link');
  eq(quota.status, 402, 'paid quota returns HTTP 402');
  eq(quota.paused, false, 'paid quota is not paused');
  eq(quota.grantCredits, false, 'paid quota does not grant credits');
  eq(quota.body.structuredContent.checkout_url, PAID_URL, 'structuredContent has exact url');
  eq(quota.body.structuredContent.payment_link_id, 'pl_lab_order_9', 'structuredContent has link id');
  eq(quota.body.structuredContent.link.url, PAID_URL, 'structuredContent link url');
  eq(quota.body.structuredContent.amount, 4900, 'structuredContent amount');
  eq(quota.body.structuredContent.currency, 'USD', 'structuredContent currency');
  eq(quota.body.structuredContent.price, '$49.00 USD', 'structuredContent test price');
  eq(quota.body.structuredContent.credits_granted, false, 'structuredContent does not claim credits');
  eq(quota.body.content[0].type, 'text', 'MCP text content');
  ok(quota.body.content[0].text.includes(PAID_URL), 'MCP text has exact url');
  ok(quota.body.content[0].text.includes('$49.00 USD'), 'MCP text has $49.00 USD');
  const quotaRepeat = await buildPaidQuotaResponse({
    orderId: 'order_9',
    limit: 'paid',
    apiKey: TEST_KEY,
    store: paidStore,
    http: paidHttp,
  });
  eq(paidCalls, 1, 'repeat paid quota makes no new POST');
  eq(quotaRepeat.body.structuredContent.checkout_url, PAID_URL, 'repeat reuses stored link');

  // 9. Free limit returns no link and makes no HTTP call.
  let freeCalls = 0;
  const freeHttp = async () => {
    freeCalls += 1;
    return { status: 201, json: fixtureLink() };
  };
  const freeRes = await buildPaidQuotaResponse({
    orderId: 'order_free',
    limit: 'free',
    apiKey: TEST_KEY,
    store: createMemoryOrderStore(),
    http: freeHttp,
  });
  eq(freeCalls, 0, 'free limit makes no HTTP call');
  eq(freeRes.paused, true, 'free limit stays paused');
  assertNoLink(freeRes, 'free limit');

  // 10. Upstream 401, 403 and 429 return no link and leak nothing.
  for (const status of [401, 403, 429]) {
    const errStore = createMemoryOrderStore();
    const errFake = createFakeHttp(() => ({
      status,
      json: { error: 'upstream secret body', authorization: 'Bearer ' + TEST_KEY },
    }));
    const res = await buildPaidQuotaResponse({
      orderId: 'order_err_' + status,
      limit: 'paid',
      apiKey: TEST_KEY,
      store: errStore,
      http: errFake.http,
    });
    eq(res.paused, true, 'status ' + status + ' stays paused');
    eq(res.grantCredits, false, 'status ' + status + ' no credit grant');
    assertNoLink(res, 'status ' + status);
    ok(!JSON.stringify(res).includes(TEST_KEY), 'status ' + status + ' hides the key');
    ok(!JSON.stringify(res).includes('upstream secret body'), 'status ' + status + ' hides the body');
    eq(await errStore.getOrderBinding('order_err_' + status), null, 'status ' + status + ' binds nothing');
  }

  // 11. Status check: GET only for a bound order, no prefix duplication.
  const checkStore = createMemoryOrderStore();
  await checkStore.bindOrder({ orderId: ORDER_1, linkId: LINK_1, url: URL_1 });
  const checkStatuses = ['pending', 'processing', 'canceled', 'unknown_state'];
  for (const status of checkStatuses) {
    const fk = createFakeHttp(() => ({ status: 200, json: fixtureLink({ status }) }));
    const res = await checkCheckoutLink({ orderId: ORDER_1, apiKey: TEST_KEY, store: checkStore, http: fk.http });
    eq(fk.calls.length, 1, status + ': one GET');
    eq(fk.calls[0].method, 'GET', status + ': uses GET');
    eq(fk.calls[0].url, 'https://sandbox.api.cyan.cash/v1/payment-links/pl_lab_order_1', status + ': exact GET url without id prefix');
    ok(!fk.calls[0].url.includes('pl_pl_'), status + ': no id prefix duplication');
    eq(fk.calls[0].headers.Authorization, 'Bearer ' + TEST_KEY, status + ': bearer header');
    eq(fk.calls[0].headers['Idempotency-Key'], undefined, status + ': GET has no idempotency key');
    eq(fk.calls[0].body, undefined, status + ': GET has no body');
    eq(res.state, 'paused', status + ': stays paused');
    eq(res.paused, true, status + ': paused flag');
    eq(res.verified, false, status + ': not verified');
    eq(res.paid, false, status + ': not paid');
    eq(res.grantCredits, false, status + ': no credit grant');
    eq(res.resumeTool, false, status + ': no tool resume');
  }
  const canceledFake = createFakeHttp(() => ({ status: 200, json: fixtureLink({ status: 'canceled' }) }));
  const canceledRes = await checkCheckoutLink({ orderId: ORDER_1, apiKey: TEST_KEY, store: checkStore, http: canceledFake.http });
  eq(canceledRes.paused, true, 'canceled payment stays paused');
  eq(canceledRes.verified, false, 'canceled payment not verified');

  // 12. Mismatched id, amount, description, currency or URL stay paused.
  const mismatches = [
    { id: 'pl_other' },
    { id: 'pl_other', url: 'https://pay.cyan.cash/pl_other' },
    { amount: 4800 },
    { amount: 4901 },
    { description: '90 credits' },
    { currency: 'EUR' },
    { url: 'https://pay.cyan.cash/pl_lab_order_1' },
    { url: 'https://pay.cyan.cash/pl_lab_order_1?payment_methods=card' },
    { url: 'https://pay.cyan.cash/pl_other?payment_methods=card,bank' },
  ];
  for (const mismatch of mismatches) {
    const fk = createFakeHttp(() => ({ status: 200, json: fixtureLink(Object.assign({ status: 'paid' }, mismatch)) }));
    const res = await checkCheckoutLink({ orderId: ORDER_1, apiKey: TEST_KEY, store: checkStore, http: fk.http });
    eq(res.state, 'paused', 'mismatch stays paused: ' + JSON.stringify(mismatch));
    eq(res.verified, false, 'mismatch not verified: ' + JSON.stringify(mismatch));
    eq(res.paid, false, 'mismatch not paid: ' + JSON.stringify(mismatch));
    eq(res.grantCredits, false, 'mismatch no credit grant: ' + JSON.stringify(mismatch));
  }
  // 13. Matching paid link verifies the sandbox payment only.
  const paidCheckFake = createFakeHttp((req) => {
    if (req.method !== 'GET') throw new Error('check must not POST');
    return { status: 200, json: fixtureLink({ status: 'paid' }) };
  });
  const verified = await checkCheckoutLink({ orderId: ORDER_1, apiKey: TEST_KEY, store: checkStore, http: paidCheckFake.http });
  eq(paidCheckFake.calls.length, 1, 'paid check made one GET');
  eq(paidCheckFake.calls[0].method, 'GET', 'paid check used GET only');
  eq(verified.state, 'paid', 'matching paid state');
  eq(verified.paused, false, 'matching paid is not paused');
  eq(verified.verified, true, 'matching paid is verified');
  eq(verified.paid, true, 'matching paid flag');
  eq(verified.grantCredits, false, 'matching paid grants no credits');
  eq(verified.resumeTool, false, 'matching paid resumes no tool');
  eq(verified.url, URL_1, 'matching paid returns exact bound url');

  // 14. Unbound order sends no GET and stays paused.
  const unboundFake = createFakeHttp(() => {
    throw new Error('no GET expected for an unbound order');
  });
  const unbound = await checkCheckoutLink({ orderId: 'order_unbound', apiKey: TEST_KEY, store: checkStore, http: unboundFake.http });
  eq(unboundFake.calls.length, 0, 'unbound order makes no GET');
  eq(unbound.paused, true, 'unbound order stays paused');
  eq(unbound.verified, false, 'unbound order not verified');

  // 15. Check failures stay paused and leak nothing.
  for (const status of [401, 403, 429]) {
    const fk = createFakeHttp(() => ({ status, json: { detail: 'upstream secret body' } }));
    const res = await checkCheckoutLink({ orderId: ORDER_1, apiKey: TEST_KEY, store: checkStore, http: fk.http });
    eq(res.paused, true, 'check status ' + status + ' stays paused');
    eq(res.verified, false, 'check status ' + status + ' not verified');
    eq(res.grantCredits, false, 'check status ' + status + ' no credit grant');
    ok(!JSON.stringify(res).includes('upstream secret body'), 'check status ' + status + ' hides the body');
    ok(!JSON.stringify(res).includes(TEST_KEY), 'check status ' + status + ' hides the key');
  }
  const timeoutCheckFake = createFakeHttp(() => new Promise(() => {}));
  const timeoutCheck = await checkCheckoutLink({
    orderId: ORDER_1,
    apiKey: TEST_KEY,
    store: checkStore,
    http: timeoutCheckFake.http,
    timeoutMs: 40,
  });
  eq(timeoutCheck.paused, true, 'check timeout stays paused');
  eq(timeoutCheck.code, 'TIMEOUT', 'check timeout code');

  // 16. Stored binding unchanged after all checks.
  const finalBinding = await checkStore.getOrderBinding(ORDER_1);
  eq(finalBinding.linkId, LINK_1, 'binding id unchanged');
  eq(finalBinding.url, URL_1, 'binding url unchanged');

  console.log('cyan_checkout self-test passed (' + checks + ' assertions, offline, no key, no network)');
}

module.exports = {
  PAID_QUOTA,
  CyanCheckoutError,
  createCheckoutLink,
  buildPaidQuotaResponse,
  checkCheckoutLink,
  createMemoryOrderStore,
  parsePaymentLinkUrl,
  validatePaymentLink,
  idempotencyKeyForOrder,
};

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.includes('--self-test')) {
    runSelfTest()
      .then(() => {
        process.exit(0);
      })
      .catch((err) => {
        console.error('cyan_checkout self-test failed:');
        console.error(err && err.message ? err.message : String(err));
        process.exit(1);
      });
  } else {
    console.error('Usage: node cyan_checkout.cjs --self-test');
    process.exit(1);
  }
}