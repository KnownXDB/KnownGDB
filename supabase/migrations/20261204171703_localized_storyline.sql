begin;
alter table catalog.metadata_localizations add column storyline text;
create or replace function catalog.metadata_document(target uuid) returns jsonb
language sql stable security invoker set search_path=pg_catalog as $$
select jsonb_build_object('primaryLanguage',r.primary_language,'originalTitle',r.original_title,'gameType',r.game_type,
  'localizations',coalesce((select jsonb_agg(jsonb_build_object('language',l.language,'title',l.title,'summary',l.summary,'description',l.description,'storyline',l.storyline,'aliases',coalesce((select jsonb_agg(a.title order by a.title) from catalog.metadata_aliases a where a.revision_id=l.revision_id and a.language=l.language),'[]'::jsonb)) order by l.language) from catalog.metadata_localizations l where l.revision_id=r.id),'[]'::jsonb),
  'releases',coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'platformId',v.platform_id,'edition',v.edition,'region',v.region,'announcedDate',v.announced_date,'releaseDate',v.release_date,'status',v.status,'availability',v.availability,'storeUrl',v.store_url) order by v.id) from catalog.metadata_releases v where v.revision_id=r.id),'[]'::jsonb),
  'credits',coalesce((select jsonb_agg(jsonb_build_object('organizationId',c.organization_id,'role',c.role,'releaseId',c.release_id,'region',c.region) order by c.id) from catalog.metadata_credits c where c.revision_id=r.id),'[]'::jsonb),
  'languages',coalesce((select jsonb_agg(jsonb_build_object('language',l.language,'releaseId',l.release_id,'interface',l.interface,'subtitles',l.subtitles,'audio',l.audio) order by l.id) from catalog.metadata_languages l where l.revision_id=r.id),'[]'::jsonb),
  'classifications',coalesce((select jsonb_agg(c.term_id order by c.term_id) from catalog.metadata_classifications c where c.revision_id=r.id),'[]'::jsonb))
