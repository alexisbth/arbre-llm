-- Trash: deleting a tree or a box never erases it at once. It goes to a trash where it stays 30 days and can be restored.
--
-- A tree: the column deleted_at is filled (empty = the tree is alive). A deleted tree keeps its name, so a new tree
-- never takes it while it is in the trash.
-- A box (with every box under it): moved out of data.nodes into data.trash, a list of
-- { box: id of the box deleted, at: when, nodes: the boxes taken out }. Everything that reads data.nodes (the plan,
-- the drawing, the counts) therefore never sees a deleted box, and restoring puts the boxes back.
-- The functions run with the caller's rights: row-level security applies, so a user only reaches their own trees.

alter table public.trees add column deleted_at timestamptz;
comment on column public.trees.deleted_at is 'When the tree was put in the trash; null while it is alive. Erased for good 30 days later.';

-- add_tree_node: a deleted tree takes no new box (same function as before, plus the deleted_at test)
create or replace function public.add_tree_node(tree_name text, node jsonb) returns text
language plpgsql security invoker set search_path = '' as $$
declare
  tapped text;
  nodes jsonb;
  chosen text;
begin
  select t.next_parent, t.data -> 'nodes' into tapped, nodes
    from public.trees as t
   where t.user_id = (select auth.uid()) and t.name = tree_name and t.deleted_at is null
     for update;
  if not found then return null; end if;

  chosen := case when exists (select 1 from jsonb_array_elements(nodes) as n where n ->> 'id' = tapped)
                 then tapped else node ->> 'parent' end;
  if not exists (select 1 from jsonb_array_elements(nodes) as n where n ->> 'id' = chosen) then return null; end if;

  update public.trees as t
     set data = jsonb_set(t.data, '{nodes}', nodes || jsonb_build_array(jsonb_set(node, '{parent}', to_jsonb(chosen)))),
         next_parent = null
   where t.user_id = (select auth.uid()) and t.name = tree_name;
  return chosen;
end
$$;

-- Puts a box and every box under it in the trash. Returns how many boxes were moved, or null when the tree or the box
-- does not exist. The first box of a tree ("root") cannot be deleted: delete the tree instead.
create function public.trash_tree_node(tree_name text, box text) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  nodes jsonb;
  removed jsonb;
  kept jsonb;
begin
  if box = 'root' then raise exception 'The first box cannot be deleted; delete the tree instead.'; end if;
  select t.data -> 'nodes' into nodes
    from public.trees as t
   where t.user_id = (select auth.uid()) and t.name = tree_name and t.deleted_at is null
     for update;
  if not found then return null; end if;
  if not exists (select 1 from jsonb_array_elements(nodes) as n where n ->> 'id' = box) then return null; end if;

  -- the box and all the boxes under it ("union" also stops a loop in a damaged tree)
  with recursive sub(id) as (
    select box
    union
    select n.e ->> 'id' from jsonb_array_elements(nodes) as n(e) join sub on n.e ->> 'parent' = sub.id
  ), parts as (
    select x.e, x.i, (x.e ->> 'id') in (select id from sub) as gone
      from jsonb_array_elements(nodes) with ordinality as x(e, i)
  )
  select coalesce(jsonb_agg(e order by i) filter (where gone), '[]'::jsonb),
         coalesce(jsonb_agg(e order by i) filter (where not gone), '[]'::jsonb)
    into removed, kept
    from parts;

  update public.trees as t
     set data = jsonb_set(jsonb_set(t.data, '{nodes}', kept), '{trash}',
                  coalesce(t.data -> 'trash', '[]'::jsonb)
                  || jsonb_build_array(jsonb_build_object('box', box, 'at', now(), 'nodes', removed))),
         next_parent = case when t.next_parent in (select r.e ->> 'id' from jsonb_array_elements(removed) as r(e))
                            then null else t.next_parent end
   where t.user_id = (select auth.uid()) and t.name = tree_name;
  return jsonb_array_length(removed);
end
$$;

-- Puts back a box taken out by trash_tree_node, with the boxes that were under it. When the box it hung from is gone
-- too, it goes under the first box. Returns how many boxes came back, or null when there is nothing to restore.
create function public.restore_tree_node(tree_name text, box text) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  d jsonb;
  entry jsonb;
  restored jsonb;
begin
  select t.data into d
    from public.trees as t
   where t.user_id = (select auth.uid()) and t.name = tree_name and t.deleted_at is null
     for update;
  if not found then return null; end if;
  select q.e into entry from jsonb_array_elements(d -> 'trash') as q(e) where q.e ->> 'box' = box limit 1;
  if entry is null then return null; end if;

  select jsonb_agg(
           case when r.x ->> 'id' = box
                     and not exists (select 1 from jsonb_array_elements(d -> 'nodes') as n(e) where n.e ->> 'id' = r.x ->> 'parent')
                then jsonb_set(r.x, '{parent}', '"root"'::jsonb) else r.x end
           order by r.i)
    into restored
    from jsonb_array_elements(entry -> 'nodes') with ordinality as r(x, i);

  update public.trees as t
     set data = jsonb_set(jsonb_set(d, '{nodes}', (d -> 'nodes') || restored), '{trash}',
                  coalesce((select jsonb_agg(q.e order by q.i)
                              from jsonb_array_elements(d -> 'trash') with ordinality as q(e, i)
                             where q.e ->> 'box' <> box), '[]'::jsonb))
   where t.user_id = (select auth.uid()) and t.name = tree_name;
  return jsonb_array_length(restored);
end
$$;

-- Erases for good what has been in the trash more than 30 days (the caller's trees and boxes only)
create function public.purge_trash() returns void
language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.trees as t
   where t.user_id = (select auth.uid()) and t.deleted_at < now() - interval '30 days';

  update public.trees as t
     set data = jsonb_set(t.data, '{trash}',
                  coalesce((select jsonb_agg(q.e order by q.i)
                              from jsonb_array_elements(t.data -> 'trash') with ordinality as q(e, i)
                             where (q.e ->> 'at')::timestamptz >= now() - interval '30 days'), '[]'::jsonb))
   where t.user_id = (select auth.uid())
     and jsonb_typeof(t.data -> 'trash') = 'array'
     and exists (select 1 from jsonb_array_elements(t.data -> 'trash') as q(e)
                  where (q.e ->> 'at')::timestamptz < now() - interval '30 days');
end
$$;

revoke execute on function public.trash_tree_node(text, text) from public, anon;
revoke execute on function public.restore_tree_node(text, text) from public, anon;
revoke execute on function public.purge_trash() from public, anon;
grant execute on function public.trash_tree_node(text, text) to authenticated;
grant execute on function public.restore_tree_node(text, text) to authenticated;
grant execute on function public.purge_trash() to authenticated;
