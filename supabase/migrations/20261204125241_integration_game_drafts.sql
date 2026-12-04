begin;
create table catalog.integration_draft_operations (
  credential_id uuid not null references catalog.integration_credentials(id),
  client_id uuid not null,
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  game_id uuid not null references catalog.games(id),
  created_at timestamptz not null default now(),
  primary key (credential_id, client_id)
);
alter table catalog.integration_draft_operations enable row level security;
revoke all on catalog.integration_draft_operations from public,anon,authenticated;
grant select,insert on catalog.integration_draft_operations to service_role;
create function public.integration_create_game_draft(p_hash text,p_client uuid,p_data jsonb) returns jsonb
language plpgsql security invoker set search_path=pg_catalog as $$
declare cred catalog.integration_credentials; prior catalog.integration_draft_operations; target uuid; digest text; draft_title text; lang text; ident jsonb; actor uuid;
begin
 select * into cred from catalog.integration_credentials where key_hash=p_hash and 'catalog:write'=any(string_to_array(scope,'+')) and revoked_at is null and (expires_at is null or expires_at>clock_timestamp()) for update;
 if not found then return jsonb_build_object('status','denied'); end if;
 actor:=cred.created_by;
 if not exists(select 1 from catalog.admin_members where user_id=actor and active and role='super_admin') then return jsonb_build_object('status','denied'); end if;
 if p_client is null or jsonb_typeof(p_data) is distinct from 'object' or (select count(*) from jsonb_object_keys(p_data))<>6 or not (p_data ?& array['title','language','source','sourceKind','itemType','identity']) then raise invalid_parameter_value; end if;
 draft_title:=p_data->>'title';lang:=p_data->>'language';ident:=p_data->'identity';
 if coalesce(length(trim(draft_title)),0) not between 1 and 300 or draft_title<>trim(draft_title) or coalesce(lang,'') !~ '^[a-z]{2,3}(-[a-z0-9]{2,8})*$' or lang='und' or coalesce(length(trim(p_data->>'source')),0) not between 1 and 2000 or p_data->>'source' !~ '^https://[^/@[:space:]]+(/[^[:space:]]*)?$' or coalesce(p_data->>'sourceKind','') not in ('official_store_page','official_api','publisher_page','partner_export','manual_official_review') or coalesce(p_data->>'itemType','') not in ('game','demo','playtest','dlc','expansion','standalone_expansion','remake','remaster','compilation','edition','bundle','season_pass','soundtrack') or jsonb_typeof(ident) is distinct from 'object' or (select count(*) from jsonb_object_keys(ident))<>4 or not (ident ?& array['provider','namespace','kind','value']) or coalesce(ident->>'provider','') !~ '^[a-z0-9]+([_-][a-z0-9]+)*$' or coalesce(ident->>'namespace','') !~ '^[a-z0-9]+([._-][a-z0-9]+)*$' or coalesce(ident->>'kind','') !~ '^[a-z0-9]+([._-][a-z0-9]+)*$' or coalesce(length(trim(ident->>'value')),0) not between 1 and 500 or ident->>'value' ~ '[[:cntrl:]]' then raise invalid_parameter_value; end if;
 digest:=encode(sha256(convert_to(p_data::text,'UTF8')),'hex');
 select * into prior from catalog.integration_draft_operations where credential_id=cred.id and client_id=p_client;
 if found then if prior.request_hash<>digest then raise unique_violation; end if; return jsonb_build_object('status','existing','gameId',prior.game_id); end if;
 perform pg_advisory_xact_lock(hashtextextended(lower(draft_title),1));
 perform pg_advisory_xact_lock(hashtextextended((ident->>'namespace')||':'||lower(trim(ident->>'value')),0));
 lock table catalog.game_localizations,catalog.external_identities in share row exclusive mode;
 if exists(select 1 from catalog.game_localizations where lower(trim(game_localizations.title))=lower(draft_title) and language=lang) or exists(select 1 from catalog.external_identities where provider=ident->>'provider' and namespace=ident->>'namespace' and identifier_kind=ident->>'kind' and normalized_value=lower(trim(ident->>'value')) and evidence_status<>'rejected') then raise unique_violation; end if;
 insert into catalog.games(item_type) values(p_data->>'itemType') returning id into target;
 insert into catalog.game_localizations(game_id,language,title,is_primary,source_reference,confidence,moderation_status) values(target,lang,draft_title,true,p_data->>'source',0,'in_review');
 insert into catalog.external_identities(game_id,provider,namespace,identifier_kind,value,scope,source_kind,source_reference,evidence_status,confidence) values(target,ident->>'provider',ident->>'namespace',ident->>'kind',ident->>'value','catalog_item',p_data->>'sourceKind',p_data->>'source','in_review',0);
 insert into catalog.integration_draft_operations(credential_id,client_id,request_hash,game_id) values(cred.id,p_client,digest,target);
 insert into catalog.audit_events(actor_id,game_id,action,metadata) values(actor,target,'create',jsonb_build_object('operation','integration_draft_created','credentialId',cred.id,'clientId',p_client));
 return jsonb_build_object('status','created','gameId',target);
end $$;
revoke all on function public.integration_create_game_draft(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.integration_create_game_draft(text,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
