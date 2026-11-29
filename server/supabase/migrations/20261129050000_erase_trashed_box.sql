-- Erases one box from the trash of a tree for good (the "Delete forever" button of the trash list).
-- Only that entry of the trash goes: the tree and the other trashed boxes are not touched.
-- Returns 1, or null when the tree or the trashed box does not exist.
create or replace function public.erase_trashed_box(tree_name text, box text) returns integer
language plpgsql security invoker set search_path = '' as $$
begin
  update public.trees as t
     set data = jsonb_set(t.data, '{trash}',
                  coalesce((select jsonb_agg(q.e order by q.i)
                              from jsonb_array_elements(t.data -> 'trash') with ordinality as q(e, i)
                             where q.e ->> 'box' <> box), '[]'::jsonb))
   where t.user_id = (select auth.uid()) and t.name = tree_name and t.deleted_at is null
     and exists (select 1 from jsonb_array_elements(coalesce(t.data -> 'trash', '[]'::jsonb)) as q(e) where q.e ->> 'box' = box);
  if not found then return null; end if;
  return 1;
end
$$;

revoke execute on function public.erase_trashed_box(text, text) from public, anon;
grant execute on function public.erase_trashed_box(text, text) to authenticated;
