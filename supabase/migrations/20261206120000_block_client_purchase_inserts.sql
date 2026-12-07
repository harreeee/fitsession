-- Clients must not write to client_purchases directly.
--
-- The client_purchases_client_insert_own policy let a signed-in client insert
-- rows for their own client record with any price, session_count, amount_paid
-- or status (including 'paid'), straight through the Supabase REST API.
--
-- The app never relies on it: /api/client/purchase-plan creates the pending
-- request with the service role, using the plan's own price and session count.
-- Clients keep read access to their own purchases (client_purchases_client_select_own).
drop policy if exists client_purchases_client_insert_own on public.client_purchases;
