-- Editing a box: from the drawing, the user changes the keyword, the question and the answer of one box.
--
-- Two things are added inside the box itself (its JSON in data.nodes), so no new table and no new column:
--   rev  = how many times the box was changed from the drawing (absent = 0). An edit carries the rev the drawing saw: if the
--          box moved on since (the same user edited it from another assistant or another window), the edit is refused
--          instead of overwriting the newer text.
--   prev = the version before the last change, { kw, q, a, at }: one version only, each edit replaces it. It is what
--          "Undo" puts back. It goes away with the box (trash, then purge) and is never sent to the assistant.
-- The summary and the emoji are not touched. The first box ("root") cannot be edited: its keyword is the tree's title.
-- The functions run with the caller's rights: row-level security applies, so a user only reaches their own trees.

-- Changes the keyword, question and answer of a box. Returns the new rev, or null when the tree or the box does not exist.
create or replace function public.edit_tree_node(tree_name text, box text, new_kw text, new_q text, new_a text, expected_rev integer)
returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  nodes jsonb;
  target jsonb;
  current_rev integer;
  changed jsonb;
begin
  if box = 'root' then raise exception 'The first box cannot be edited.'; end if;
  select t.data -> 'nodes' into nodes
    from public.trees as t
   where t.user_id = (select auth.uid()) and t.name = tree_name and t.deleted_at is null
     for update;
  if not found then return null; end if;
  select n.e into target from jsonb_array_elements(nodes) as n(e) where n.e ->> 'id' = box limit 1;
  if target is null then return null; end if;

  current_rev := coalesce((target ->> 'rev')::integer, 0);
  if current_rev <> expected_rev then
    raise exception 'This box was changed somewhere else. Reload the tree, then edit it again.';
  end if;

  changed := jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(target,
               '{kw}', to_jsonb(new_kw)), '{q}', to_jsonb(new_q)), '{a}', to_jsonb(new_a)), '{rev}', to_jsonb(current_rev + 1)),
               '{prev}', jsonb_build_object('kw', coalesce(target -> 'kw', '""'::jsonb), 'q', coalesce(target -> 'q', '""'::jsonb),
                                            'a', coalesce(target -> 'a', '""'::jsonb), 'at', now()));

  update public.trees as t
     set data = jsonb_set(t.data, '{nodes}',
                  (select jsonb_agg(case when n.e ->> 'id' = box then changed else n.e end order by n.i)
                     from jsonb_array_elements(nodes) with ordinality as n(e, i)))
   where t.user_id = (select auth.uid()) and t.name = tree_name and t.deleted_at is null;
  return current_rev + 1;
end
$$;

-- Puts back the version kept in "prev" (the "Undo" after an edit) and removes "prev". Returns the new rev, or null when the tree
-- or the box does not exist, or when the box has no previous version.
create or replace function public.undo_edit_tree_node(tree_name text, box text, expected_rev integer) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  nodes jsonb;
  target jsonb;
  current_rev integer;
  changed jsonb;
begin
  select t.data -> 'nodes' into nodes
    from public.trees as t
   where t.user_id = (select auth.uid()) and t.name = tree_name and t.deleted_at is null
     for update;
  if not found then return null; end if;
  select n.e into target from jsonb_array_elements(nodes) as n(e) where n.e ->> 'id' = box limit 1;
  if target is null then return null; end if;
  if target #> '{prev,kw}' is null or target #> '{prev,q}' is null or target #> '{prev,a}' is null then return null; end if;

  current_rev := coalesce((target ->> 'rev')::integer, 0);
  if current_rev <> expected_rev then
    raise exception 'This box was changed somewhere else. Reload the tree, then try again.';
  end if;

  changed := jsonb_set(jsonb_set(jsonb_set(jsonb_set(target,
               '{kw}', target #> '{prev,kw}'), '{q}', target #> '{prev,q}'), '{a}', target #> '{prev,a}'),
               '{rev}', to_jsonb(current_rev + 1)) - 'prev';

  update public.trees as t
     set data = jsonb_set(t.data, '{nodes}',
                  (select jsonb_agg(case when n.e ->> 'id' = box then changed else n.e end order by n.i)
                     from jsonb_array_elements(nodes) with ordinality as n(e, i)))
   where t.user_id = (select auth.uid()) and t.name = tree_name and t.deleted_at is null;
  return current_rev + 1;
end
$$;

revoke execute on function public.edit_tree_node(text, text, text, text, text, integer) from public, anon;
revoke execute on function public.undo_edit_tree_node(text, text, integer) from public, anon;
grant execute on function public.edit_tree_node(text, text, text, text, text, integer) to authenticated;
grant execute on function public.undo_edit_tree_node(text, text, integer) to authenticated;
