-- Run once in the Supabase SQL Editor.
-- This replaces the existing public upload/insert policies with user-scoped rules.

-- Replace the table's public metadata insert policy.
alter table public."ASL recordings" enable row level security;
drop policy if exists "Allow public metadata inserts" on public."ASL recordings";
grant insert on table public."ASL recordings" to authenticated;

create policy "Signers insert their own ASL recordings"
on public."ASL recordings"
for insert to authenticated
with check (auth.uid() = user_id);

-- Replace the policy that allowed public uploads to both buckets.
drop policy if exists "Allow public video uploads pgt9zy_0" on storage.objects;

create policy "Signers upload their own ASL videos"
on storage.objects
for insert to authenticated
with check (
  bucket_id = 'ASL videos'
  and (storage.foldername(name))[1] = auth.uid()::text
);

create policy "Signers upload their own MediaPipe landmarks"
on storage.objects
for insert to authenticated
with check (
  bucket_id = 'MediaPipe landmarks'
  and (storage.foldername(name))[1] = auth.uid()::text
);

-- Allow cleanup if the second upload or the database insert fails.
create policy "Signers remove their own ASL videos"
on storage.objects
for delete to authenticated
using (
  bucket_id = 'ASL videos'
  and (storage.foldername(name))[1] = auth.uid()::text
);

create policy "Signers remove their own MediaPipe landmarks"
on storage.objects
for delete to authenticated
using (
  bucket_id = 'MediaPipe landmarks'
  and (storage.foldername(name))[1] = auth.uid()::text
);
