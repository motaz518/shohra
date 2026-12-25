import { describe, expect, it } from 'vitest';
import supertest from 'supertest';
import { bearer, login, makeApp } from './helpers';

describe('public support contact', () => {
  it('creates a tracked ticket for the support team', async () => {
    const app = makeApp();
    const res = await supertest(app.app)
      .post('/api/support/contact')
      .send({ name: 'Nora', email: 'nora@example.com', topic: 'billing', subject: 'Wallet top-up', message: 'My wallet top-up did not arrive.' });
    expect(res.status).toBe(201);
    expect(res.body.ticketId).toMatch(/^tkt_/);

    const token = await login(app, 'admin@shohra.app');
    const tickets = await supertest(app.app).get('/api/admin/tickets').set(bearer(token));
    expect(tickets.status).toBe(200);
    const ticket = tickets.body.tickets.find((t: { id: string }) => t.id === res.body.ticketId);
    expect(ticket).toBeTruthy();
    expect(ticket.type).toBe('billing');
    expect(ticket.priority).toBe('high');
    expect(ticket.status).toBe('open');
    expect(ticket.body).toContain('nora@example.com');
  });

  it('rejects invalid input without creating a ticket', async () => {
    const app = makeApp();
    const before = app.store.tickets.length;
    const badEmail = await supertest(app.app).post('/api/support/contact').send({ name: 'Nora', email: 'not-an-email', message: 'A long enough message.' });
    expect(badEmail.status).toBe(400);
    expect(badEmail.body.error).toBe('EMAIL_INVALID');
    const shortMessage = await supertest(app.app).post('/api/support/contact').send({ name: 'Nora', email: 'nora@example.com', message: 'hi' });
    expect(shortMessage.status).toBe(400);
    expect(shortMessage.body.error).toBe('MESSAGE_TOO_SHORT');
    expect(app.store.tickets.length).toBe(before);
  });

  it('sends security headers on API responses', async () => {
    const app = makeApp();
    const res = await supertest(app.app).get('/api/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['strict-transport-security']).toContain('max-age=31536000');
  });
});
