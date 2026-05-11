create table if not exists factory_orders (
  id uuid primary key default gen_random_uuid(),
  row_number integer not null,
  order_date date not null,
  customer_code text not null,
  item_name text not null,
  quantity_required numeric not null default 0,
  quantity_produced numeric not null default 0,
  quantity_remaining numeric not null default 0,
  available_on_ground numeric null,
  status text not null default 'open',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists production_schedules (
  id uuid primary key default gen_random_uuid(),
  schedule_date date not null default current_date,
  title text not null,
  notes text null,
  created_at timestamptz not null default now()
);

create table if not exists production_schedule_items (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid not null references production_schedules(id) on delete cascade,
  factory_order_id uuid references factory_orders(id) on delete set null,
  row_number integer not null,
  sequence_number integer not null,
  warning_type text null,
  warning_message text null,
  created_at timestamptz not null default now()
);