from catalog.game_metadata_revisions r where r.id=target;
$$;
create or replace function public.save_game_metadata(p_actor uuid,p_session uuid,p_game uuid,p_expected uuid,p_data jsonb,p_source text,p_confidence numeric,p_reason text) returns uuid
language plpgsql security definer set search_path=pg_catalog as $$
declare previous catalog.game_metadata_revisions; target uuid; item jsonb; alias jsonb; term_kind text;
begin
  if not public.admin_check(p_actor,p_session) then raise insufficient_privilege; end if;
  perform 1 from catalog.games where id=p_game for update;
  if not found then raise no_data_found; end if;
  select * into previous from catalog.game_metadata_revisions where game_id=p_game order by sequence desc limit 1;
  if previous.id is distinct from p_expected then raise serialization_failure; end if;
  if jsonb_typeof(p_data)<>'object' or jsonb_typeof(p_data->'localizations')<>'array' or jsonb_array_length(p_data->'localizations') not between 1 and 8
    or jsonb_typeof(p_data->'releases')<>'array' or jsonb_array_length(p_data->'releases')>50
    or jsonb_typeof(p_data->'credits')<>'array' or jsonb_array_length(p_data->'credits')>50
    or jsonb_typeof(p_data->'languages')<>'array' or jsonb_array_length(p_data->'languages')>100
    or jsonb_typeof(p_data->'classifications')<>'array' or jsonb_array_length(p_data->'classifications')>80
  then raise invalid_parameter_value; end if;
  insert into catalog.game_metadata_revisions(game_id,sequence,primary_language,original_title,game_type,source,confidence,reason,created_by)
  values(p_game,coalesce(previous.sequence,0)+1,p_data->>'primaryLanguage',p_data->>'originalTitle',p_data->>'gameType',p_source,p_confidence,p_reason,p_actor) returning id into target;
  for item in select value from jsonb_array_elements(p_data->'localizations') loop
    if item ? 'storyline' and jsonb_typeof(item->'storyline') not in ('string','null') then raise invalid_parameter_value; end if;
    insert into catalog.metadata_localizations(revision_id,language,title,summary,description,storyline)
    values(target,item->>'language',item->>'title',item->>'summary',item->>'description',
      case when item ? 'storyline' then item->>'storyline' else (select previous_localization.storyline from catalog.metadata_localizations previous_localization where previous_localization.revision_id=previous.id and previous_localization.language=item->>'language') end);
    if jsonb_typeof(item->'aliases')<>'array' or jsonb_array_length(item->'aliases')>20 then raise invalid_parameter_value; end if;
    for alias in select value from jsonb_array_elements(item->'aliases') loop
      insert into catalog.metadata_aliases values(target,item->>'language',alias#>>'{}');
    end loop;
  end loop;
  if not exists(select 1 from catalog.metadata_localizations where revision_id=target and language=p_data->>'primaryLanguage') then raise check_violation; end if;
  for item in select value from jsonb_array_elements(p_data->'releases') loop
    insert into catalog.metadata_releases(revision_id,id,platform_id,edition,region,announced_date,release_date,status,availability,store_url)
    values(target,(item->>'id')::uuid,(item->>'platformId')::uuid,item->>'edition',item->>'region',item->>'announcedDate',item->>'releaseDate',item->>'status',item->>'availability',item->>'storeUrl');
  end loop;
  for item in select value from jsonb_array_elements(p_data->'credits') loop
    insert into catalog.metadata_credits(revision_id,organization_id,role,release_id,region)
    values(target,(item->>'organizationId')::uuid,item->>'role',(item->>'releaseId')::uuid,item->>'region');
  end loop;
  for item in select value from jsonb_array_elements(p_data->'languages') loop
    insert into catalog.metadata_languages(revision_id,language,release_id,interface,subtitles,audio)
    values(target,item->>'language',(item->>'releaseId')::uuid,(item->>'interface')::boolean,(item->>'subtitles')::boolean,(item->>'audio')::boolean);
  end loop;
  for item in select value from jsonb_array_elements(p_data->'classifications') loop
    select kind into term_kind from catalog.metadata_terms where id=(item#>>'{}')::uuid;
    insert into catalog.metadata_classifications values(target,(item#>>'{}')::uuid,term_kind);
  end loop;
  insert into catalog.audit_events(actor_id,game_id,action,metadata) values(p_actor,p_game,'update',jsonb_build_object('operation','metadata_saved','revision',target,'reason',p_reason));
  return target;
end $$;
create or replace function public.integration_save_metadata(p_hash text,p_client uuid,p_game uuid,p_expected uuid,p_data jsonb,p_source text,p_confidence numeric,p_reason text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare cred catalog.integration_credentials; prior catalog.integration_metadata_operations; previous catalog.game_metadata_revisions; target uuid; item jsonb; alias jsonb; term_kind text; digest text;
begin
 select * into cred from catalog.integration_credentials where key_hash=p_hash and 'catalog:write'=any(string_to_array(scope,'+')) and revoked_at is null and (expires_at is null or expires_at>clock_timestamp()) for update;
 if not found or not exists(select 1 from catalog.admin_members where user_id=cred.created_by and active and role='super_admin') then return jsonb_build_object('status','denied'); end if;
 if p_client is null or p_game is null or coalesce(length(trim(p_source)),0) not between 1 and 2000 or coalesce(length(trim(p_reason)),0) not between 1 and 2000 or p_confidence is null or p_confidence not between 0 and 1 or p_confidence <> round(p_confidence,3) then raise invalid_parameter_value; end if;
 digest:=encode(sha256(convert_to(jsonb_build_object('gameId',p_game,'expectedRevisionId',p_expected,'data',p_data,'source',p_source,'confidence',p_confidence,'reason',p_reason)::text,'UTF8')),'hex');
 select * into prior from catalog.integration_metadata_operations where credential_id=cred.id and client_id=p_client;
 if found then if prior.request_hash<>digest then raise unique_violation; end if; return jsonb_build_object('status','existing','revisionId',prior.revision_id); end if;
  perform 1 from catalog.games where id=p_game for update;
  if not found then raise no_data_found; end if;
  select * into previous from catalog.game_metadata_revisions where game_id=p_game order by sequence desc limit 1;
  if previous.id is distinct from p_expected then raise serialization_failure; end if;
  if jsonb_typeof(p_data)<>'object' or jsonb_typeof(p_data->'localizations')<>'array' or jsonb_array_length(p_data->'localizations') not between 1 and 8
    or jsonb_typeof(p_data->'releases')<>'array' or jsonb_array_length(p_data->'releases')>50
    or jsonb_typeof(p_data->'credits')<>'array' or jsonb_array_length(p_data->'credits')>50
    or jsonb_typeof(p_data->'languages')<>'array' or jsonb_array_length(p_data->'languages')>100
    or jsonb_typeof(p_data->'classifications')<>'array' or jsonb_array_length(p_data->'classifications')>80
  then raise invalid_parameter_value; end if;
  insert into catalog.game_metadata_revisions(game_id,sequence,primary_language,original_title,game_type,source,confidence,reason,created_by)
  values(p_game,coalesce(previous.sequence,0)+1,p_data->>'primaryLanguage',p_data->>'originalTitle',p_data->>'gameType',p_source,p_confidence,p_reason,cred.created_by) returning id into target;
  for item in select value from jsonb_array_elements(p_data->'localizations') loop
    if item ? 'storyline' and jsonb_typeof(item->'storyline') not in ('string','null') then raise invalid_parameter_value; end if;
    insert into catalog.metadata_localizations(revision_id,language,title,summary,description,storyline)
    values(target,item->>'language',item->>'title',item->>'summary',item->>'description',
      case when item ? 'storyline' then item->>'storyline' else (select previous_localization.storyline from catalog.metadata_localizations previous_localization where previous_localization.revision_id=previous.id and previous_localization.language=item->>'language') end);
    if jsonb_typeof(item->'aliases')<>'array' or jsonb_array_length(item->'aliases')>20 then raise invalid_parameter_value; end if;
    for alias in select value from jsonb_array_elements(item->'aliases') loop
      insert into catalog.metadata_aliases values(target,item->>'language',alias#>>'{}');
    end loop;
  end loop;
  if not exists(select 1 from catalog.metadata_localizations where revision_id=target and language=p_data->>'primaryLanguage') then raise check_violation; end if;
  for item in select value from jsonb_array_elements(p_data->'releases') loop
    insert into catalog.metadata_releases(revision_id,id,platform_id,edition,region,announced_date,release_date,status,availability,store_url)
    values(target,(item->>'id')::uuid,(item->>'platformId')::uuid,item->>'edition',item->>'region',item->>'announcedDate',item->>'releaseDate',item->>'status',item->>'availability',item->>'storeUrl');
  end loop;
  for item in select value from jsonb_array_elements(p_data->'credits') loop
    insert into catalog.metadata_credits(revision_id,organization_id,role,release_id,region)
    values(target,(item->>'organizationId')::uuid,item->>'role',(item->>'releaseId')::uuid,item->>'region');
  end loop;
  for item in select value from jsonb_array_elements(p_data->'languages') loop
    insert into catalog.metadata_languages(revision_id,language,release_id,interface,subtitles,audio)
    values(target,item->>'language',(item->>'releaseId')::uuid,(item->>'interface')::boolean,(item->>'subtitles')::boolean,(item->>'audio')::boolean);
  end loop;
  for item in select value from jsonb_array_elements(p_data->'classifications') loop
    select kind into term_kind from catalog.metadata_terms where id=(item#>>'{}')::uuid;
    insert into catalog.metadata_classifications values(target,(item#>>'{}')::uuid,term_kind);
  end loop;
  insert into catalog.audit_events(actor_id,game_id,action,metadata) values(cred.created_by,p_game,'update',jsonb_build_object('operation','integration_metadata_saved','revision',target,'reason',p_reason,'credentialId',cred.id,'clientId',p_client));
  insert into catalog.integration_metadata_operations(credential_id,client_id,request_hash,game_id,revision_id) values(cred.id,p_client,digest,p_game,target);
  return jsonb_build_object('status','created','revisionId',target);
end $$;
notify pgrst,'reload schema';
commit;
