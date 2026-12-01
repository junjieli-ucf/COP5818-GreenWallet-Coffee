-- Fictional sample data. Nothing here describes a real person, address, business, or program record.
-- Starting totals: 500 GC issued, 300 GC redeemed, 200 GC outstanding (all from Demo Resident 02).

INSERT INTO programs (id, name, description, issue_credits) VALUES
  ('energy-savings', 'Energy Savings Program',
   'A fictional program that rewards one verified home energy upgrade.', 500);

INSERT INTO residents (id, display_name, demo_address) VALUES
  ('demo-001', 'Demo Resident 01', '101 Sample Garden Way, Orlando, FL'),
  ('demo-002', 'Demo Resident 02', '102 Sample Garden Way, Orlando, FL'),
  ('demo-003', 'Demo Resident 03', '103 Sample Garden Way, Orlando, FL'),
  ('demo-004', 'Demo Resident 04', '104 Sample Garden Way, Orlando, FL');

-- Resident 01: approved, installation not yet confirmed (used for the main workflow).
-- Resident 02: fully verified; credits already issued and partly redeemed.
-- Resident 03: submitted only. Resident 04: not enrolled.
INSERT INTO enrollments (id, resident_id, program_id, upgrade_type, service_zip, submitted_at) VALUES
  (1, 'demo-001', 'energy-savings', 'smart-thermostat',       '32801', '2026-11-02T14:00:00Z'),
  (2, 'demo-002', 'energy-savings', 'attic-insulation',       '32803', '2026-11-03T15:30:00Z'),
  (3, 'demo-003', 'energy-savings', 'heat-pump-water-heater', '32806', '2026-11-05T17:45:00Z');

INSERT INTO verification_records
  (enrollment_id, source_event_id, application_approved, installation_confirmed, updated_at) VALUES
  (1, 'demo-installation-0001', 1, 0, '2026-11-04T16:00:00Z'),
  (2, 'demo-installation-0002', 1, 1, '2026-11-06T13:00:00Z'),
  (3, 'demo-installation-0003', 0, 0, '2026-11-05T17:45:00Z');

INSERT INTO reward_offers (id, title, partner_name, description, cost_gc) VALUES
  ('coffee-300', 'Free coffee',             'Demo Green Café',     'One regular coffee at a fictional partner café.',       300),
  ('cup-200',    'Reusable cup',            'Demo Green Café',     'One reusable travel cup from a fictional partner café.', 200),
  ('bike-650',   'Bike care workshop pass', 'Demo Cycle Workshop', 'One seat in a fictional bicycle maintenance workshop.',  650);

INSERT INTO redemptions (id, resident_id, offer_id, cost_gc, created_at) VALUES
  (1, 'demo-002', 'coffee-300', 300, '2026-11-08T18:20:00Z');

INSERT INTO ledger_transactions
  (id, resident_id, kind, signed_amount, source_event_id, redemption_id, description, created_at) VALUES
  (1, 'demo-002', 'ISSUE',   500, 'demo-installation-0002', NULL, 'Verified installation: Attic insulation', '2026-11-06T13:05:00Z'),
  (2, 'demo-002', 'REDEEM', -300, NULL,                     1,    'Reward redeemed: Free coffee',            '2026-11-08T18:20:00Z');
