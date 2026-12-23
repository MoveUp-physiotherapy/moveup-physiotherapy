BEGIN;

CREATE TABLE IF NOT EXISTS public.subscription_plans (
  code text PRIMARY KEY,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  monthly_price_paise integer,
  annual_price_paise integer,
  max_staff integer,
  max_patients integer,
  features jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_public boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT subscription_plans_code_format CHECK (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  CONSTRAINT subscription_plans_monthly_price_nonnegative CHECK (monthly_price_paise IS NULL OR monthly_price_paise >= 0),
  CONSTRAINT subscription_plans_annual_price_nonnegative CHECK (annual_price_paise IS NULL OR annual_price_paise >= 0),
  CONSTRAINT subscription_plans_limits_positive CHECK ((max_staff IS NULL OR max_staff > 0) AND (max_patients IS NULL OR max_patients > 0))
);

INSERT INTO public.subscription_plans (code, name, description, max_staff, max_patients, features)
VALUES
('starter','Starter','For an independent physiotherapist starting with digital practice management.',1,100,'{"patients":true,"appointments":true,"clinical_notes":true,"session_billing":true,"outcome_tracking":false,"team_management":false}'),
('solo','Solo Practice','For an established independent practice with clinical outcome tracking.',1,500,'{"patients":true,"appointments":true,"clinical_notes":true,"session_billing":true,"outcome_tracking":true,"team_management":false}'),
('clinic','Clinic','For a clinic managing a team and shared patient workflows.',15,2500,'{"patients":true,"appointments":true,"clinical_notes":true,"session_billing":true,"outcome_tracking":true,"team_management":true,"clinic_analytics":true}'),
('enterprise','Enterprise','For larger organisations requiring configurable limits and support.',NULL,NULL,'{"patients":true,"appointments":true,"clinical_notes":true,"session_billing":true,"outcome_tracking":true,"team_management":true,"clinic_analytics":true,"priority_support":true}')
ON CONFLICT (code) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description, max_staff=EXCLUDED.max_staff, max_patients=EXCLUDED.max_patients, features=EXCLUDED.features, updated_at=now();

CREATE TABLE IF NOT EXISTS public.workspace_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL UNIQUE REFERENCES public.workspaces(id) ON DELETE CASCADE,
  plan_code text NOT NULL REFERENCES public.subscription_plans(code) ON UPDATE CASCADE ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'trialing',
  billing_interval text NOT NULL DEFAULT 'monthly',
  currency_code text NOT NULL DEFAULT 'INR',
  unit_amount_paise integer,
  trial_ends_at timestamptz,
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  canceled_at timestamptz,
  provider text,
  provider_customer_id text,
  provider_subscription_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workspace_subscriptions_status_check CHECK (status IN ('trialing','active','past_due','canceled','expired','incomplete')),
  CONSTRAINT workspace_subscriptions_interval_check CHECK (billing_interval IN ('monthly','annual','custom')),
  CONSTRAINT workspace_subscriptions_currency_check CHECK (currency_code ~ '^[A-Z]{3}$'),
  CONSTRAINT workspace_subscriptions_amount_check CHECK (unit_amount_paise IS NULL OR unit_amount_paise >= 0),
  CONSTRAINT workspace_subscriptions_provider_check CHECK (provider IS NULL OR provider IN ('razorpay','manual')),
  CONSTRAINT workspace_subscriptions_period_check CHECK (current_period_end IS NULL OR current_period_start IS NULL OR current_period_end > current_period_start)
);

CREATE UNIQUE INDEX IF NOT EXISTS workspace_subscriptions_provider_id_uidx ON public.workspace_subscriptions(provider,provider_subscription_id) WHERE provider_subscription_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS workspace_subscriptions_status_period_idx ON public.workspace_subscriptions(status,current_period_end);

CREATE TABLE IF NOT EXISTS public.workspace_subscription_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  subscription_id uuid REFERENCES public.workspace_subscriptions(id) ON DELETE SET NULL,
  event_type text NOT NULL,
  provider_event_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workspace_subscription_events_type_check CHECK (char_length(trim(event_type)) BETWEEN 2 AND 80)
);
CREATE UNIQUE INDEX IF NOT EXISTS workspace_subscription_events_provider_event_uidx ON public.workspace_subscription_events(provider_event_id) WHERE provider_event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS workspace_subscription_events_workspace_created_idx ON public.workspace_subscription_events(workspace_id,created_at DESC);

ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_subscription_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.subscription_plans FROM anon,authenticated;
GRANT SELECT ON public.subscription_plans TO anon,authenticated;
CREATE POLICY subscription_plans_public_read ON public.subscription_plans FOR SELECT TO anon,authenticated USING (is_public=true AND is_active=true);
REVOKE ALL ON public.workspace_subscriptions FROM anon,authenticated;
GRANT SELECT ON public.workspace_subscriptions TO authenticated;
CREATE POLICY workspace_subscriptions_owner_read ON public.workspace_subscriptions FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.workspaces w WHERE w.id=workspace_subscriptions.workspace_id AND w.owner_user_id=(SELECT auth.uid())));
REVOKE ALL ON public.workspace_subscription_events FROM anon,authenticated;
GRANT SELECT ON public.workspace_subscription_events TO authenticated;
CREATE POLICY workspace_subscription_events_owner_read ON public.workspace_subscription_events FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.workspaces w WHERE w.id=workspace_subscription_events.workspace_id AND w.owner_user_id=(SELECT auth.uid())));

INSERT INTO public.workspace_subscriptions (workspace_id,plan_code,status,unit_amount_paise)
SELECT w.id,
 CASE WHEN w.subscription_tier='internal' THEN 'enterprise'
      WHEN w.subscription_tier IN ('free','starter') THEN 'starter'
      WHEN w.subscription_tier IN ('solo','clinic','enterprise') THEN w.subscription_tier
      ELSE 'starter' END,
 CASE WHEN w.subscription_status IN ('active','trialing','past_due','canceled','expired','incomplete') THEN w.subscription_status ELSE 'active' END,
 NULL
FROM public.workspaces w ON CONFLICT (workspace_id) DO NOTHING;

CREATE OR REPLACE FUNCTION app_private.provision_physio_workspace()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $function$
DECLARE v_workspace_id uuid;
BEGIN
 IF NEW.role='physiotherapist' AND NEW.workspace_id IS NULL THEN
  INSERT INTO public.workspaces(owner_user_id,name,subscription_tier,subscription_status)
  VALUES(NEW.id,COALESCE(NULLIF(TRIM(NEW.full_name),''),'Physiotherapist')||' Practice','starter','trialing')
  ON CONFLICT(owner_user_id) DO UPDATE SET owner_user_id=EXCLUDED.owner_user_id
  RETURNING id INTO v_workspace_id;
  NEW.workspace_id:=v_workspace_id;
  INSERT INTO public.workspace_subscriptions(workspace_id,plan_code,status)
  VALUES(v_workspace_id,'starter','trialing') ON CONFLICT(workspace_id) DO NOTHING;
 END IF;
 RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION app_private.provision_physio_workspace() FROM PUBLIC,anon,authenticated;

COMMIT;
