-- Sharing a tree with another person, read-only ("read") or with editing ("edit").
--
-- Nothing changes for the owner: the table trees and its four "Own trees" rules stay as they are, and so do the functions
-- add_tree_node, trash_tree_node, restore_tree_node, erase_trashed_box and purge_trash. A guest has NO direct access to
-- trees (no rule lets them read or write a row): they only go through the functions below, which check the right at every
-- call and never hand out the trash. So a guest calling the database API directly can do no more than these functions allow.
--
-- A tree shared with you is named "name@code": name = the tree's name, code = the first 8 characters of its owner's id.
-- The sign "@" cannot be part of a real tree name (see the check on trees.name), so it never clashes with your own trees.
--
-- How the guest is recognized: the owner gives an e-mail address. The guest signs in with that address (the sign-in code
-- proves the mailbox is theirs), sees the invitation (my_invitations) and accepts it (accept_share), which checks that
-- the confirmed e-mail of the signed-in account is the one invited, then records the account. Until then: no access.
--
-- What each right allows:
--   owner : everything, as before, plus inviting, changing a right and removing a person (share_tree, delete on tree_shares)
--   edit  : read the tree, add boxes, put boxes in the trash, take back the boxes THEY put in the trash
--   read  : read the tree
-- Not allowed to a guest: the trash of the owner, erasing for good, deleting or renaming the tree, sharing it, the
-- "Next question here" mark (it belongs to the owner).

-- A tree row is identified by (id, user_id) too, so that a share cannot name a tree that is not its owner's
alter table public.trees add constraint trees_id_user_id_key unique (id, user_id);

