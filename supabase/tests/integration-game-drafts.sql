reset role;
insert into auth.sessions(id,user_id) values('00000000-0000-4000-8000-000000000071','00000000-0000-4000-8000-000000000001');
set local role service_role;
do $$
declare actor uuid:='00000000-0000-4000-8000-000000000001'; session uuid:='00000000-0000-4000-8000-000000000071'; request_id uuid:='00000000-0000-4000-8000-000000000072'; data jsonb:='{"title":"Example racing title","language":"en","source":"https://example.invalid/games/42","sourceKind":"official_api","itemType":"game","identity":{"provider":"example","namespace":"example.game_id","kind":"game_id","value":"42"}}'; result jsonb; target uuid;
begin
 perform public.create_catalog_scoped_credential(actor,session,'Draft fixture',repeat('d',64),'kgsvc_abc1234',null,'Test',false,false);
 assert public.integration_create_game_draft(repeat('a',64),request_id,data)->>'status'='denied';
 result:=public.integration_create_game_draft(repeat('d',64),request_id,data);
 assert result->>'status'='created'; target:=(result->>'gameId')::uuid;
 assert (select status from catalog.games where id=target)='draft';
 assert (select moderation_status from catalog.game_localizations where game_id=target)='in_review';
 assert (select evidence_status from catalog.external_identities where game_id=target)='in_review';
 result:=public.integration_create_game_draft(repeat('d',64),request_id,data);
 assert result->>'status'='existing' and (result->>'gameId')::uuid=target;
 begin perform public.integration_create_game_draft(repeat('d',64),request_id,jsonb_set(data,'{title}','"Changed"'));raise exception 'Different request accepted'; exception when unique_violation then null; end;
 begin perform public.integration_create_game_draft(repeat('d',64),'00000000-0000-4000-8000-000000000073',data);raise exception 'Duplicate accepted'; exception when unique_violation then null; end;
 begin perform public.integration_create_game_draft(repeat('d',64),'00000000-0000-4000-8000-000000000074',jsonb_set(data,'{title}','"Another title"'));raise exception 'Duplicate identity accepted'; exception when unique_violation then null; end;
 begin perform public.integration_create_game_draft(repeat('d',64),'00000000-0000-4000-8000-000000000075',jsonb_set(data,'{identity,value}','"43"'));raise exception 'Duplicate title accepted'; exception when unique_violation then null; end;
 assert (select count(*) from catalog.integration_draft_operations)=1;
 update catalog.admin_members set role='moderator' where user_id=actor;
 assert public.integration_create_game_draft(repeat('d',64),request_id,data)->>'status'='denied';
 update catalog.admin_members set role='super_admin' where user_id=actor;
 update catalog.integration_credentials set revoked_at=now() where key_hash=repeat('d',64);
 assert public.integration_create_game_draft(repeat('d',64),request_id,data)->>'status'='denied';
end $$;
reset role;
set local role anon;
do $$ begin
 begin perform public.integration_create_game_draft(repeat('d',64),null,'{}');raise exception 'Anonymous execution allowed'; exception when insufficient_privilege then null; end;
end $$;
reset role;
