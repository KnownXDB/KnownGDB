reset role;
insert into auth.sessions(id,user_id) values('00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000001');
set local role service_role;
do $$
declare actor uuid:='00000000-0000-4000-8000-000000000001'; session uuid:='00000000-0000-4000-8000-000000000091'; client uuid:='00000000-0000-4000-8000-000000000092'; game uuid; revision uuid; response jsonb; data jsonb; long_text text:=repeat('áñ'||E'\n',12000);
begin
 perform public.create_catalog_scoped_credential(actor,session,'Metadata fixture',repeat('f',64),'kgsvc_abc1234',null,'Test',true,true);
 response:=public.integration_create_game_draft(repeat('f',64),'00000000-0000-4000-8000-000000000093','{"title":"Revision fixture","language":"en","source":"https://example.invalid/game","sourceKind":"official_api","itemType":"game","identity":{"provider":"example","namespace":"example.id","kind":"game_id","value":"96"}}');
 game:=(response->>'gameId')::uuid;
 data:=jsonb_build_object('primaryLanguage','en','originalTitle','Revision fixture','gameType','game','localizations',jsonb_build_array(jsonb_build_object('language','en','title','Revision fixture','summary',long_text,'description',long_text,'aliases','[]'::jsonb)),'credits','[]'::jsonb,'releases','[]'::jsonb,'languages','[]'::jsonb,'classifications','[]'::jsonb);
 assert public.integration_save_metadata(repeat('a',64),client,game,null,data,'Source',0.8,'Test')->>'status'='denied';
 response:=public.integration_save_metadata(repeat('f',64),client,game,null,data,'Source',0.8,'Test');
 assert response->>'status'='created'; revision:=(response->>'revisionId')::uuid;
 assert (select status from catalog.game_metadata_revisions where id=revision)='pending';
 assert (select summary from catalog.metadata_localizations where revision_id=revision)=long_text;
 assert (select description from catalog.metadata_localizations where revision_id=revision)=long_text;
 assert (select status from catalog.games where id=game)='draft';
 response:=public.integration_save_metadata(repeat('f',64),client,game,null,data,'Source',0.8,'Test');
 assert response->>'status'='existing' and (response->>'revisionId')::uuid=revision;
 begin perform public.integration_save_metadata(repeat('f',64),client,game,null,data,'Source',0.8,'Changed');raise exception 'Different retry accepted'; exception when unique_violation then null; end;
 begin perform public.integration_save_metadata(repeat('f',64),'00000000-0000-4000-8000-000000000094',game,null,data,'Source',0.8,'Test');raise exception 'Stale revision accepted'; exception when serialization_failure then null; end;
 update catalog.integration_credentials set revoked_at=now() where key_hash=repeat('f',64);
 assert public.integration_save_metadata(repeat('f',64),client,game,null,data,'Source',0.8,'Test')->>'status'='denied';
end $$;
reset role;
set local role anon;
do $$ begin
 begin perform public.integration_save_metadata(null,null,null,null,'{}',null,null,null);raise exception 'Anonymous execution allowed';exception when insufficient_privilege then null;end;
end $$;
reset role;
