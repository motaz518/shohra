-- Baseline feature flags (toggled at runtime from the admin console).
INSERT INTO feature_flags (key, name, description, category, kill_switch, enabled) VALUES
  ('card_checkout',   'Card checkout',          'Accept card payments for subscriptions, PPV and top-ups.', 'payments', TRUE, TRUE),
  ('crypto_payments', 'Crypto payments',        'Create multi-network crypto invoices and accept confirmations.', 'payments', TRUE, TRUE),
  ('ppv_unlocks',     'PPV unlocks',            'Allow pay-per-view unlocks of gated media.', 'payments', TRUE, TRUE),
  ('creator_payouts', 'Creator payouts',        'Release payouts and build payout batches.', 'finance', TRUE, TRUE),
  ('dms',             'Direct messages',        'Creator <-> subscriber direct messages.', 'product', TRUE, TRUE),
  ('live_streaming',  'Live streaming',         'Start live rooms, WHIP ingest and live chat.', 'product', TRUE, TRUE),
  ('signups',         'New signups',            'Allow new accounts to register.', 'growth', FALSE, TRUE)
ON CONFLICT (key) DO NOTHING;
