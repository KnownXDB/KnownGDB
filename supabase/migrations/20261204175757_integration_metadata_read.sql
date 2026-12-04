begin;
create function public.integration_read_game_metadata(p_hash text,p_game uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare r catalog.game_metadata_revisions; approved uuid; baseline jsonb;
begin
 if not exists(select 1 from catalog.integration_credentials c join catalog.admin_members a on a.user_id=c.created_by where c.key_hash=p_hash and 'catalog:write'=any(string_to_array(c.scope,'+')) and c.revoked_at is null and (c.expires_at is null or c.expires_at>clock_timestamp()) and a.active and a.role='super_admin') then return jsonb_build_object('status','denied'); end if;
 if not exists(select 1 from catalog.games where id=p_game) then return jsonb_build_object('status','not_found'); end if;
 select * into r from catalog.game_metadata_revisions where game_id=p_game order by sequence desc limit 1;
 select id into approved from catalog.game_metadata_revisions where game_id=p_game and status='approved' order by sequence desc limit 1;
 select jsonb_build_object('title',title,'language',language,'description',coalesce(description,''),'source',source_reference,
   'localizations',(select jsonb_agg(jsonb_build_object('language',l.language,'title',l.title,'summary','','description',coalesce(l.description,''),'aliases','[]'::jsonb) order by l.language) from catalog.game_localizations l where l.game_id=p_game)) into baseline from catalog.game_localizations where game_id=p_game and is_primary;
 return jsonb_build_object('status','ok','revision',case when r.id is null then null else jsonb_build_object('id',r.id,'sequence',r.sequence,'status',r.status,'createdAt',r.created_at,'source',r.source,'confidence',r.confidence,'reason',r.reason,'data',catalog.metadata_document(r.id)) end,'approvedRevisionId',approved,'baseline',baseline);
end $$;
revoke all on function public.integration_read_game_metadata(text,uuid) from public,anon,authenticated;
grant execute on function public.integration_read_game_metadata(text,uuid) to service_role;
commit;