create table public.tree_shares (
  id uuid primary key default gen_random_uuid(),
  tree_id uuid not null,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  invited_email text not null
    check (invited_email = lower(invited_email) and char_length(invited_email) <= 254 and invited_email ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
  guest_id uuid references auth.users (id) on delete cascade,            -- empty until the invitation is accepted
  role text not null check (role in ('read', 'edit')),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  foreign key (tree_id, owner_id) references public.trees (id, user_id) on delete cascade,
  unique (tree_id, invited_email),
  check ((guest_id is null) = (accepted_at is null)),
  check (guest_id is distinct from owner_id)
);
comment on table public.tree_shares is 'Trees shared with another person: one row per tree and invited e-mail address. The guest is known once the invitation is accepted.';
create unique index tree_shares_one_row_per_guest on public.tree_shares (tree_id, guest_id) where guest_id is not null;
create index tree_shares_by_guest on public.tree_shares (guest_id) where guest_id is not null;
create index tree_shares_by_owner on public.tree_shares (owner_id);

-- Rules for the table: the owner sees and removes the rows of their trees; a guest sees and removes their own accepted row
-- (leaving the tree). Nobody writes to the table directly: rows are made and changed by share_tree and accept_share only.
alter table public.tree_shares enable row level security;
create policy "Shares: owner reads" on public.tree_shares for select to authenticated using ((select auth.uid()) = owner_id);
create policy "Shares: guest reads" on public.tree_shares for select to authenticated using ((select auth.uid()) = guest_id);
create policy "Shares: owner removes" on public.tree_shares for delete to authenticated using ((select auth.uid()) = owner_id);
create policy "Shares: guest leaves" on public.tree_shares for delete to authenticated using ((select auth.uid()) = guest_id);
revoke all on public.tree_shares from anon, authenticated;
grant select, delete on public.tree_shares to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- Owner: invite someone, or change the right of someone already invited. Returns the id of the share.
-- security definer: it writes to tree_shares, which nobody writes to directly; it checks by itself that the caller owns the tree.
create function public.share_tree(tree_name text, invited text, share_role text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  mail text := lower(btrim(coalesce(invited, '')));
  tid uuid;
  sid uuid;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if share_role is null or share_role not in ('read', 'edit') then raise exception 'The right must be "read" or "edit".'; end if;
  if char_length(mail) > 254 or mail !~ '^[^@[:space:]]+@[^@[:space:]]+$' then
    raise exception 'This does not look like an e-mail address.';
  end if;
  select t.id into tid from public.trees as t where t.user_id = me and t.name = tree_name and t.deleted_at is null;
  if tid is null then raise exception 'No tree named "%".', tree_name; end if;
  if mail = lower(coalesce((select u.email from auth.users as u where u.id = me), '')) then
    raise exception 'You cannot share a tree with yourself.';
  end if;
  if not exists (select 1 from public.tree_shares as s where s.tree_id = tid and s.invited_email = mail)
     and (select count(*) from public.tree_shares as s where s.owner_id = me) >= 100 then
    raise exception 'Too many people invited (100 at most).';
  end if;
  insert into public.tree_shares as s (tree_id, owner_id, invited_email, role)
    values (tid, me, mail, share_role)
    on conflict (tree_id, invited_email) do update set role = excluded.role
    returning s.id into sid;
  return sid;
end
$$;

-- Guest: the invitations waiting for the signed-in account (matched on its confirmed e-mail address).
-- Gives the owner's e-mail address, so the guest knows who is inviting them.
create function public.my_invitations()
returns table (share_id uuid, owner_email text, tree_name text, share_role text, invited_at timestamptz)
language sql security definer stable set search_path = '' as $$
  select s.id, o.email::text, t.name, s.role, s.created_at
    from public.tree_shares as s
    join public.trees as t on t.id = s.tree_id and t.deleted_at is null
    join auth.users as o on o.id = s.owner_id
   where s.guest_id is null
     and s.invited_email = (select lower(u.email) from auth.users as u
                             where u.id = (select auth.uid()) and u.email_confirmed_at is not null)
   order by s.created_at desc
$$;

-- Guest: accepts an invitation. Returns the shared tree's name ("name@code"). The e-mail of the account must be confirmed
-- and be the one invited; an invitation can be accepted once.
create function public.accept_share(share uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  mail text;
  tid uuid;
  handle text;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  select lower(u.email) into mail from auth.users as u where u.id = me and u.email_confirmed_at is not null;
  if mail is null then raise exception 'No invitation for you with this number.'; end if;
  update public.tree_shares as s set guest_id = me, accepted_at = now()
   where s.id = share and s.guest_id is null and s.invited_email = mail and s.owner_id <> me
     and exists (select 1 from public.trees as t where t.id = s.tree_id and t.deleted_at is null)
  returning s.tree_id into tid;
  if tid is null then raise exception 'No invitation for you with this number.'; end if;
  select t.name || '@' || left(replace(t.user_id::text, '-', ''), 8) into handle from public.trees as t where t.id = tid;
  return handle;
end
$$;

-- Guest: leaves a shared tree, or turns down an invitation. Returns false when there was nothing to remove.
create function public.leave_share(share uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  mail text;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  select lower(u.email) into mail from auth.users as u where u.id = me and u.email_confirmed_at is not null;
  delete from public.tree_shares as s
   where s.id = share and (s.guest_id = me or (s.guest_id is null and s.invited_email = mail));
  return found;
end
$$;

-- Guest: the trees shared with the signed-in account (invitations accepted)
create function public.shared_trees()
returns table (handle text, tree_name text, owner_email text, share_role text, boxes integer, changed timestamptz, share_id uuid)
language sql security definer stable set search_path = '' as $$
  select t.name || '@' || left(replace(t.user_id::text, '-', ''), 8), t.name, o.email::text, s.role,
         jsonb_array_length(t.data -> 'nodes'), t.updated_at, s.id
    from public.tree_shares as s
    join public.trees as t on t.id = s.tree_id and t.deleted_at is null
    join auth.users as o on o.id = t.user_id
   where s.guest_id = (select auth.uid())
   order by t.name
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Internal: the tree a handle ("name@code") points to, for the signed-in guest. Raises an error, always the same one
-- whether the tree does not exist or is not shared with the caller. need_edit: the right must be "edit".
-- Not callable from the database API (see the revokes at the end).
create function public.shared_tree_id(handle text, need_edit boolean) returns uuid
language plpgsql security definer stable set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  v_name text;
  v_code text;
  v_tree uuid;
  v_role text;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if handle is null or handle !~ '^[[:alnum:]_-]{1,100}@[0-9a-f]{8}$' then raise exception 'No shared tree "%".', handle; end if;
  v_name := split_part(handle, '@', 1);
  v_code := split_part(handle, '@', 2);
  begin
    select t.id, s.role into strict v_tree, v_role
      from public.tree_shares as s
      join public.trees as t on t.id = s.tree_id
     where s.guest_id = me and t.name = v_name and t.deleted_at is null
       and left(replace(t.user_id::text, '-', ''), 8) = v_code;
  exception when no_data_found or too_many_rows then
    raise exception 'No shared tree "%".', handle;
  end;
  if need_edit and v_role <> 'edit' then raise exception 'This tree is shared with you read-only.'; end if;
  return v_tree;
end
$$;

-- Guest: reads a shared tree. The trash and the owner's "Next question here" mark are left out.
-- tree_name is the handle ("name@code"), named like that so that the connector calls these functions like the owner's.
create function public.read_shared_tree(tree_name text)
returns table (tree_data jsonb, changed timestamptz, share_role text, owner_email text)
language sql security definer stable set search_path = '' as $$
  select t.data - 'trash', t.updated_at, s.role, o.email::text
    from public.trees as t
    join public.tree_shares as s on s.tree_id = t.id and s.guest_id = (select auth.uid())
    join auth.users as o on o.id = t.user_id
   where t.id = public.shared_tree_id(tree_name, false)
$$;

-- Editor: adds one box. Same job as add_tree_node, but the owner's "Next question here" mark is neither used nor cleared, and the
-- box is rebuilt here from the fields it may have (nothing else gets in), with the editor's e-mail as author.
-- Returns the parent used, or null when the parent box does not exist.
create function public.add_shared_node(tree_name text, node jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  tid uuid := public.shared_tree_id(tree_name, true);
  v_nodes jsonb;
  v_mail text;
  v_clean jsonb;
begin
  if jsonb_typeof(node) is distinct from 'object' then raise exception 'Invalid box.'; end if;
  if jsonb_typeof(node -> 'id') is distinct from 'string' or (node ->> 'id') !~ '^[[:alnum:]_-]{1,100}$' or node ->> 'id' = 'root' then
    raise exception 'Invalid box id.';
  end if;
  if jsonb_typeof(node -> 'parent') is distinct from 'string' or (node ->> 'parent') !~ '^[[:alnum:]_-]{1,100}$' then
    raise exception 'Invalid parent.';
  end if;
  if jsonb_typeof(node -> 'q') is distinct from 'string' or char_length(node ->> 'q') not between 1 and 100000 then raise exception 'Invalid question.'; end if;
  if jsonb_typeof(node -> 'a') is distinct from 'string' or char_length(node ->> 'a') not between 1 and 100000 then raise exception 'Invalid answer.'; end if;
  if jsonb_typeof(node -> 'sum') is distinct from 'string' or char_length(node ->> 'sum') not between 1 and 100000 then raise exception 'Invalid summary.'; end if;
  if jsonb_typeof(node -> 'kw') is distinct from 'string' or char_length(node ->> 'kw') not between 1 and 30 then raise exception 'Invalid keyword.'; end if;
  if node ? 'ico' and (jsonb_typeof(node -> 'ico') is distinct from 'string' or char_length(node ->> 'ico') > 8) then raise exception 'Invalid emoji.'; end if;

  select t.data -> 'nodes' into v_nodes from public.trees as t where t.id = tid and t.deleted_at is null for update;
  if not found then raise exception 'No shared tree "%".', tree_name; end if;
  if jsonb_array_length(v_nodes) >= 10000 then raise exception 'This tree is full (10000 boxes).'; end if;
  if exists (select 1 from jsonb_array_elements(v_nodes) as n(e) where n.e ->> 'id' = node ->> 'id') then
    raise exception 'This box id is already used.';
  end if;
  if not exists (select 1 from jsonb_array_elements(v_nodes) as n(e) where n.e ->> 'id' = node ->> 'parent') then return null; end if;

  select lower(u.email) into v_mail from auth.users as u where u.id = me;
  v_clean := jsonb_build_object('id', node ->> 'id', 'parent', node ->> 'parent', 'q', node ->> 'q', 'a', node ->> 'a',
    'kw', node ->> 'kw', 'sum', node ->> 'sum', 'ico', coalesce(node ->> 'ico', ''), 'by', 'MCP', 'author', v_mail);
  update public.trees as t set data = jsonb_set(t.data, '{nodes}', v_nodes || jsonb_build_array(v_clean)) where t.id = tid;
  return node ->> 'parent';
end
$$;

-- Editor: puts one box in the trash, like trash_tree_node (the boxes under it move up to its parent). The entry in the trash
-- notes who deleted it (by_guest): an editor can only take back what they deleted themselves.
create function public.trash_shared_node(tree_name text, box text) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  tid uuid := public.shared_tree_id(tree_name, true);
  v_nodes jsonb;
  v_target jsonb;
  v_up text;
  v_kids jsonb;
  v_kept jsonb;
begin
  if box = 'root' then raise exception 'The first box cannot be deleted.'; end if;
  select t.data -> 'nodes' into v_nodes from public.trees as t where t.id = tid and t.deleted_at is null for update;
  if not found then return null; end if;
  select n.e into v_target from jsonb_array_elements(v_nodes) as n(e) where n.e ->> 'id' = box limit 1;
  if v_target is null then return null; end if;

  v_up := coalesce(v_target ->> 'parent', 'root');
  select coalesce(jsonb_agg(n.e ->> 'id'), '[]'::jsonb) into v_kids
    from jsonb_array_elements(v_nodes) as n(e) where n.e ->> 'parent' = box and n.e ->> 'id' <> box;
  select coalesce(jsonb_agg(case when n.e ->> 'parent' = box then jsonb_set(n.e, '{parent}', to_jsonb(v_up)) else n.e end order by n.i), '[]'::jsonb)
    into v_kept
    from jsonb_array_elements(v_nodes) with ordinality as n(e, i)
   where n.e ->> 'id' <> box;

  update public.trees as t
     set data = jsonb_set(jsonb_set(t.data, '{nodes}', v_kept), '{trash}',
                  coalesce(t.data -> 'trash', '[]'::jsonb)
                  || jsonb_build_array(jsonb_build_object('box', box, 'at', now(), 'nodes', jsonb_build_array(v_target),
                                                          'children', v_kids, 'by_guest', me::text))),
         next_parent = case when t.next_parent = box then null else t.next_parent end
   where t.id = tid;
  return 1;
end
$$;

-- Editor: takes back a box that THEY put in the trash (same job as restore_tree_node). Returns how many boxes came back,
-- or null when there is nothing of theirs to restore.
create function public.restore_shared_node(tree_name text, box text) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  tid uuid := public.shared_tree_id(tree_name, true);
  d jsonb;
  entry jsonb;
  restored jsonb;
  up text;
  kids jsonb;
  live jsonb;
begin
  select t.data into d from public.trees as t where t.id = tid and t.deleted_at is null for update;
  if not found then return null; end if;
  select q.e into entry from jsonb_array_elements(coalesce(d -> 'trash', '[]'::jsonb)) as q(e)
   where q.e ->> 'box' = box and q.e ->> 'by_guest' = me::text limit 1;
  if entry is null then return null; end if;

  select r.x ->> 'parent' into up from jsonb_array_elements(entry -> 'nodes') as r(x) where r.x ->> 'id' = box limit 1;
  if up is null or not exists (select 1 from jsonb_array_elements(d -> 'nodes') as n(e) where n.e ->> 'id' = up) then up := 'root'; end if;
  kids := coalesce(entry -> 'children', '[]'::jsonb);

  select jsonb_agg(case when r.x ->> 'id' = box then jsonb_set(r.x, '{parent}', to_jsonb(up)) else r.x end order by r.i)
    into restored
    from jsonb_array_elements(entry -> 'nodes') with ordinality as r(x, i);

  select coalesce(jsonb_agg(case when n.e ->> 'parent' = up
                                  and exists (select 1 from jsonb_array_elements_text(kids) as k(id) where k.id = n.e ->> 'id')
                                 then jsonb_set(n.e, '{parent}', to_jsonb(box)) else n.e end order by n.i), '[]'::jsonb)
    into live
    from jsonb_array_elements(d -> 'nodes') with ordinality as n(e, i);

  update public.trees as t
     set data = jsonb_set(jsonb_set(d, '{nodes}', live || restored), '{trash}',
                  coalesce((select jsonb_agg(q.e order by q.i)
                              from jsonb_array_elements(d -> 'trash') with ordinality as q(e, i)
                             where not (q.e ->> 'box' = box and q.e ->> 'by_guest' = me::text)), '[]'::jsonb))
   where t.id = tid;
  return jsonb_array_length(restored);
end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Who may call what. In Supabase, new functions are open to anon and authenticated by default, so every function is
-- closed to everybody first, then opened to signed-in users only where meant. shared_tree_id is never opened:
-- the other functions call it with the rights of their owner.
revoke execute on function public.share_tree(text, text, text) from public, anon, authenticated;
revoke execute on function public.my_invitations() from public, anon, authenticated;
revoke execute on function public.accept_share(uuid) from public, anon, authenticated;
revoke execute on function public.leave_share(uuid) from public, anon, authenticated;
revoke execute on function public.shared_trees() from public, anon, authenticated;
revoke execute on function public.shared_tree_id(text, boolean) from public, anon, authenticated;
revoke execute on function public.read_shared_tree(text) from public, anon, authenticated;
revoke execute on function public.add_shared_node(text, jsonb) from public, anon, authenticated;
revoke execute on function public.trash_shared_node(text, text) from public, anon, authenticated;
revoke execute on function public.restore_shared_node(text, text) from public, anon, authenticated;
grant execute on function public.share_tree(text, text, text) to authenticated;
grant execute on function public.my_invitations() to authenticated;
grant execute on function public.accept_share(uuid) to authenticated;
grant execute on function public.leave_share(uuid) to authenticated;
grant execute on function public.shared_trees() to authenticated;
grant execute on function public.read_shared_tree(text) to authenticated;
grant execute on function public.add_shared_node(text, jsonb) to authenticated;
grant execute on function public.trash_shared_node(text, text) to authenticated;
grant execute on function public.restore_shared_node(text, text) to authenticated;
