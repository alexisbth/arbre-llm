-- Deleting a box no longer takes the boxes under it: they stay in the tree and move up to the parent of the deleted box,
-- so the chain is kept (A > B > C becomes A > C). A box of the first level has the first box ("root") as its parent: its
-- children become boxes of the first level.
-- The trash entry keeps the deleted box and the ids of its children ({ box, at, nodes: [the box], children: [ids] }), so that
-- restoring puts the box back under its parent and hangs its children under it again. Entries made by the earlier version
-- of this function (a box with all the boxes under it, no "children" list) are restored as before.

-- Puts one box in the trash. Returns 1, or null when the tree or the box does not exist. The first box ("root") that
-- every tree starts with cannot be deleted: delete the tree instead.
create or replace function public.trash_tree_node(tree_name text, box text) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  nodes jsonb;
  target jsonb;
  up text;
  kids jsonb;
  kept jsonb;
begin
  if box = 'root' then raise exception 'The first box cannot be deleted; delete the tree instead.'; end if;
  select t.data -> 'nodes' into nodes
    from public.trees as t
   where t.user_id = (select auth.uid()) and t.name = tree_name and t.deleted_at is null
     for update;
  if not found then return null; end if;
  select n.e into target from jsonb_array_elements(nodes) as n(e) where n.e ->> 'id' = box limit 1;
  if target is null then return null; end if;

  up := coalesce(target ->> 'parent', 'root');
  select coalesce(jsonb_agg(n.e ->> 'id'), '[]'::jsonb) into kids
    from jsonb_array_elements(nodes) as n(e) where n.e ->> 'parent' = box and n.e ->> 'id' <> box;
  select coalesce(jsonb_agg(case when n.e ->> 'parent' = box then jsonb_set(n.e, '{parent}', to_jsonb(up)) else n.e end order by n.i), '[]'::jsonb)
    into kept
    from jsonb_array_elements(nodes) with ordinality as n(e, i)
   where n.e ->> 'id' <> box;

  update public.trees as t
     set data = jsonb_set(jsonb_set(t.data, '{nodes}', kept), '{trash}',
                  coalesce(t.data -> 'trash', '[]'::jsonb)
                  || jsonb_build_array(jsonb_build_object('box', box, 'at', now(), 'nodes', jsonb_build_array(target), 'children', kids))),
         next_parent = case when t.next_parent = box then null else t.next_parent end
   where t.user_id = (select auth.uid()) and t.name = tree_name;
  return 1;
end
$$;

-- Puts a box back, under its parent (under the first box when that parent is gone too), and hangs its children under it again
-- (the ones still under that parent). Returns how many boxes came back, or null when there is nothing to restore.
create or replace function public.restore_tree_node(tree_name text, box text) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  d jsonb;
  entry jsonb;
  restored jsonb;
  up text;
  kids jsonb;
  live jsonb;
begin
  select t.data into d
    from public.trees as t
   where t.user_id = (select auth.uid()) and t.name = tree_name and t.deleted_at is null
     for update;
  if not found then return null; end if;
  select q.e into entry from jsonb_array_elements(d -> 'trash') as q(e) where q.e ->> 'box' = box limit 1;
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
                             where q.e ->> 'box' <> box), '[]'::jsonb))
   where t.user_id = (select auth.uid()) and t.name = tree_name;
  return jsonb_array_length(restored);
end
$$;
