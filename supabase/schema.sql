-- Medical Center System — Supabase / PostgreSQL schema
-- Project ref: ajusuqkikkqgczqqjepn
-- Project URL: https://ajusuqkikkqgczqqjepn.supabase.co
-- Generated from the Django models in backend/apps/*/models.py.
-- 41 entities; table names are the API endpoints with '-' replaced by '_'
-- (for example chart-accounts -> chart_accounts). Column names match the
-- Django model / API / frontend field names exactly (FK columns keep the
-- field name, e.g. parent, account, "user", "group").
-- Run this whole file once in the Supabase SQL Editor. It is idempotent
-- for tables/seeds (create if not exists / on conflict do nothing).
--
-- SECURITY (development only): RLS is enabled with permissive anon
-- policies so the frontend can work with VITE_SUPABASE_ANON_KEY before
-- login/permissions are wired to Supabase Auth. Anyone with the anon key
-- can read/write these tables. Tighten policies before real patient data.

begin;

create extension if not exists pgcrypto;
create sequence if not exists public.medical_code_seq;

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- Coded.code auto-generation, mirroring apps.common.Coded.save():
-- customers / insurance companies take the code of their GL account.
create or replace function public.set_entity_code()
returns trigger language plpgsql as $$
declare account_id bigint; account_code text;
begin
  if coalesce(current_setting('medical.seed', true), '') = 'on' then return new; end if;
  if tg_table_name in ('customers', 'insurance_companies') then
    account_id := nullif(to_jsonb(new) ->> 'account', '')::bigint;
    if account_id is not null then
      select code into account_code from public.chart_accounts where id = account_id;
      new.code := account_code;
    end if;
  elsif tg_op = 'INSERT' then
    -- Always auto-generate on insert (manual codes are ignored), except
    -- fiscal year whose code is its year name and seeded rows with codes
    -- already present in this file are handled by on-conflict seeds.
    if tg_table_name = 'fiscal_years' and coalesce(btrim(to_jsonb(new) ->> 'name'), '') <> '' then
      new.code := btrim(to_jsonb(new) ->> 'name');
    elsif new.code is null or btrim(new.code) = '' or new.code !~ '^[A-Z]{2,5}-[0-9]+$' then
      new.code := upper(substr(replace(tg_table_name, '_', ''), 1, 3))
                  || '-' || lpad(nextval('public.medical_code_seq')::text, 4, '0');
    end if;
  else
    new.code := old.code;  -- codes are read-only after creation
  end if;
  return new;
end;
$$;

create or replace function public.set_chart_level()
returns trigger language plpgsql as $$
declare parent_row public.chart_accounts%rowtype; width int; max_suffix int;
begin
  if coalesce(current_setting('medical.seed', true), '') = 'on' then return new; end if;
  if new.parent is null then
    new.level := 1;
    if tg_op = 'INSERT' and (new.code is null or btrim(new.code) = '') then
      select coalesce(max(code::int), 0) + 1 into max_suffix
        from public.chart_accounts where parent is null and code ~ '^[0-9]+$';
      new.code := max_suffix::text;
    end if;
  else
    select * into parent_row from public.chart_accounts where id = new.parent;
    if parent_row.level >= 6 then
      raise exception 'لا يمكن الإضافة تحت حساب من المستوى السادس — هو آخر مستوى';
    end if;
    new.level := parent_row.level + 1;
    if tg_op = 'INSERT' and (new.code is null or btrim(new.code) = ''
        or new.code not like parent_row.code || '%') then
      width := case new.level when 2 then 1 when 3 then 1 when 4 then 2
                              when 5 then 2 when 6 then 3 else 2 end;
      select coalesce(max(substring(code from length(parent_row.code) + 1)::int), 0)
        into max_suffix from public.chart_accounts
        where parent = new.parent
          and substring(code from length(parent_row.code) + 1) ~ '^[0-9]+$';
      new.code := parent_row.code || lpad((max_suffix + 1)::text, width, '0');
    end if;
  end if;
  if tg_op = 'UPDATE' then new.code := old.code; end if;
  return new;
end;
$$;

create or replace function public.set_auto_numbers()
returns trigger language plpgsql as $$
begin
  if tg_table_name in ('items', 'lab_tests', 'medicines') then
    if tg_op = 'INSERT' and (new.barcode is null or btrim(new.barcode) = '') then
      new.barcode := 'BC-' || lpad(nextval('public.medical_code_seq')::text, 4, '0');
    elsif tg_op = 'UPDATE' then new.barcode := old.barcode; end if;
  elsif tg_table_name = 'lab_request_items' then
    select barcode into new.barcode from public.lab_tests where id = new.test;
  elsif tg_table_name = 'pharmacy_invoice_items' then
    select barcode into new.barcode from public.medicines where id = new.medicine;
  elsif tg_table_name = 'purchase_invoices' then
    new.invoice_no := new.code;
  elsif tg_table_name = 'journal_entries' then
    new.reference := new.code;
  elsif tg_table_name = 'permissions' then
    new.program_name := lower(replace(new.code, '-', '_'));
  elsif tg_table_name = 'bookings' and tg_op = 'INSERT' then
    select count(*) + 1 into new.entry_number from public.bookings
      where booking_date = new.booking_date;
  end if;
  return new;
end;
$$;

create or replace function public.validate_balance_level6()
returns trigger language plpgsql as $$
declare account_level int;
begin
  select level into account_level from public.chart_accounts where id = new.account;
  if account_level is distinct from 6 then
    raise exception 'الأرصدة تُدخل فقط على حسابات المستوى السادس (الحسابات الفرعية الأخيرة)';
  end if;
  return new;
end;
$$;

create or replace function public.set_net_amount()
returns trigger language plpgsql as $$
begin
  new.net_amount := greatest(coalesce((to_jsonb(new) ->> 'amount')::numeric,
                               (to_jsonb(new) ->> 'total_amount')::numeric, 0)
                      - coalesce(new.discount, 0)
                      + coalesce((to_jsonb(new) ->> 'tax')::numeric, 0), 0);
  return new;
end;
$$;

create or replace function public.set_radiology_remaining()
returns trigger language plpgsql as $$
begin
  new.net_amount := greatest(coalesce(new.price,0) - coalesce(new.discount,0), 0);
  new.remaining_amount := greatest(new.net_amount - coalesce(new.paid_amount,0), 0);
  return new;
end;
$$;


-- users: Django auth user (API serializer fields). password is kept for
-- field parity only; the frontend never sends or selects it. Use Supabase
-- Auth for real logins, never store plaintext passwords here.
create table if not exists public.users (
  id bigint generated by default as identity primary key,
  username varchar(150) not null unique,
  first_name varchar(150) not null default '',
  last_name varchar(150) not null default '',
  email varchar(254) not null default '',
  password varchar(128) not null default '',
  is_active boolean not null default true,
  is_staff boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);


-- chart-accounts (accounting.ChartAccount)
create table if not exists public.chart_accounts (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  name varchar(255) not null,
  parent bigint references public.chart_accounts(id) on delete restrict,
  level integer default 1 not null,
  nature varchar(10) default 'مدين' not null,
  is_active boolean default true not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chart_accounts_check_1 check (level >= 0),
  constraint chart_accounts_check_2 check (nature in ('مدين', 'دائن'))
);

-- currencies (accounting.Currency)
create table if not exists public.currencies (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  name_ar varchar(100) not null,
  name_en varchar(100) default '' not null,
  exchange_rate numeric(18,6) default 1 not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- fiscal-years (accounting.FiscalYear)
create table if not exists public.fiscal_years (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  name varchar(50) not null,
  start_date date not null,
  end_date date not null,
  is_closed boolean default false not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- account-balances (accounting.AccountBalance)
create table if not exists public.account_balances (
  id bigint generated by default as identity primary key,
  account bigint not null references public.chart_accounts(id) on delete restrict,
  fiscal_year bigint not null references public.fiscal_years(id) on delete restrict,
  currency bigint not null references public.currencies(id) on delete restrict,
  debit numeric(18,2) default 0 not null,
  credit numeric(18,2) default 0 not null,
  note varchar(255) default '' not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint unique_balance_account_year_currency unique (account, fiscal_year, currency),
  constraint account_balances_check_1 check (debit >= 0),
  constraint account_balances_check_2 check (credit >= 0),
  constraint account_balances_check_3 check (not (debit > 0 and credit > 0))
);

-- journal-entries (accounting.JournalEntry)
create table if not exists public.journal_entries (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  entry_date date not null,
  description text default '' not null,
  reference varchar(100) default '' not null,
  currency bigint references public.currencies(id) on delete restrict,
  source_type varchar(50) default 'يدوي' not null,
  source_id bigint,
  is_posted boolean default false not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- journal-lines (accounting.JournalLine)
create table if not exists public.journal_lines (
  id bigint generated by default as identity primary key,
  entry bigint not null references public.journal_entries(id) on delete cascade,
  account bigint not null references public.chart_accounts(id) on delete restrict,
  debit numeric(18,2) default 0 not null,
  credit numeric(18,2) default 0 not null,
  note varchar(255) default '' not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint journal_lines_check_1 check (debit >= 0),
  constraint journal_lines_check_2 check (credit >= 0),
  constraint journal_lines_check_3 check (not (debit > 0 and credit > 0))
);

-- payment-methods (accounting.PaymentMethod)
create table if not exists public.payment_methods (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  name varchar(150) not null,
  method_type varchar(20) default 'صندوق' not null,
  account bigint references public.chart_accounts(id) on delete restrict,
  "user" bigint references public.users(id) on delete restrict,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payment_methods_check_1 check (method_type in ('صندوق', 'محفظة', 'بنك'))
);

-- customers (accounting.Customer)
create table if not exists public.customers (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  name_ar varchar(255) not null,
  name_en varchar(255) default '' not null,
  commercial_name varchar(255) default '' not null,
  phone varchar(40) default '' not null,
  email varchar(254) default '' not null,
  address text default '' not null,
  account bigint not null unique references public.chart_accounts(id) on delete restrict,
  credit_allowance_rate numeric(5,2) default 0 not null,
  credit_limit numeric(18,2) default 0 not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customers_check_1 check (credit_allowance_rate >= 0 and credit_allowance_rate <= 100),
  constraint customers_check_2 check (credit_limit >= 0)
);

-- insurance-companies (accounting.InsuranceCompany)
create table if not exists public.insurance_companies (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  name_ar varchar(255) not null,
  name_en varchar(255) default '' not null,
  commercial_name varchar(255) default '' not null,
  phone varchar(40) default '' not null,
  email varchar(254) default '' not null,
  address text default '' not null,
  account bigint not null unique references public.chart_accounts(id) on delete restrict,
  interest_rate numeric(5,2) default 0 not null,
  credit_allowance_rate numeric(5,2) default 0 not null,
  credit_limit numeric(18,2) default 0 not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint insurance_companies_check_1 check (interest_rate >= 0 and interest_rate <= 100),
  constraint insurance_companies_check_2 check (credit_allowance_rate >= 0 and credit_allowance_rate <= 100),
  constraint insurance_companies_check_3 check (credit_limit >= 0)
);

-- insurance-groups (accounting.InsuranceGroup)
create table if not exists public.insurance_groups (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  company bigint not null references public.insurance_companies(id) on delete cascade,
  name varchar(255) not null,
  credit_allowance_rate numeric(5,2) default 0 not null,
  credit_limit numeric(18,2) default 0 not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint insurance_groups_check_1 check (credit_allowance_rate >= 0 and credit_allowance_rate <= 100),
  constraint insurance_groups_check_2 check (credit_limit >= 0)
);

-- insured-persons (accounting.InsuredPerson)
create table if not exists public.insured_persons (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  "group" bigint not null references public.insurance_groups(id) on delete cascade,
  name varchar(255) not null,
  account bigint references public.chart_accounts(id) on delete restrict,
  insurance_rate numeric(5,2) default 0 not null,
  company_rate numeric(5,2) default 0 not null,
  relation varchar(20) default 'موظف' not null,
  credit_allowance_rate numeric(5,2) default 0 not null,
  credit_limit numeric(18,2) default 0 not null,
  phone varchar(40) default '' not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint insured_persons_check_1 check (insurance_rate >= 0 and insurance_rate <= 100),
  constraint insured_persons_check_2 check (company_rate >= 0 and company_rate <= 100),
  constraint insured_persons_check_3 check (relation in ('موظف', 'زوجة', 'ابن', 'ابنة', 'أب', 'أم', 'أخرى')),
  constraint insured_persons_check_4 check (credit_allowance_rate >= 0 and credit_allowance_rate <= 100),
  constraint insured_persons_check_5 check (credit_limit >= 0)
);

-- suppliers (accounting.Supplier)
create table if not exists public.suppliers (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  name_ar varchar(255) not null,
  name_en varchar(255) default '' not null,
  commercial_name varchar(255) default '' not null,
  phone varchar(40) default '' not null,
  email varchar(254) default '' not null,
  address text default '' not null,
  account bigint references public.chart_accounts(id) on delete restrict,
  credit_allowance_rate numeric(5,2) default 0 not null,
  credit_limit numeric(18,2) default 0 not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint suppliers_check_1 check (credit_allowance_rate >= 0 and credit_allowance_rate <= 100),
  constraint suppliers_check_2 check (credit_limit >= 0)
);

-- branches (accounting.Branch)
create table if not exists public.branches (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  name varchar(255) not null,
  address text default '' not null,
  phone varchar(40) default '' not null,
  account bigint references public.chart_accounts(id) on delete restrict,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- warehouses (accounting.Warehouse)
create table if not exists public.warehouses (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  branch bigint not null references public.branches(id) on delete cascade,
  name varchar(255) not null,
  warehouse_type varchar(20) default 'عام' not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint warehouses_check_1 check (warehouse_type in ('العيادة', 'الصيدلية', 'المختبر', 'الأشعة', 'عام'))
);

-- items (accounting.Item)
create table if not exists public.items (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  barcode varchar(60) unique,
  name_ar varchar(255) not null,
  name_en varchar(255) default '' not null,
  category varchar(80) default '' not null,
  smallest_unit varchar(50) default 'حبة' not null,
  unit_name varchar(50) default 'علبة' not null,
  unit_contains integer default 1 not null,
  purchase_price numeric(18,2) default 0 not null,
  sale_price numeric(18,2) default 0 not null,
  quantity numeric(18,2) default 0 not null,
  warehouse bigint references public.warehouses(id) on delete restrict,
  supplier bigint references public.suppliers(id) on delete restrict,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint items_check_1 check (unit_contains >= 0),
  constraint items_check_2 check (purchase_price >= 0),
  constraint items_check_3 check (sale_price >= 0),
  constraint items_check_4 check (quantity >= 0)
);

-- purchase-invoices (accounting.PurchaseInvoice)
create table if not exists public.purchase_invoices (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  invoice_no varchar(60) default '' not null,
  invoice_date date not null,
  payment_type varchar(10) default 'نقدًا' not null,
  payment_method bigint references public.payment_methods(id) on delete restrict,
  supplier bigint not null references public.suppliers(id) on delete restrict,
  branch bigint references public.branches(id) on delete restrict,
  warehouse bigint references public.warehouses(id) on delete restrict,
  currency bigint references public.currencies(id) on delete restrict,
  discount numeric(18,2) default 0 not null,
  tax numeric(18,2) default 0 not null,
  total_amount numeric(18,2) default 0 not null,
  notes text default '' not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint purchase_invoices_check_1 check (payment_type in ('نقدًا', 'آجل')),
  constraint purchase_invoices_check_2 check (discount >= 0),
  constraint purchase_invoices_check_3 check (tax >= 0),
  constraint purchase_invoices_check_4 check (total_amount >= 0)
);

-- purchase-invoice-items (accounting.PurchaseInvoiceItem)
create table if not exists public.purchase_invoice_items (
  id bigint generated by default as identity primary key,
  invoice bigint not null references public.purchase_invoices(id) on delete cascade,
  item bigint not null references public.items(id) on delete restrict,
  quantity numeric(18,2) default 0 not null,
  purchase_price numeric(18,2) default 0 not null,
  sale_price numeric(18,2) default 0 not null,
  tax numeric(18,2) default 0 not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint purchase_invoice_items_check_1 check (quantity >= 0),
  constraint purchase_invoice_items_check_2 check (purchase_price >= 0),
  constraint purchase_invoice_items_check_3 check (sale_price >= 0),
  constraint purchase_invoice_items_check_4 check (tax >= 0)
);

-- permissions (access.AppPermission)
create table if not exists public.permissions (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  name varchar(200) not null,
  program_name varchar(100) default '' not null,
  interface_name varchar(150) default '' not null,
  parent bigint references public.permissions(id) on delete restrict,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- user-permissions (access.UserPermission)
create table if not exists public.user_permissions (
  id bigint generated by default as identity primary key,
  "user" bigint not null references public.users(id) on delete restrict,
  permission bigint not null references public.permissions(id) on delete restrict,
  can_view boolean default true not null,
  can_add boolean default false not null,
  can_edit boolean default false not null,
  can_delete boolean default false not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint unique_user_permission unique ("user", permission)
);

-- clinics (clinic.Clinic)
create table if not exists public.clinics (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  name_ar varchar(255) not null,
  name_en varchar(255) default '' not null,
  price numeric(18,2) default 0 not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint clinics_check_1 check (price >= 0)
);

-- doctors (clinic.Doctor)
create table if not exists public.doctors (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  name_ar varchar(255) not null,
  name_en varchar(255) default '' not null,
  birth_date date,
  phone varchar(40) default '' not null,
  gender varchar(10) default '' not null,
  nationality varchar(100) default '' not null,
  country varchar(100) default '' not null,
  address text default '' not null,
  specialty varchar(150) default '' not null,
  email varchar(254) default '' not null,
  qualification varchar(200) default '' not null,
  experience_years integer default 0 not null,
  clinic bigint references public.clinics(id) on delete restrict,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint doctors_check_1 check (gender in ('ذكر', 'أنثى', '')),
  constraint doctors_check_2 check (experience_years >= 0)
);

-- patients (clinic.Patient)
create table if not exists public.patients (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  name_ar varchar(255) not null,
  name_en varchar(255) default '' not null,
  birth_date date,
  address text default '' not null,
  phone varchar(40) default '' not null,
  blood_type varchar(10) default '' not null,
  height numeric(5,2),
  weight numeric(5,2),
  health_status text default '' not null,
  emergency_phone varchar(40) default '' not null,
  emergency_relation varchar(60) default '' not null,
  email varchar(254) default '' not null,
  patient_type varchar(10) default 'فردي' not null,
  customer bigint references public.customers(id) on delete restrict,
  insured_person bigint references public.insured_persons(id) on delete restrict,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint patients_check_1 check (patient_type in ('فردي', 'عميل', 'تأمين'))
);

-- bookings (clinic.Booking)
create table if not exists public.bookings (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  booking_date date not null,
  booking_time time,
  clinic bigint references public.clinics(id) on delete restrict,
  doctor bigint references public.doctors(id) on delete restrict,
  patient bigint not null references public.patients(id) on delete restrict,
  customer bigint references public.customers(id) on delete restrict,
  insurance_company bigint references public.insurance_companies(id) on delete restrict,
  payment_method bigint references public.payment_methods(id) on delete restrict,
  payment_type varchar(10) default 'نقدًا' not null,
  entry_number integer default 1 not null,
  amount numeric(18,2) default 0 not null,
  discount numeric(18,2) default 0 not null,
  insurance_pay_rate numeric(5,2) default 0 not null,
  net_amount numeric(18,2) default 0 not null,
  status varchar(20) default 'حجز' not null,
  initial_diagnosis text default '' not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bookings_check_1 check (payment_type in ('نقدًا', 'آجل', 'تأمين')),
  constraint bookings_check_2 check (entry_number >= 0),
  constraint bookings_check_3 check (amount >= 0),
  constraint bookings_check_4 check (discount >= 0),
  constraint bookings_check_5 check (insurance_pay_rate >= 0 and insurance_pay_rate <= 100),
  constraint bookings_check_6 check (net_amount >= 0),
  constraint bookings_check_7 check (status in ('حجز', 'عند الطبيب', 'الصيدلية', 'الأشعة', 'المختبر', 'استكمال', 'ملغي'))
);

-- diagnoses (clinic.Diagnosis)
create table if not exists public.diagnoses (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  booking bigint not null references public.bookings(id) on delete restrict,
  patient bigint not null references public.patients(id) on delete restrict,
  doctor bigint references public.doctors(id) on delete restrict,
  diagnosis text not null,
  notes text default '' not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- diagnosis-services (clinic.DiagnosisService)
create table if not exists public.diagnosis_services (
  id bigint generated by default as identity primary key,
  diagnosis bigint not null references public.diagnoses(id) on delete cascade,
  service_name varchar(200) not null,
  service_type varchar(10) default 'فحص' not null,
  price numeric(18,2) default 0 not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint diagnosis_services_check_1 check (service_type in ('فحص', 'علاج', 'أشعة')),
  constraint diagnosis_services_check_2 check (price >= 0)
);

-- radiology-services (services.RadiologyService)
create table if not exists public.radiology_services (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  name_ar varchar(255) not null,
  name_en varchar(255) default '' not null,
  device_type varchar(150) default '' not null,
  price numeric(18,2) default 0 not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint radiology_services_check_1 check (price >= 0)
);

-- radiology-requests (services.RadiologyRequest)
create table if not exists public.radiology_requests (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  request_date date not null,
  doctor bigint references public.doctors(id) on delete restrict,
  patient bigint not null references public.patients(id) on delete restrict,
  service bigint not null references public.radiology_services(id) on delete restrict,
  price numeric(18,2) default 0 not null,
  payment_type varchar(10) default 'نقدًا' not null,
  wallet_account bigint references public.chart_accounts(id) on delete restrict,
  paid_amount numeric(18,2) default 0 not null,
  remaining_amount numeric(18,2) default 0 not null,
  status varchar(20) default 'تحت الطلب' not null,
  customer bigint references public.customers(id) on delete restrict,
  insurance_company bigint references public.insurance_companies(id) on delete restrict,
  notes text default '' not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint radiology_requests_check_1 check (price >= 0),
  constraint radiology_requests_check_2 check (payment_type in ('نقدًا', 'آجل', 'تأمين', 'محفظة')),
  constraint radiology_requests_check_3 check (paid_amount >= 0),
  constraint radiology_requests_check_4 check (remaining_amount >= 0),
  constraint radiology_requests_check_5 check (status in ('تحت الطلب', 'نُفّذ', 'أُلغي'))
);

-- radiology-results (services.RadiologyResult)
create table if not exists public.radiology_results (
  id bigint generated by default as identity primary key,
  request bigint not null references public.radiology_requests(id) on delete cascade,
  result text not null,
  executed_doctor bigint references public.doctors(id) on delete restrict,
  result_date date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- lab-groups (services.LabGroup)
create table if not exists public.lab_groups (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  name_ar varchar(255) not null,
  name_en varchar(255) default '' not null,
  group_type varchar(100) default '' not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- lab-tests (services.LabTest)
create table if not exists public.lab_tests (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  barcode varchar(60) unique,
  name_ar varchar(255) not null,
  name_en varchar(255) default '' not null,
  price numeric(18,2) default 0 not null,
  price_status varchar(50) default '' not null,
  sample_type varchar(150) default '' not null,
  statement text default '' not null,
  normal_range text default '' not null,
  "group" bigint references public.lab_groups(id) on delete restrict,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lab_tests_check_1 check (price >= 0)
);

-- lab-requests (services.LabRequest)
create table if not exists public.lab_requests (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  request_date date not null,
  doctor bigint references public.doctors(id) on delete restrict,
  patient bigint not null references public.patients(id) on delete restrict,
  payment_type varchar(10) default 'نقدًا' not null,
  total_amount numeric(18,2) default 0 not null,
  discount numeric(18,2) default 0 not null,
  insurance_pay_rate numeric(5,2) default 0 not null,
  net_amount numeric(18,2) default 0 not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lab_requests_check_1 check (payment_type in ('نقدًا', 'آجل', 'تأمين', 'محفظة')),
  constraint lab_requests_check_2 check (total_amount >= 0),
  constraint lab_requests_check_3 check (discount >= 0),
  constraint lab_requests_check_4 check (insurance_pay_rate >= 0 and insurance_pay_rate <= 100),
  constraint lab_requests_check_5 check (net_amount >= 0)
);

-- lab-request-items (services.LabRequestItem)
create table if not exists public.lab_request_items (
  id bigint generated by default as identity primary key,
  request bigint not null references public.lab_requests(id) on delete cascade,
  test bigint not null references public.lab_tests(id) on delete restrict,
  barcode varchar(60) default '' not null,
  price numeric(18,2) default 0 not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lab_request_items_check_1 check (price >= 0)
);

-- lab-results (services.LabResult)
create table if not exists public.lab_results (
  id bigint generated by default as identity primary key,
  request bigint not null references public.lab_requests(id) on delete cascade,
  test bigint not null references public.lab_tests(id) on delete restrict,
  result text default '' not null,
  normal_range text default '' not null,
  executed_doctor bigint references public.doctors(id) on delete restrict,
  result_date date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- medicine-groups (services.MedicineGroup)
create table if not exists public.medicine_groups (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  name_ar varchar(255) not null,
  name_en varchar(255) default '' not null,
  group_type varchar(100) default '' not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- medicine-categories (services.MedicineCategory)
create table if not exists public.medicine_categories (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  name_ar varchar(255) not null,
  name_en varchar(255) default '' not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- medicines (services.Medicine)
create table if not exists public.medicines (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  barcode varchar(60) unique,
  "group" bigint references public.medicine_groups(id) on delete restrict,
  category bigint references public.medicine_categories(id) on delete restrict,
  name_ar varchar(255) not null,
  name_en varchar(255) default '' not null,
  dosage_form varchar(100) default '' not null,
  concentration varchar(100) default '' not null,
  smallest_unit varchar(50) default 'شريط' not null,
  unit_name varchar(50) default 'باكت' not null,
  unit_contains integer default 1 not null,
  purchase_price numeric(18,2) default 0 not null,
  sale_price numeric(18,2) default 0 not null,
  quantity numeric(18,2) default 0 not null,
  supplier bigint references public.suppliers(id) on delete restrict,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint medicines_check_1 check (unit_contains >= 0),
  constraint medicines_check_2 check (purchase_price >= 0),
  constraint medicines_check_3 check (sale_price >= 0),
  constraint medicines_check_4 check (quantity >= 0)
);

-- pharmacy-invoices (services.PharmacyInvoice)
create table if not exists public.pharmacy_invoices (
  id bigint generated by default as identity primary key,
  code varchar(30) unique,
  invoice_date date not null,
  doctor bigint references public.doctors(id) on delete restrict,
  patient bigint references public.patients(id) on delete restrict,
  payment_type varchar(10) default 'نقدًا' not null,
  total_amount numeric(18,2) default 0 not null,
  discount numeric(18,2) default 0 not null,
  insurance_pay_rate numeric(5,2) default 0 not null,
  net_amount numeric(18,2) default 0 not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pharmacy_invoices_check_1 check (payment_type in ('نقدًا', 'آجل', 'تأمين', 'محفظة')),
  constraint pharmacy_invoices_check_2 check (total_amount >= 0),
  constraint pharmacy_invoices_check_3 check (discount >= 0),
  constraint pharmacy_invoices_check_4 check (insurance_pay_rate >= 0 and insurance_pay_rate <= 100),
  constraint pharmacy_invoices_check_5 check (net_amount >= 0)
);

-- pharmacy-invoice-items (services.PharmacyInvoiceItem)
create table if not exists public.pharmacy_invoice_items (
  id bigint generated by default as identity primary key,
  invoice bigint not null references public.pharmacy_invoices(id) on delete cascade,
  medicine bigint not null references public.medicines(id) on delete restrict,
  barcode varchar(60) default '' not null,
  quantity numeric(18,2) default 0 not null,
  sale_price numeric(18,2) default 0 not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pharmacy_invoice_items_check_1 check (quantity >= 0),
  constraint pharmacy_invoice_items_check_2 check (sale_price >= 0)
);


-- Invoice line items for every operation (booking / radiology / lab quantity /
-- purchase net). Idempotent so re-running schema.sql upgrades the live DB.
alter table public.lab_request_items add column if not exists quantity numeric(18,2) default 1 not null;
alter table public.radiology_requests add column if not exists discount numeric(18,2) default 0 not null;
alter table public.radiology_requests add column if not exists net_amount numeric(18,2) default 0 not null;
alter table public.purchase_invoices add column if not exists net_amount numeric(18,2) default 0 not null;
create table if not exists public.booking_items (
  id bigint generated by default as identity primary key,
  booking bigint not null references public.bookings(id) on delete cascade,
  clinic bigint not null references public.clinics(id) on delete restrict,
  quantity numeric(18,2) default 0 not null,
  price numeric(18,2) default 0 not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint booking_items_check_1 check (quantity >= 0),
  constraint booking_items_check_2 check (price >= 0)
);
create table if not exists public.radiology_request_items (
  id bigint generated by default as identity primary key,
  request bigint not null references public.radiology_requests(id) on delete cascade,
  service bigint not null references public.radiology_services(id) on delete restrict,
  quantity numeric(18,2) default 0 not null,
  price numeric(18,2) default 0 not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint radiology_request_items_check_1 check (quantity >= 0),
  constraint radiology_request_items_check_2 check (price >= 0)
);
create index if not exists booking_items_booking_idx on public.booking_items (booking);
create index if not exists booking_items_clinic_idx on public.booking_items (clinic);
create index if not exists radiology_request_items_request_idx on public.radiology_request_items (request);
create index if not exists radiology_request_items_service_idx on public.radiology_request_items (service);
alter table public.booking_items enable row level security;
drop policy if exists dev_anon_all on public.booking_items;
create policy dev_anon_all on public.booking_items for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.booking_items to anon, authenticated;
alter table public.radiology_request_items enable row level security;
drop policy if exists dev_anon_all on public.radiology_request_items;
create policy dev_anon_all on public.radiology_request_items for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.radiology_request_items to anon, authenticated;
update public.radiology_requests set net_amount = greatest(price - discount, 0),
  remaining_amount = greatest(price - discount - paid_amount, 0);
update public.purchase_invoices set net_amount = greatest(total_amount - discount + tax, 0);

-- Foreign-key indexes
create index if not exists chart_accounts_parent_idx on public.chart_accounts (parent);
create index if not exists account_balances_account_idx on public.account_balances (account);
create index if not exists account_balances_fiscal_year_idx on public.account_balances (fiscal_year);
create index if not exists account_balances_currency_idx on public.account_balances (currency);
create index if not exists journal_entries_currency_idx on public.journal_entries (currency);
alter table public.journal_entries add column if not exists source_type varchar(50) default 'يدوي' not null;
alter table public.journal_entries add column if not exists source_id bigint;
-- Payer/paid fields so every operation invoice is complete (audit loop).
alter table public.bookings add column if not exists paid_amount numeric(18,2) default 0 not null;
alter table public.purchase_invoices add column if not exists paid_amount numeric(18,2) default 0 not null;
alter table public.radiology_requests add column if not exists payment_method bigint references public.payment_methods(id) on delete restrict;
alter table public.radiology_requests add column if not exists insurance_pay_rate numeric(5,2) default 0 not null;
alter table public.lab_requests add column if not exists customer bigint references public.customers(id) on delete restrict;
alter table public.lab_requests add column if not exists insurance_company bigint references public.insurance_companies(id) on delete restrict;
alter table public.lab_requests add column if not exists payment_method bigint references public.payment_methods(id) on delete restrict;
alter table public.lab_requests add column if not exists paid_amount numeric(18,2) default 0 not null;
alter table public.lab_requests add column if not exists status varchar(20) default 'تحت الطلب' not null;
alter table public.lab_requests add column if not exists notes text default '' not null;
alter table public.pharmacy_invoices add column if not exists customer bigint references public.customers(id) on delete restrict;
alter table public.pharmacy_invoices add column if not exists insurance_company bigint references public.insurance_companies(id) on delete restrict;
alter table public.pharmacy_invoices add column if not exists payment_method bigint references public.payment_methods(id) on delete restrict;
alter table public.pharmacy_invoices add column if not exists paid_amount numeric(18,2) default 0 not null;
alter table public.pharmacy_invoices add column if not exists status varchar(20) default 'مصروفة' not null;
alter table public.pharmacy_invoices add column if not exists notes text default '' not null;
-- Payment-type dependent fields: insured person + insurance card number.
alter table public.insured_persons add column if not exists card_number varchar(60) default '' not null;
alter table public.patients add column if not exists insurance_card_number varchar(60) default '' not null;
-- One primary file per patient: national id unique when present, so the
-- same person cannot get a second file splitting visit history.
alter table public.patients add column if not exists national_id varchar(40) default '' not null;
create unique index if not exists patients_national_id_unique
  on public.patients (national_id) where national_id <> '';
alter table public.bookings add column if not exists insured_person bigint references public.insured_persons(id) on delete restrict;
alter table public.bookings add column if not exists insurance_card_number varchar(60) default '' not null;
alter table public.radiology_requests add column if not exists insured_person bigint references public.insured_persons(id) on delete restrict;
alter table public.radiology_requests add column if not exists insurance_card_number varchar(60) default '' not null;
alter table public.lab_requests add column if not exists insured_person bigint references public.insured_persons(id) on delete restrict;
alter table public.lab_requests add column if not exists insurance_card_number varchar(60) default '' not null;
alter table public.pharmacy_invoices add column if not exists insured_person bigint references public.insured_persons(id) on delete restrict;
alter table public.pharmacy_invoices add column if not exists insurance_card_number varchar(60) default '' not null;
-- Connected workflow: reception -> payment confirmation -> doctor ->
-- lab/radiology/pharmacy orders linked to the booking -> payment
-- confirmation -> execution/dispensing -> back to doctor.
alter table public.bookings add column if not exists payment_confirmed boolean default false not null;
alter table public.lab_requests add column if not exists booking bigint references public.bookings(id) on delete restrict;
alter table public.lab_requests add column if not exists payment_confirmed boolean default false not null;
alter table public.radiology_requests add column if not exists booking bigint references public.bookings(id) on delete restrict;
alter table public.radiology_requests add column if not exists payment_confirmed boolean default false not null;
alter table public.pharmacy_invoices add column if not exists booking bigint references public.bookings(id) on delete restrict;
alter table public.pharmacy_invoices add column if not exists payment_confirmed boolean default false not null;
alter table public.bookings alter column status type varchar(30);
alter table public.lab_requests alter column status type varchar(30);
alter table public.radiology_requests alter column status type varchar(30);
alter table public.pharmacy_invoices alter column status type varchar(30);
alter table public.bookings alter column status set default 'بانتظار تأكيد الدفع';
alter table public.lab_requests alter column status set default 'بانتظار تأكيد الدفع';
alter table public.radiology_requests alter column status set default 'بانتظار تأكيد الدفع';
alter table public.pharmacy_invoices alter column status set default 'بانتظار تأكيد الدفع';
-- Legacy routed/executed documents were implicitly payment-confirmed.
update public.bookings set payment_confirmed = true
 where status in ('عند الطبيب', 'الصيدلية', 'الأشعة', 'المختبر',
                  'بانتظار النتائج', 'عودة للطبيب', 'استكمال');
update public.lab_requests set payment_confirmed = true
 where status in ('جاهز للتنفيذ', 'نُفّذ');
update public.radiology_requests set payment_confirmed = true
 where status in ('جاهز للتنفيذ', 'نُفّذ');
update public.pharmacy_invoices set payment_confirmed = true
 where status in ('جاهزة للصرف', 'مصروفة');
alter table public.bookings drop constraint if exists bookings_check_7;
alter table public.bookings drop constraint if exists bookings_workflow_status;
alter table public.bookings add constraint bookings_workflow_status check (
  status in ('بانتظار تأكيد الدفع', 'حجز', 'عند الطبيب', 'الصيدلية',
             'الأشعة', 'المختبر', 'بانتظار النتائج', 'عودة للطبيب',
             'استكمال', 'ملغي')
  and (status not in ('عند الطبيب', 'عودة للطبيب') or payment_confirmed));
alter table public.radiology_requests drop constraint if exists radiology_requests_check_5;
alter table public.radiology_requests drop constraint if exists radiology_workflow_status;
alter table public.radiology_requests add constraint radiology_workflow_status check (
  status in ('بانتظار تأكيد الدفع', 'تحت الطلب', 'جاهز للتنفيذ',
             'نُفّذ', 'أُلغي')
  and (status <> 'نُفّذ' or payment_confirmed));
alter table public.lab_requests drop constraint if exists lab_workflow_status;
alter table public.lab_requests add constraint lab_workflow_status check (
  status in ('بانتظار تأكيد الدفع', 'تحت الطلب', 'جاهز للتنفيذ',
             'نُفّذ', 'أُلغي')
  and (status <> 'نُفّذ' or payment_confirmed));
alter table public.pharmacy_invoices drop constraint if exists pharmacy_workflow_status;
alter table public.pharmacy_invoices add constraint pharmacy_workflow_status check (
  status in ('بانتظار تأكيد الدفع', 'جاهزة للصرف', 'مصروفة',
             'مرتجعة', 'ملغاة')
  and (status <> 'مصروفة' or payment_confirmed));
create index if not exists lab_requests_booking_idx on public.lab_requests (booking);
create index if not exists radiology_requests_booking_idx on public.radiology_requests (booking);
create index if not exists pharmacy_invoices_booking_idx on public.pharmacy_invoices (booking);
create index if not exists bookings_workflow_idx on public.bookings (status, payment_confirmed);
-- Medicine packaging units: كرتون > باكت > شريط > حبة > نص حبة.
-- Stock (medicines.quantity) and prices are per باكت; a pharmacy line's
-- unit converts to packets in the inventory triggers below.
alter table public.medicines add column if not exists packets_per_carton integer default 1 not null;
alter table public.medicines add column if not exists strips_per_packet integer default 1 not null;
alter table public.medicines add column if not exists pills_per_strip integer default 1 not null;
alter table public.medicines alter column quantity type numeric(18,4);
update public.medicines set strips_per_packet = unit_contains
  where strips_per_packet = 1 and unit_contains > 1;
alter table public.pharmacy_invoice_items add column if not exists unit varchar(20) default 'باكت' not null;
do $$ begin
  alter table public.medicines add constraint medicines_packaging_positive
    check (packets_per_carton >= 1 and strips_per_packet >= 1
           and pills_per_strip >= 1);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.pharmacy_invoice_items add constraint pharmacy_items_unit_valid
    check (unit in ('كرتون', 'باكت', 'شريط', 'حبة', 'نص حبة'));
exception when duplicate_object then null; end $$;
create index if not exists bookings_insured_person_idx on public.bookings (insured_person);
create index if not exists radiology_requests_insured_person_idx on public.radiology_requests (insured_person);
create index if not exists lab_requests_insured_person_idx on public.lab_requests (insured_person);
create index if not exists pharmacy_invoices_insured_person_idx on public.pharmacy_invoices (insured_person);
alter table public.bookings drop constraint if exists bookings_check_1;
alter table public.bookings add constraint bookings_check_1 check (payment_type in ('نقدًا', 'آجل', 'تأمين', 'محفظة'));
drop trigger if exists journal_lines_validate_level6 on public.journal_lines;
create trigger journal_lines_validate_level6 before insert or update on public.journal_lines for each row execute function public.validate_balance_level6();
drop trigger if exists booking_items_set_updated_at on public.booking_items;
create trigger booking_items_set_updated_at before update on public.booking_items for each row execute function public.set_updated_at();
drop trigger if exists radiology_request_items_set_updated_at on public.radiology_request_items;
create trigger radiology_request_items_set_updated_at before update on public.radiology_request_items for each row execute function public.set_updated_at();
create index if not exists journal_entries_source_idx on public.journal_entries (source_type, source_id);
create index if not exists journal_lines_entry_idx on public.journal_lines (entry);
create index if not exists journal_lines_account_idx on public.journal_lines (account);
create index if not exists payment_methods_account_idx on public.payment_methods (account);
create index if not exists payment_methods_user_idx on public.payment_methods ("user");
create index if not exists customers_account_idx on public.customers (account);
create index if not exists insurance_companies_account_idx on public.insurance_companies (account);
create index if not exists insurance_groups_company_idx on public.insurance_groups (company);
create index if not exists insured_persons_group_idx on public.insured_persons ("group");
create index if not exists insured_persons_account_idx on public.insured_persons (account);
create index if not exists suppliers_account_idx on public.suppliers (account);
create index if not exists branches_account_idx on public.branches (account);
create index if not exists warehouses_branch_idx on public.warehouses (branch);
create index if not exists items_warehouse_idx on public.items (warehouse);
create index if not exists items_supplier_idx on public.items (supplier);
create index if not exists purchase_invoices_payment_method_idx on public.purchase_invoices (payment_method);
create index if not exists purchase_invoices_supplier_idx on public.purchase_invoices (supplier);
create index if not exists purchase_invoices_branch_idx on public.purchase_invoices (branch);
create index if not exists purchase_invoices_warehouse_idx on public.purchase_invoices (warehouse);
create index if not exists purchase_invoices_currency_idx on public.purchase_invoices (currency);
create index if not exists purchase_invoice_items_invoice_idx on public.purchase_invoice_items (invoice);
create index if not exists purchase_invoice_items_item_idx on public.purchase_invoice_items (item);
create index if not exists permissions_parent_idx on public.permissions (parent);
create index if not exists user_permissions_user_idx on public.user_permissions ("user");
create index if not exists user_permissions_permission_idx on public.user_permissions (permission);
create index if not exists doctors_clinic_idx on public.doctors (clinic);
create index if not exists patients_customer_idx on public.patients (customer);
create index if not exists patients_insured_person_idx on public.patients (insured_person);
create index if not exists bookings_clinic_idx on public.bookings (clinic);
create index if not exists bookings_doctor_idx on public.bookings (doctor);
create index if not exists bookings_patient_idx on public.bookings (patient);
create index if not exists bookings_customer_idx on public.bookings (customer);
create index if not exists bookings_insurance_company_idx on public.bookings (insurance_company);
create index if not exists bookings_payment_method_idx on public.bookings (payment_method);
create index if not exists diagnoses_booking_idx on public.diagnoses (booking);
create index if not exists diagnoses_patient_idx on public.diagnoses (patient);
create index if not exists diagnoses_doctor_idx on public.diagnoses (doctor);
create index if not exists diagnosis_services_diagnosis_idx on public.diagnosis_services (diagnosis);
create index if not exists radiology_requests_doctor_idx on public.radiology_requests (doctor);
create index if not exists radiology_requests_patient_idx on public.radiology_requests (patient);
create index if not exists radiology_requests_service_idx on public.radiology_requests (service);
create index if not exists radiology_requests_wallet_account_idx on public.radiology_requests (wallet_account);
create index if not exists radiology_requests_customer_idx on public.radiology_requests (customer);
create index if not exists radiology_requests_insurance_company_idx on public.radiology_requests (insurance_company);
create index if not exists radiology_results_request_idx on public.radiology_results (request);
create index if not exists radiology_results_executed_doctor_idx on public.radiology_results (executed_doctor);
create index if not exists lab_tests_group_idx on public.lab_tests ("group");
create index if not exists lab_requests_doctor_idx on public.lab_requests (doctor);
create index if not exists lab_requests_patient_idx on public.lab_requests (patient);
create index if not exists lab_request_items_request_idx on public.lab_request_items (request);
create index if not exists lab_request_items_test_idx on public.lab_request_items (test);
create index if not exists lab_results_request_idx on public.lab_results (request);
create index if not exists lab_results_test_idx on public.lab_results (test);
create index if not exists lab_results_executed_doctor_idx on public.lab_results (executed_doctor);
create index if not exists medicines_group_idx on public.medicines ("group");
create index if not exists medicines_category_idx on public.medicines (category);
create index if not exists medicines_supplier_idx on public.medicines (supplier);
create index if not exists pharmacy_invoices_doctor_idx on public.pharmacy_invoices (doctor);
create index if not exists pharmacy_invoices_patient_idx on public.pharmacy_invoices (patient);
create index if not exists pharmacy_invoice_items_invoice_idx on public.pharmacy_invoice_items (invoice);
create index if not exists pharmacy_invoice_items_medicine_idx on public.pharmacy_invoice_items (medicine);

-- Triggers: updated_at, auto code, chart level, net/remaining amounts
drop trigger if exists users_set_updated_at on public.users;
create trigger users_set_updated_at before update on public.users for each row execute function public.set_updated_at();
drop trigger if exists chart_accounts_set_updated_at on public.chart_accounts;
create trigger chart_accounts_set_updated_at before update on public.chart_accounts for each row execute function public.set_updated_at();
drop trigger if exists currencies_set_updated_at on public.currencies;
create trigger currencies_set_updated_at before update on public.currencies for each row execute function public.set_updated_at();
drop trigger if exists fiscal_years_set_updated_at on public.fiscal_years;
create trigger fiscal_years_set_updated_at before update on public.fiscal_years for each row execute function public.set_updated_at();
drop trigger if exists account_balances_set_updated_at on public.account_balances;
create trigger account_balances_set_updated_at before update on public.account_balances for each row execute function public.set_updated_at();
drop trigger if exists journal_entries_set_updated_at on public.journal_entries;
create trigger journal_entries_set_updated_at before update on public.journal_entries for each row execute function public.set_updated_at();
drop trigger if exists journal_lines_set_updated_at on public.journal_lines;
create trigger journal_lines_set_updated_at before update on public.journal_lines for each row execute function public.set_updated_at();
drop trigger if exists payment_methods_set_updated_at on public.payment_methods;
create trigger payment_methods_set_updated_at before update on public.payment_methods for each row execute function public.set_updated_at();
drop trigger if exists customers_set_updated_at on public.customers;
create trigger customers_set_updated_at before update on public.customers for each row execute function public.set_updated_at();
drop trigger if exists insurance_companies_set_updated_at on public.insurance_companies;
create trigger insurance_companies_set_updated_at before update on public.insurance_companies for each row execute function public.set_updated_at();
drop trigger if exists insurance_groups_set_updated_at on public.insurance_groups;
create trigger insurance_groups_set_updated_at before update on public.insurance_groups for each row execute function public.set_updated_at();
drop trigger if exists insured_persons_set_updated_at on public.insured_persons;
create trigger insured_persons_set_updated_at before update on public.insured_persons for each row execute function public.set_updated_at();
drop trigger if exists suppliers_set_updated_at on public.suppliers;
create trigger suppliers_set_updated_at before update on public.suppliers for each row execute function public.set_updated_at();
drop trigger if exists branches_set_updated_at on public.branches;
create trigger branches_set_updated_at before update on public.branches for each row execute function public.set_updated_at();
drop trigger if exists warehouses_set_updated_at on public.warehouses;
create trigger warehouses_set_updated_at before update on public.warehouses for each row execute function public.set_updated_at();
drop trigger if exists items_set_updated_at on public.items;
create trigger items_set_updated_at before update on public.items for each row execute function public.set_updated_at();
drop trigger if exists purchase_invoices_set_updated_at on public.purchase_invoices;
create trigger purchase_invoices_set_updated_at before update on public.purchase_invoices for each row execute function public.set_updated_at();
drop trigger if exists purchase_invoice_items_set_updated_at on public.purchase_invoice_items;
create trigger purchase_invoice_items_set_updated_at before update on public.purchase_invoice_items for each row execute function public.set_updated_at();
drop trigger if exists permissions_set_updated_at on public.permissions;
create trigger permissions_set_updated_at before update on public.permissions for each row execute function public.set_updated_at();
drop trigger if exists user_permissions_set_updated_at on public.user_permissions;
create trigger user_permissions_set_updated_at before update on public.user_permissions for each row execute function public.set_updated_at();
drop trigger if exists clinics_set_updated_at on public.clinics;
create trigger clinics_set_updated_at before update on public.clinics for each row execute function public.set_updated_at();
drop trigger if exists doctors_set_updated_at on public.doctors;
create trigger doctors_set_updated_at before update on public.doctors for each row execute function public.set_updated_at();
drop trigger if exists patients_set_updated_at on public.patients;
create trigger patients_set_updated_at before update on public.patients for each row execute function public.set_updated_at();
drop trigger if exists bookings_set_updated_at on public.bookings;
create trigger bookings_set_updated_at before update on public.bookings for each row execute function public.set_updated_at();
drop trigger if exists diagnoses_set_updated_at on public.diagnoses;
create trigger diagnoses_set_updated_at before update on public.diagnoses for each row execute function public.set_updated_at();
drop trigger if exists diagnosis_services_set_updated_at on public.diagnosis_services;
create trigger diagnosis_services_set_updated_at before update on public.diagnosis_services for each row execute function public.set_updated_at();
drop trigger if exists radiology_services_set_updated_at on public.radiology_services;
create trigger radiology_services_set_updated_at before update on public.radiology_services for each row execute function public.set_updated_at();
drop trigger if exists radiology_requests_set_updated_at on public.radiology_requests;
create trigger radiology_requests_set_updated_at before update on public.radiology_requests for each row execute function public.set_updated_at();
drop trigger if exists radiology_results_set_updated_at on public.radiology_results;
create trigger radiology_results_set_updated_at before update on public.radiology_results for each row execute function public.set_updated_at();
drop trigger if exists lab_groups_set_updated_at on public.lab_groups;
create trigger lab_groups_set_updated_at before update on public.lab_groups for each row execute function public.set_updated_at();
drop trigger if exists lab_tests_set_updated_at on public.lab_tests;
create trigger lab_tests_set_updated_at before update on public.lab_tests for each row execute function public.set_updated_at();
drop trigger if exists lab_requests_set_updated_at on public.lab_requests;
create trigger lab_requests_set_updated_at before update on public.lab_requests for each row execute function public.set_updated_at();
drop trigger if exists lab_request_items_set_updated_at on public.lab_request_items;
create trigger lab_request_items_set_updated_at before update on public.lab_request_items for each row execute function public.set_updated_at();
drop trigger if exists lab_results_set_updated_at on public.lab_results;
create trigger lab_results_set_updated_at before update on public.lab_results for each row execute function public.set_updated_at();
drop trigger if exists medicine_groups_set_updated_at on public.medicine_groups;
create trigger medicine_groups_set_updated_at before update on public.medicine_groups for each row execute function public.set_updated_at();
drop trigger if exists medicine_categories_set_updated_at on public.medicine_categories;
create trigger medicine_categories_set_updated_at before update on public.medicine_categories for each row execute function public.set_updated_at();
drop trigger if exists medicines_set_updated_at on public.medicines;
create trigger medicines_set_updated_at before update on public.medicines for each row execute function public.set_updated_at();
drop trigger if exists pharmacy_invoices_set_updated_at on public.pharmacy_invoices;
create trigger pharmacy_invoices_set_updated_at before update on public.pharmacy_invoices for each row execute function public.set_updated_at();
drop trigger if exists pharmacy_invoice_items_set_updated_at on public.pharmacy_invoice_items;
create trigger pharmacy_invoice_items_set_updated_at before update on public.pharmacy_invoice_items for each row execute function public.set_updated_at();
drop trigger if exists currencies_set_code on public.currencies;
create trigger currencies_set_code before insert or update on public.currencies for each row execute function public.set_entity_code();
drop trigger if exists fiscal_years_set_code on public.fiscal_years;
create trigger fiscal_years_set_code before insert or update on public.fiscal_years for each row execute function public.set_entity_code();
drop trigger if exists journal_entries_set_code on public.journal_entries;
create trigger journal_entries_set_code before insert or update on public.journal_entries for each row execute function public.set_entity_code();
drop trigger if exists payment_methods_set_code on public.payment_methods;
create trigger payment_methods_set_code before insert or update on public.payment_methods for each row execute function public.set_entity_code();
drop trigger if exists customers_set_code on public.customers;
create trigger customers_set_code before insert or update on public.customers for each row execute function public.set_entity_code();
drop trigger if exists insurance_companies_set_code on public.insurance_companies;
create trigger insurance_companies_set_code before insert or update on public.insurance_companies for each row execute function public.set_entity_code();
drop trigger if exists insurance_groups_set_code on public.insurance_groups;
create trigger insurance_groups_set_code before insert or update on public.insurance_groups for each row execute function public.set_entity_code();
drop trigger if exists insured_persons_set_code on public.insured_persons;
create trigger insured_persons_set_code before insert or update on public.insured_persons for each row execute function public.set_entity_code();
drop trigger if exists suppliers_set_code on public.suppliers;
create trigger suppliers_set_code before insert or update on public.suppliers for each row execute function public.set_entity_code();
drop trigger if exists branches_set_code on public.branches;
create trigger branches_set_code before insert or update on public.branches for each row execute function public.set_entity_code();
drop trigger if exists warehouses_set_code on public.warehouses;
create trigger warehouses_set_code before insert or update on public.warehouses for each row execute function public.set_entity_code();
drop trigger if exists items_set_code on public.items;
create trigger items_set_code before insert or update on public.items for each row execute function public.set_entity_code();
drop trigger if exists purchase_invoices_set_code on public.purchase_invoices;
create trigger purchase_invoices_set_code before insert or update on public.purchase_invoices for each row execute function public.set_entity_code();
drop trigger if exists permissions_set_code on public.permissions;
create trigger permissions_set_code before insert or update on public.permissions for each row execute function public.set_entity_code();
drop trigger if exists clinics_set_code on public.clinics;
create trigger clinics_set_code before insert or update on public.clinics for each row execute function public.set_entity_code();
drop trigger if exists doctors_set_code on public.doctors;
create trigger doctors_set_code before insert or update on public.doctors for each row execute function public.set_entity_code();
drop trigger if exists patients_set_code on public.patients;
create trigger patients_set_code before insert or update on public.patients for each row execute function public.set_entity_code();
drop trigger if exists bookings_set_code on public.bookings;
create trigger bookings_set_code before insert or update on public.bookings for each row execute function public.set_entity_code();
drop trigger if exists diagnoses_set_code on public.diagnoses;
create trigger diagnoses_set_code before insert or update on public.diagnoses for each row execute function public.set_entity_code();
drop trigger if exists radiology_services_set_code on public.radiology_services;
create trigger radiology_services_set_code before insert or update on public.radiology_services for each row execute function public.set_entity_code();
drop trigger if exists radiology_requests_set_code on public.radiology_requests;
create trigger radiology_requests_set_code before insert or update on public.radiology_requests for each row execute function public.set_entity_code();
drop trigger if exists lab_groups_set_code on public.lab_groups;
create trigger lab_groups_set_code before insert or update on public.lab_groups for each row execute function public.set_entity_code();
drop trigger if exists lab_tests_set_code on public.lab_tests;
create trigger lab_tests_set_code before insert or update on public.lab_tests for each row execute function public.set_entity_code();
drop trigger if exists lab_requests_set_code on public.lab_requests;
create trigger lab_requests_set_code before insert or update on public.lab_requests for each row execute function public.set_entity_code();
drop trigger if exists medicine_groups_set_code on public.medicine_groups;
create trigger medicine_groups_set_code before insert or update on public.medicine_groups for each row execute function public.set_entity_code();
drop trigger if exists medicine_categories_set_code on public.medicine_categories;
create trigger medicine_categories_set_code before insert or update on public.medicine_categories for each row execute function public.set_entity_code();
drop trigger if exists medicines_set_code on public.medicines;
create trigger medicines_set_code before insert or update on public.medicines for each row execute function public.set_entity_code();
drop trigger if exists pharmacy_invoices_set_code on public.pharmacy_invoices;
create trigger pharmacy_invoices_set_code before insert or update on public.pharmacy_invoices for each row execute function public.set_entity_code();
drop trigger if exists chart_accounts_set_level on public.chart_accounts;
create trigger chart_accounts_set_level before insert or update on public.chart_accounts for each row execute function public.set_chart_level();
drop trigger if exists bookings_set_net on public.bookings;
create trigger bookings_set_net before insert or update on public.bookings for each row execute function public.set_net_amount();
drop trigger if exists lab_requests_set_net on public.lab_requests;
create trigger lab_requests_set_net before insert or update on public.lab_requests for each row execute function public.set_net_amount();
drop trigger if exists pharmacy_invoices_set_net on public.pharmacy_invoices;
create trigger pharmacy_invoices_set_net before insert or update on public.pharmacy_invoices for each row execute function public.set_net_amount();
drop trigger if exists purchase_invoices_set_net on public.purchase_invoices;
create trigger purchase_invoices_set_net before insert or update on public.purchase_invoices for each row execute function public.set_net_amount();
drop trigger if exists radiology_requests_set_remaining on public.radiology_requests;
create trigger radiology_requests_set_remaining before insert or update on public.radiology_requests for each row execute function public.set_radiology_remaining();
drop trigger if exists zz_items_set_auto_numbers on public.items;
create trigger zz_items_set_auto_numbers before insert or update on public.items for each row execute function public.set_auto_numbers();
drop trigger if exists zz_lab_tests_set_auto_numbers on public.lab_tests;
create trigger zz_lab_tests_set_auto_numbers before insert or update on public.lab_tests for each row execute function public.set_auto_numbers();
drop trigger if exists zz_medicines_set_auto_numbers on public.medicines;
create trigger zz_medicines_set_auto_numbers before insert or update on public.medicines for each row execute function public.set_auto_numbers();
drop trigger if exists zz_lab_request_items_set_auto_numbers on public.lab_request_items;
create trigger zz_lab_request_items_set_auto_numbers before insert or update on public.lab_request_items for each row execute function public.set_auto_numbers();
drop trigger if exists zz_pharmacy_invoice_items_set_auto_numbers on public.pharmacy_invoice_items;
create trigger zz_pharmacy_invoice_items_set_auto_numbers before insert or update on public.pharmacy_invoice_items for each row execute function public.set_auto_numbers();
drop trigger if exists zz_purchase_invoices_set_auto_numbers on public.purchase_invoices;
create trigger zz_purchase_invoices_set_auto_numbers before insert or update on public.purchase_invoices for each row execute function public.set_auto_numbers();
drop trigger if exists zz_journal_entries_set_auto_numbers on public.journal_entries;
create trigger zz_journal_entries_set_auto_numbers before insert or update on public.journal_entries for each row execute function public.set_auto_numbers();
drop trigger if exists zz_permissions_set_auto_numbers on public.permissions;
create trigger zz_permissions_set_auto_numbers before insert or update on public.permissions for each row execute function public.set_auto_numbers();
drop trigger if exists zz_bookings_set_auto_numbers on public.bookings;
create trigger zz_bookings_set_auto_numbers before insert or update on public.bookings for each row execute function public.set_auto_numbers();
drop trigger if exists account_balances_validate_level6 on public.account_balances;
create trigger account_balances_validate_level6 before insert or update on public.account_balances for each row execute function public.validate_balance_level6();

-- Row Level Security: enabled on every table, permissive anon/authenticated
-- policies for development (see security note at the top).
grant usage on schema public to anon, authenticated;
alter table public.users enable row level security;
drop policy if exists dev_anon_all on public.users;
create policy dev_anon_all on public.users for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.users to anon, authenticated;
alter table public.chart_accounts enable row level security;
drop policy if exists dev_anon_all on public.chart_accounts;
create policy dev_anon_all on public.chart_accounts for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.chart_accounts to anon, authenticated;
alter table public.currencies enable row level security;
drop policy if exists dev_anon_all on public.currencies;
create policy dev_anon_all on public.currencies for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.currencies to anon, authenticated;
alter table public.fiscal_years enable row level security;
drop policy if exists dev_anon_all on public.fiscal_years;
create policy dev_anon_all on public.fiscal_years for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.fiscal_years to anon, authenticated;
alter table public.account_balances enable row level security;
drop policy if exists dev_anon_all on public.account_balances;
create policy dev_anon_all on public.account_balances for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.account_balances to anon, authenticated;
alter table public.journal_entries enable row level security;
drop policy if exists dev_anon_all on public.journal_entries;
create policy dev_anon_all on public.journal_entries for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.journal_entries to anon, authenticated;
alter table public.journal_lines enable row level security;
drop policy if exists dev_anon_all on public.journal_lines;
create policy dev_anon_all on public.journal_lines for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.journal_lines to anon, authenticated;
alter table public.payment_methods enable row level security;
drop policy if exists dev_anon_all on public.payment_methods;
create policy dev_anon_all on public.payment_methods for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.payment_methods to anon, authenticated;
alter table public.customers enable row level security;
drop policy if exists dev_anon_all on public.customers;
create policy dev_anon_all on public.customers for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.customers to anon, authenticated;
alter table public.insurance_companies enable row level security;
drop policy if exists dev_anon_all on public.insurance_companies;
create policy dev_anon_all on public.insurance_companies for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.insurance_companies to anon, authenticated;
alter table public.insurance_groups enable row level security;
drop policy if exists dev_anon_all on public.insurance_groups;
create policy dev_anon_all on public.insurance_groups for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.insurance_groups to anon, authenticated;
alter table public.insured_persons enable row level security;
drop policy if exists dev_anon_all on public.insured_persons;
create policy dev_anon_all on public.insured_persons for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.insured_persons to anon, authenticated;
alter table public.suppliers enable row level security;
drop policy if exists dev_anon_all on public.suppliers;
create policy dev_anon_all on public.suppliers for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.suppliers to anon, authenticated;
alter table public.branches enable row level security;
drop policy if exists dev_anon_all on public.branches;
create policy dev_anon_all on public.branches for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.branches to anon, authenticated;
alter table public.warehouses enable row level security;
drop policy if exists dev_anon_all on public.warehouses;
create policy dev_anon_all on public.warehouses for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.warehouses to anon, authenticated;
alter table public.items enable row level security;
drop policy if exists dev_anon_all on public.items;
create policy dev_anon_all on public.items for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.items to anon, authenticated;
alter table public.purchase_invoices enable row level security;
drop policy if exists dev_anon_all on public.purchase_invoices;
create policy dev_anon_all on public.purchase_invoices for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.purchase_invoices to anon, authenticated;
alter table public.purchase_invoice_items enable row level security;
drop policy if exists dev_anon_all on public.purchase_invoice_items;
create policy dev_anon_all on public.purchase_invoice_items for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.purchase_invoice_items to anon, authenticated;
alter table public.permissions enable row level security;
drop policy if exists dev_anon_all on public.permissions;
create policy dev_anon_all on public.permissions for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.permissions to anon, authenticated;
alter table public.user_permissions enable row level security;
drop policy if exists dev_anon_all on public.user_permissions;
create policy dev_anon_all on public.user_permissions for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.user_permissions to anon, authenticated;
alter table public.clinics enable row level security;
drop policy if exists dev_anon_all on public.clinics;
create policy dev_anon_all on public.clinics for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.clinics to anon, authenticated;
alter table public.doctors enable row level security;
drop policy if exists dev_anon_all on public.doctors;
create policy dev_anon_all on public.doctors for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.doctors to anon, authenticated;
alter table public.patients enable row level security;
drop policy if exists dev_anon_all on public.patients;
create policy dev_anon_all on public.patients for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.patients to anon, authenticated;
alter table public.bookings enable row level security;
drop policy if exists dev_anon_all on public.bookings;
create policy dev_anon_all on public.bookings for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.bookings to anon, authenticated;
alter table public.diagnoses enable row level security;
drop policy if exists dev_anon_all on public.diagnoses;
create policy dev_anon_all on public.diagnoses for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.diagnoses to anon, authenticated;
alter table public.diagnosis_services enable row level security;
drop policy if exists dev_anon_all on public.diagnosis_services;
create policy dev_anon_all on public.diagnosis_services for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.diagnosis_services to anon, authenticated;
alter table public.radiology_services enable row level security;
drop policy if exists dev_anon_all on public.radiology_services;
create policy dev_anon_all on public.radiology_services for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.radiology_services to anon, authenticated;
alter table public.radiology_requests enable row level security;
drop policy if exists dev_anon_all on public.radiology_requests;
create policy dev_anon_all on public.radiology_requests for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.radiology_requests to anon, authenticated;
alter table public.radiology_results enable row level security;
drop policy if exists dev_anon_all on public.radiology_results;
create policy dev_anon_all on public.radiology_results for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.radiology_results to anon, authenticated;
alter table public.lab_groups enable row level security;
drop policy if exists dev_anon_all on public.lab_groups;
create policy dev_anon_all on public.lab_groups for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.lab_groups to anon, authenticated;
alter table public.lab_tests enable row level security;
drop policy if exists dev_anon_all on public.lab_tests;
create policy dev_anon_all on public.lab_tests for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.lab_tests to anon, authenticated;
alter table public.lab_requests enable row level security;
drop policy if exists dev_anon_all on public.lab_requests;
create policy dev_anon_all on public.lab_requests for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.lab_requests to anon, authenticated;
alter table public.lab_request_items enable row level security;
drop policy if exists dev_anon_all on public.lab_request_items;
create policy dev_anon_all on public.lab_request_items for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.lab_request_items to anon, authenticated;
alter table public.lab_results enable row level security;
drop policy if exists dev_anon_all on public.lab_results;
create policy dev_anon_all on public.lab_results for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.lab_results to anon, authenticated;
alter table public.medicine_groups enable row level security;
drop policy if exists dev_anon_all on public.medicine_groups;
create policy dev_anon_all on public.medicine_groups for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.medicine_groups to anon, authenticated;
alter table public.medicine_categories enable row level security;
drop policy if exists dev_anon_all on public.medicine_categories;
create policy dev_anon_all on public.medicine_categories for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.medicine_categories to anon, authenticated;
alter table public.medicines enable row level security;
drop policy if exists dev_anon_all on public.medicines;
create policy dev_anon_all on public.medicines for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.medicines to anon, authenticated;
alter table public.pharmacy_invoices enable row level security;
drop policy if exists dev_anon_all on public.pharmacy_invoices;
create policy dev_anon_all on public.pharmacy_invoices for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.pharmacy_invoices to anon, authenticated;
alter table public.pharmacy_invoice_items enable row level security;
drop policy if exists dev_anon_all on public.pharmacy_invoice_items;
create policy dev_anon_all on public.pharmacy_invoice_items for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.pharmacy_invoice_items to anon, authenticated;
grant usage, select on all sequences in schema public to anon, authenticated;

select set_config('medical.seed', 'on', true);
-- Seeds (idempotent): currencies, fiscal year, chart of accounts (95 + level-6 balance leaves),
-- payment methods. Exchange rates other than YER are placeholders (1),
-- exactly as in the Django seed command; set real rates in the UI.
insert into public.currencies (code, name_ar, name_en, exchange_rate) values
  ('YER', 'ريال يمني', 'Yemeni Rial', 1),
  ('SAR', 'ريال سعودي', 'Saudi Riyal', 1),
  ('USD', 'دولار أمريكي', 'US Dollar', 1)
on conflict (code) do nothing;

insert into public.fiscal_years (code, name, start_date, end_date) values
  ('2026', '2026', date '2026-01-01', date '2026-12-31')
on conflict (code) do nothing;

-- Chart of accounts: 95 accounts, parents before children (level order).
insert into public.chart_accounts (code, name, parent, level, nature) values ('1', 'الأصول', null, 1, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('2', 'الخصوم', null, 1, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('3', 'المصروفات', null, 1, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('4', 'الايرادات', null, 1, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('11', 'الأصول الثابتة', (select id from public.chart_accounts where code = '1'), 2, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('12', 'الأصول المتداولة', (select id from public.chart_accounts where code = '1'), 2, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('21', 'خصوم ثابتة', (select id from public.chart_accounts where code = '2'), 2, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('22', 'خصوم متداولة', (select id from public.chart_accounts where code = '2'), 2, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('32', 'مصاريف النشاط', (select id from public.chart_accounts where code = '3'), 2, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('41', 'ايرادات النشاط', (select id from public.chart_accounts where code = '4'), 2, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('111', 'العقــــــــــار', (select id from public.chart_accounts where code = '11'), 3, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('112', 'وسائل النقل والمواصلات', (select id from public.chart_accounts where code = '11'), 3, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('113', 'اثاث ومفروشات والديكورات', (select id from public.chart_accounts where code = '11'), 3, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('114', 'معدات واجهزة كهربائية والكترونية وعدد وادوات', (select id from public.chart_accounts where code = '11'), 3, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('121', 'الصناديــــــق', (select id from public.chart_accounts where code = '12'), 3, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('122', 'نقدية لدى البنوك', (select id from public.chart_accounts where code = '12'), 3, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('125', 'الذمم المدينة', (select id from public.chart_accounts where code = '12'), 3, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('211', 'حقوق الملكية', (select id from public.chart_accounts where code = '21'), 3, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('221', 'إلتزامات الاوراق المالية', (select id from public.chart_accounts where code = '22'), 3, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('222', 'الذمم الدائنة', (select id from public.chart_accounts where code = '22'), 3, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('223', 'حسابات المودعين', (select id from public.chart_accounts where code = '22'), 3, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('321', 'المصاريف  الادارية', (select id from public.chart_accounts where code = '32'), 3, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('322', 'مصاريف التامينات', (select id from public.chart_accounts where code = '32'), 3, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('323', 'مصاريف اخرى', (select id from public.chart_accounts where code = '32'), 3, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('411', 'ايرادات النشاط الجاري', (select id from public.chart_accounts where code = '41'), 3, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('11101', 'الاراضي', (select id from public.chart_accounts where code = '111'), 4, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('11201', 'السيـــــــارات', (select id from public.chart_accounts where code = '112'), 4, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('11301', 'اثـاث ومفروشـات والديكـورات', (select id from public.chart_accounts where code = '113'), 4, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('11401', 'المعــــــدات', (select id from public.chart_accounts where code = '114'), 4, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('11402', 'الاجهزة الكهربائية والالكترونية وعدد وادوات', (select id from public.chart_accounts where code = '114'), 4, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('12101', 'الصناديــــــق', (select id from public.chart_accounts where code = '121'), 4, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('12201', 'البنـــــــــــــوك', (select id from public.chart_accounts where code = '122'), 4, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('12211', 'اوراق قبض وشيكات تحت التحصيل', (select id from public.chart_accounts where code = '122'), 4, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('12501', 'مدينون مؤسسات وشركات', (select id from public.chart_accounts where code = '125'), 4, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('12502', 'عهد وسلف الموظفين', (select id from public.chart_accounts where code = '125'), 4, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('21101', 'راس المال والاحتياطي', (select id from public.chart_accounts where code = '211'), 4, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('21102', 'مجمع اهلاكات الاصول الثابتة', (select id from public.chart_accounts where code = '211'), 4, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('22103', 'اوراق الدفع و شيكات تحت التحصيل دائنة', (select id from public.chart_accounts where code = '221'), 4, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('22201', 'الدائنون', (select id from public.chart_accounts where code = '222'), 4, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('22202', 'دائنون افراد', (select id from public.chart_accounts where code = '222'), 4, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('22301', 'حسابات المودعين الجارية', (select id from public.chart_accounts where code = '223'), 4, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('32101', 'المرتبات والاجور وما في حكمها', (select id from public.chart_accounts where code = '321'), 4, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('32201', 'مصاريف وثائق التأمين', (select id from public.chart_accounts where code = '322'), 4, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('32301', 'مصاريف غير متعلقة بالنشاط', (select id from public.chart_accounts where code = '323'), 4, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('41101', 'ايرادات وثائق التأمين', (select id from public.chart_accounts where code = '411'), 4, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('1120101', 'السيارات الاداريـــــة', (select id from public.chart_accounts where code = '11201'), 5, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('1120102', 'سيارات النقــــل', (select id from public.chart_accounts where code = '11201'), 5, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('1130101', 'الاثــــــاث', (select id from public.chart_accounts where code = '11301'), 5, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('1130102', 'مفروشات', (select id from public.chart_accounts where code = '11301'), 5, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('1130103', 'الديكورات', (select id from public.chart_accounts where code = '11301'), 5, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('1140101', 'الاجهزة الكهربائية', (select id from public.chart_accounts where code = '11401'), 5, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('1140209', 'عدد وادوات', (select id from public.chart_accounts where code = '11402'), 5, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('1210101', 'الصندوق الرئيسي', (select id from public.chart_accounts where code = '12101'), 5, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('1250101', 'مؤسسة .......', (select id from public.chart_accounts where code = '12501'), 5, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('1250102', 'مؤسسة .......', (select id from public.chart_accounts where code = '12501'), 5, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('1250103', 'مؤسسة .......', (select id from public.chart_accounts where code = '12501'), 5, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('1250199', 'حسابات ذمم مدينة اخرى', (select id from public.chart_accounts where code = '12501'), 5, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('2110101', 'راس المال', (select id from public.chart_accounts where code = '21101'), 5, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('2110102', 'نتيجة النشاط', (select id from public.chart_accounts where code = '21101'), 5, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('2110103', 'الاحتياطيات', (select id from public.chart_accounts where code = '21101'), 5, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('2110104', 'جاري الشركاء', (select id from public.chart_accounts where code = '21101'), 5, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('2220101', 'شركات التامين', (select id from public.chart_accounts where code = '22201'), 5, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('2220201', 'حسابات وسيطة', (select id from public.chart_accounts where code = '22202'), 5, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('2230101', 'حسابات جارية نقدية', (select id from public.chart_accounts where code = '22301'), 5, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('3220101', 'مصاريف التأمين الصحي', (select id from public.chart_accounts where code = '32201'), 5, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('3220102', 'مصاريف تأمين الحياة الجماعي', (select id from public.chart_accounts where code = '32201'), 5, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('3220103', 'مصاريف تأمين التكافل الجماعي', (select id from public.chart_accounts where code = '32201'), 5, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('3220104', 'مصاريف التأمين من الحريق', (select id from public.chart_accounts where code = '32201'), 5, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('3220105', 'مصاريف التأمين على النقود', (select id from public.chart_accounts where code = '32201'), 5, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('3220106', 'مصاريف تأمين ضمان الأمانة', (select id from public.chart_accounts where code = '32201'), 5, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('3220107', 'مصاريف التأمين على السيارات', (select id from public.chart_accounts where code = '32201'), 5, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('3230101', 'مصاريف متنوعة', (select id from public.chart_accounts where code = '32301'), 5, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('4110101', 'ايرادات مشاركة أرباح الوثائق', (select id from public.chart_accounts where code = '41101'), 5, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('4110102', 'ايرادات وثائق التكافل الجماعي', (select id from public.chart_accounts where code = '41101'), 5, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('4110103', 'ايرادات............', (select id from public.chart_accounts where code = '41101'), 5, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('2220101001', 'المتحدة للتامين', (select id from public.chart_accounts where code = '2220101'), 6, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('2220101002', 'marb', (select id from public.chart_accounts where code = '2220101'), 6, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('2220101003', 'شركة أمان للتأمين', (select id from public.chart_accounts where code = '2220101'), 6, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('2220101004', 'العاملية للتامين الصحي', (select id from public.chart_accounts where code = '2220101'), 6, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('2220101005', 'شركة المتخصصة', (select id from public.chart_accounts where code = '2220101'), 6, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('2220101006', 'شركةصخر', (select id from public.chart_accounts where code = '2220101'), 6, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('2220101007', 'WDFAS', (select id from public.chart_accounts where code = '2220101'), 6, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('2220101008', 'EF', (select id from public.chart_accounts where code = '2220101'), 6, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('2220201001', 'حساب وسيط تعويضات الموظفين', (select id from public.chart_accounts where code = '2220201'), 6, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('2220201002', 'حساب وسيط طلب خدمة', (select id from public.chart_accounts where code = '2220201'), 6, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('2230101001', 'الشركة المتحدة للتامين - جاري', (select id from public.chart_accounts where code = '2230101'), 6, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('3220101001', 'مصاريف التأمين الصحي - المتحدة للتأمين', (select id from public.chart_accounts where code = '3220101'), 6, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('3220102001', 'مصاريف تأمين الحياة الجماعي - مأرب للتأمين', (select id from public.chart_accounts where code = '3220102'), 6, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('3220103001', 'مصاريف تأمين التكافل الجماعي - المتحدة للتأمين', (select id from public.chart_accounts where code = '3220103'), 6, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('3220104001', 'مصاريف التأمين من الحريق - مأرب للتأمين', (select id from public.chart_accounts where code = '3220104'), 6, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('3220105001', 'مصاريف التأمين على النقود - مأرب للتأمين', (select id from public.chart_accounts where code = '3220105'), 6, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('3220106001', 'مصاريف تأمين ضمان الأمانة - مأرب للتأمين', (select id from public.chart_accounts where code = '3220106'), 6, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('3220107001', 'مصاريف التأمين على السيارات - مأرب للتأمين', (select id from public.chart_accounts where code = '3220107'), 6, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('3230101001', 'فوارق الكسور', (select id from public.chart_accounts where code = '3230101'), 6, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('4110102001', 'ايرادات وثيقة التأمين الصحي التكافلي', (select id from public.chart_accounts where code = '4110102'), 6, 'دائن') on conflict (code) do nothing;

insert into public.payment_methods (code, name, method_type, account) values
  ('1', 'صندوق', 'صندوق', (select id from public.chart_accounts where code = '1210101')),
  ('2', 'جوالي', 'محفظة', null),
  ('3', 'بنك الكريمي', 'بنك', (select id from public.chart_accounts where code = '122'))
on conflict (code) do nothing;

insert into public.users (username, first_name, last_name, is_active, is_staff)
values ('admin', 'مدير', 'النظام', true, true)
on conflict (username) do nothing;

update public.payment_methods
set "user" = (select id from public.users where username = 'admin')
where "user" is null;

-- Level-6 leaf sub-accounts for opening balances (balances: level 6 only).
insert into public.chart_accounts (code, name, parent, level, nature) values ('1220101', 'حسابات البنوك', (select id from public.chart_accounts where code = '12201'), 5, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('1210101001', 'الصندوق الرئيسي — رصيد', (select id from public.chart_accounts where code = '1210101'), 6, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('1220101001', 'البنوك — رصيد', (select id from public.chart_accounts where code = '1220101'), 6, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('2110101001', 'رأس المال — رصيد', (select id from public.chart_accounts where code = '2110101'), 6, 'دائن') on conflict (code) do nothing;
-- Level-6 leaves for automatic journal posting (frontend/src/autoJournal.js):
-- department revenue, wallet, patient receivable, inventory, supplier
-- payable. Posting itself runs in the frontend through the REST API (one
-- balanced linked entry per document, updated on re-save, removed on
-- cancel/delete) so there are deliberately NO posting triggers here --
-- adding them would double-post every document.
insert into public.chart_accounts (code, name, parent, level, nature) values ('4110101001', 'إيرادات الحجوزات والعيادات — رصيد', (select id from public.chart_accounts where code = '4110101'), 6, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('4110101002', 'إيرادات المختبر والتحاليل — رصيد', (select id from public.chart_accounts where code = '4110101'), 6, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('4110101003', 'إيرادات الصيدلية — رصيد', (select id from public.chart_accounts where code = '4110101'), 6, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('4110101004', 'إيرادات الأشعة — رصيد', (select id from public.chart_accounts where code = '4110101'), 6, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('1210101002', 'المحافظ الإلكترونية — جوالي', (select id from public.chart_accounts where code = '1210101'), 6, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('1250101001', 'ذمم مرضى وعملاء — مستحقات', (select id from public.chart_accounts where code = '1250101'), 6, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('123', 'المخزون', (select id from public.chart_accounts where code = '12'), 3, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('12301', 'مخزون الأدوية والأصناف', (select id from public.chart_accounts where code = '123'), 4, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('1230101', 'مخزون الصيدلية والأصناف', (select id from public.chart_accounts where code = '12301'), 5, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('1230101001', 'مخزون الصيدلية والأصناف — رصيد', (select id from public.chart_accounts where code = '1230101'), 6, 'مدين') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('2220102', 'الموردون', (select id from public.chart_accounts where code = '22201'), 5, 'دائن') on conflict (code) do nothing;
insert into public.chart_accounts (code, name, parent, level, nature) values ('2220102001', 'ذمم موردين — مستحقات', (select id from public.chart_accounts where code = '2220102'), 6, 'دائن') on conflict (code) do nothing;
-- Point the seeded payment methods at level-6 leaves (they were seeded
-- against level-5/level-3 parents, which journal lines may not use).
-- Only rows still holding the original seed values are moved.
update public.payment_methods set account = (select id from public.chart_accounts where code = '1210101001')
where code = '1' and account = (select id from public.chart_accounts where code = '1210101');
update public.payment_methods set account = (select id from public.chart_accounts where code = '1220101001')
where code = '3' and account = (select id from public.chart_accounts where code = '122');
update public.payment_methods set account = (select id from public.chart_accounts where code = '1210101002')
where code = '2' and account is null;
-- Move earlier sample balances from level-5 parents to their level-6 leaves.
update public.account_balances b set account = leaf.id
from public.chart_accounts old_account
join public.chart_accounts leaf
  on leaf.code = old_account.code || '001' and leaf.level = 6
where b.account = old_account.id and b.note like 'رصيد افتتاحي نموذجي%'
  and old_account.code in ('1210101', '2110101')
  and not exists (select 1 from public.account_balances x
                  where x.account = leaf.id and x.fiscal_year = b.fiscal_year and x.currency = b.currency);
update public.account_balances b set account = leaf.id
from public.chart_accounts leaf
where leaf.code = '1220101001' and b.note like 'رصيد افتتاحي نموذجي%'
  and b.account = (select id from public.chart_accounts where code = '12201')
  and not exists (select 1 from public.account_balances x
                  where x.account = leaf.id and x.fiscal_year = b.fiscal_year and x.currency = b.currency);

-- Sample opening account balances (balanced per currency, editable in UI).
insert into public.account_balances (account, fiscal_year, currency, debit, credit, note)
select a.id, fy.id, c.id, v.debit, v.credit, 'رصيد افتتاحي نموذجي — عدّله من هنا'
from (values
  ('1210101001','YER',5000000,0),('1220101001','YER',15000000,0),('2110101001','YER',0,20000000),
  ('1210101001','SAR',20000,0),('1220101001','SAR',80000,0),('2110101001','SAR',0,100000),
  ('1210101001','USD',5000,0),('1220101001','USD',20000,0),('2110101001','USD',0,25000)
) as v(account_code, currency_code, debit, credit)
join public.chart_accounts a on a.code = v.account_code
join public.currencies c on c.code = v.currency_code
join public.fiscal_years fy on fy.code = '2026'
on conflict (account, fiscal_year, currency) do nothing;

commit;

-- Edge-case loop checks (idempotent): reject impossible money/quantities
-- on the live Supabase path too, not only in Django/frontend.
do $$ begin
  alter table currencies add constraint currencies_exchange_rate_positive
    check (exchange_rate > 0);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table account_balances add constraint account_balances_one_side
    check ((debit > 0) <> (credit > 0));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table journal_lines add constraint journal_lines_one_side
    check ((debit > 0) <> (credit > 0));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table lab_request_items add constraint lab_request_items_qty_positive
    check (quantity > 0);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table fiscal_years add constraint fiscal_years_dates_ordered
    check (end_date >= start_date);
exception when duplicate_object then null; end $$;

-- Inventory movement (idempotent): a dispensed pharmacy invoice decrements
-- medicines.quantity; an active purchase invoice increments items.quantity.
-- Editing/deleting a line, returning/cancelling/deactivating a pharmacy
-- invoice, or deactivating/deleting a purchase invoice reverses exactly the
-- old effect. Stock can never go negative: an oversell (or reversing a
-- purchase whose stock was already consumed) raises an Arabic error and
-- rolls the whole statement back. Existing rows are NOT retro-adjusted:
-- their quantity is the current stock when these triggers are installed.
create or replace function public.adjust_inventory_stock(
  p_table text, p_id bigint, p_delta numeric)
returns void language plpgsql as $$
declare current_qty numeric; product_name text;
begin
  if p_id is null or coalesce(p_delta, 0) = 0 then return; end if;
  if p_table = 'medicines' then
    select quantity, name_ar into current_qty, product_name
      from public.medicines where id = p_id for update;
  elsif p_table = 'items' then
    select quantity, name_ar into current_qty, product_name
      from public.items where id = p_id for update;
  else
    raise exception 'جدول مخزون غير معروف: %', p_table;
  end if;
  if not found then
    raise exception 'الصنف المرتبط بالمخزون غير موجود';
  end if;
  if current_qty + p_delta < 0 then
    if p_delta < 0 and p_table = 'medicines' then
      raise exception 'المخزون لا يكفي لصرف «%»: المتاح % والمطلوب %',
        product_name, current_qty, -p_delta;
    end if;
    raise exception 'لا يمكن إرجاع حركة «%» لأن المخزون سيصبح سالبًا (المتاح %، الإرجاع %)',
      product_name, current_qty, -p_delta;
  end if;
  if p_table = 'medicines' then
    update public.medicines set quantity = quantity + p_delta where id = p_id;
  else
    update public.items set quantity = quantity + p_delta where id = p_id;
  end if;
end;
$$;

create or replace function public.pharmacy_invoice_counted(
  p_status text, p_is_active boolean)
returns boolean language sql immutable as $$
  select coalesce(p_is_active, true)
     and coalesce(nullif(btrim(p_status), ''), 'مصروفة') = 'مصروفة'
$$;


-- Packets equivalent of a pharmacy line sold by كرتون/باكت/شريط/حبة/نص حبة.
create or replace function public.medicine_line_packets(
  p_medicine bigint, p_quantity numeric, p_unit text)
returns numeric language plpgsql stable as $$
declare med record;
begin
  select packets_per_carton, strips_per_packet, unit_contains,
         pills_per_strip into med
    from public.medicines where id = p_medicine;
  if not found then return coalesce(p_quantity, 0); end if;
  return coalesce(p_quantity, 0) * case coalesce(p_unit, 'باكت')
    when 'كرتون' then greatest(coalesce(med.packets_per_carton, 1), 1)
    when 'شريط' then 1.0 / greatest(
      coalesce(nullif(med.strips_per_packet, 0), med.unit_contains, 1), 1)
    when 'حبة' then 1.0 / (greatest(
        coalesce(nullif(med.strips_per_packet, 0), med.unit_contains, 1), 1)
      * greatest(coalesce(med.pills_per_strip, 1), 1))
    when 'نص حبة' then 0.5 / (greatest(
        coalesce(nullif(med.strips_per_packet, 0), med.unit_contains, 1), 1)
      * greatest(coalesce(med.pills_per_strip, 1), 1))
    else 1 end;
end;
$$;

create or replace function public.pharmacy_item_inventory()
returns trigger language plpgsql as $$
declare old_counted boolean := false; new_counted boolean := false;
begin
  if tg_op in ('INSERT', 'UPDATE') and coalesce(new.quantity, 0) <= 0 then
    raise exception 'كمية بند فاتورة الصيدلية يجب أن تكون أكبر من صفر';
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    select public.pharmacy_invoice_counted(status, is_active) into old_counted
      from public.pharmacy_invoices where id = old.invoice;
    -- Parent already gone means this delete is the invoice cascade; the
    -- invoice BEFORE DELETE trigger already restored every line.
    if old_counted then
      perform public.adjust_inventory_stock('medicines', old.medicine,
        public.medicine_line_packets(old.medicine, old.quantity, old.unit));
    end if;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    select public.pharmacy_invoice_counted(status, is_active) into new_counted
      from public.pharmacy_invoices where id = new.invoice;
    if new_counted then
      perform public.adjust_inventory_stock('medicines', new.medicine,
        -public.medicine_line_packets(new.medicine, new.quantity, new.unit));
    end if;
    return new;
  end if;
  return old;
end;
$$;

create or replace function public.pharmacy_invoice_inventory()
returns trigger language plpgsql as $$
declare line record;
begin
  if tg_op = 'DELETE' then
    if public.pharmacy_invoice_counted(old.status, old.is_active) then
      for line in
        select medicine,
               sum(public.medicine_line_packets(medicine, quantity, unit)) as qty
          from public.pharmacy_invoice_items
         where invoice = old.id group by medicine order by medicine
      loop
        perform public.adjust_inventory_stock('medicines', line.medicine, line.qty);
      end loop;
    end if;
    return old;
  end if;
  if public.pharmacy_invoice_counted(old.status, old.is_active)
     is distinct from public.pharmacy_invoice_counted(new.status, new.is_active) then
    for line in
      select medicine,
             sum(public.medicine_line_packets(medicine, quantity, unit)) as qty
        from public.pharmacy_invoice_items
       where invoice = old.id group by medicine order by medicine
    loop
      perform public.adjust_inventory_stock('medicines', line.medicine,
        case when public.pharmacy_invoice_counted(new.status, new.is_active)
             then -line.qty else line.qty end);
    end loop;
  end if;
  return new;
end;
$$;

create or replace function public.purchase_item_inventory()
returns trigger language plpgsql as $$
declare old_counted boolean := false; new_counted boolean := false;
begin
  if tg_op in ('INSERT', 'UPDATE') and coalesce(new.quantity, 0) <= 0 then
    raise exception 'كمية بند فاتورة الشراء يجب أن تكون أكبر من صفر';
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    select coalesce(is_active, true) into old_counted
      from public.purchase_invoices where id = old.invoice;
    -- Parent already gone means cascade delete; the invoice BEFORE DELETE
    -- trigger already reversed every line.
    if old_counted then
      perform public.adjust_inventory_stock('items', old.item, -old.quantity);
    end if;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    select coalesce(is_active, true) into new_counted
      from public.purchase_invoices where id = new.invoice;
    if new_counted then
      perform public.adjust_inventory_stock('items', new.item, new.quantity);
    end if;
    return new;
  end if;
  return old;
end;
$$;

create or replace function public.purchase_invoice_inventory()
returns trigger language plpgsql as $$
declare line record;
begin
  if tg_op = 'DELETE' then
    if coalesce(old.is_active, true) then
      for line in
        select item, sum(quantity) as qty
          from public.purchase_invoice_items
         where invoice = old.id group by item order by item
      loop
        perform public.adjust_inventory_stock('items', line.item, -line.qty);
      end loop;
    end if;
    return old;
  end if;
  if coalesce(old.is_active, true) is distinct from coalesce(new.is_active, true) then
    for line in
      select item, sum(quantity) as qty
        from public.purchase_invoice_items
       where invoice = old.id group by item order by item
    loop
      perform public.adjust_inventory_stock('items', line.item,
        case when coalesce(new.is_active, true) then line.qty else -line.qty end);
    end loop;
  end if;
  return new;
end;
$$;

drop trigger if exists pharmacy_invoice_items_inventory on public.pharmacy_invoice_items;
create trigger pharmacy_invoice_items_inventory
  after insert or update or delete on public.pharmacy_invoice_items
  for each row execute function public.pharmacy_item_inventory();
drop trigger if exists pharmacy_invoices_inventory on public.pharmacy_invoices;
create trigger pharmacy_invoices_inventory
  before update of status, is_active or delete on public.pharmacy_invoices
  for each row execute function public.pharmacy_invoice_inventory();
drop trigger if exists purchase_invoice_items_inventory on public.purchase_invoice_items;
create trigger purchase_invoice_items_inventory
  after insert or update or delete on public.purchase_invoice_items
  for each row execute function public.purchase_item_inventory();
drop trigger if exists purchase_invoices_inventory on public.purchase_invoices;
create trigger purchase_invoices_inventory
  before update of is_active or delete on public.purchase_invoices
  for each row execute function public.purchase_invoice_inventory();

-- Arabic clinic-name normalization: باطنية == باطنيه == الباطنية, so the
-- same clinic cannot be created twice under two spellings (the duplicate
-- would hide the doctors linked to the original record).
create or replace function public.normalize_arabic_name(value text)
returns text language sql immutable as $$
  select coalesce(string_agg(
    case when length(w) > 3 and w like 'ال%' then substr(w, 3) else w end,
    ' '), '')
  from unnest(regexp_split_to_array(
    regexp_replace(
      translate(lower(coalesce(value, '')),
        'إأآٱةىؤئ٠١٢٣٤٥٦٧٨٩', 'ااااهيوي0123456789'),
      '[ً-ٰٟـ]+', '', 'g'),
    '[^[:alnum:]]+')) as w
  where w <> '';
$$;
create or replace function public.reject_duplicate_clinic_name()
returns trigger language plpgsql as $$
declare existing text;
begin
  select name_ar into existing from public.clinics
   where id is distinct from new.id
     and public.normalize_arabic_name(name_ar) =
         public.normalize_arabic_name(new.name_ar)
     and public.normalize_arabic_name(new.name_ar) <> ''
   limit 1;
  if existing is not null then
    raise exception 'توجد عيادة بنفس الاسم «%» — اخترها من القائمة بدل إنشاء عيادة مكررة بكتابة مختلفة', existing;
  end if;
  return new;
end;
$$;
drop trigger if exists clinics_no_duplicate_name on public.clinics;
create trigger clinics_no_duplicate_name
  before insert or update of name_ar on public.clinics
  for each row execute function public.reject_duplicate_clinic_name();
