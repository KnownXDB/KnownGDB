reset role;
insert into auth.sessions(id,user_id) values('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-000000000001');
set local role service_role;
do $$
declare actor uuid:='00000000-0000-4000-8000-000000000001'; session uuid:='00000000-0000-4000-8000-0000000000a1'; transfer uuid; game uuid; revision uuid; long_text text:=repeat('abcdefghij',110000); data text; bytes bytea; part bytea; result jsonb; i integer;
begin
 perform public.create_catalog_scoped_credential(actor,session,'Combined',repeat('a',64),'kgsvc_abc1234',null,'Fixture',false,true);
 perform public.create_catalog_scoped_credential(actor,session,'Other',repeat('b',64),'kgsvc_abc1234',null,'Fixture',false,true);
 perform public.create_catalog_scoped_credential(actor,session,'No text',repeat('c',64),'kgsvc_abc1234',null,'Fixture',false,false);
 perform public.create_text_transfer_credential(actor,session,'Text only',repeat('d',64),'kgsvc_abc1234',null,'Fixture');
 data:=jsonb_build_object('primaryLanguage','en','originalTitle','Fixture','gameType','game','localizations',jsonb_build_array(jsonb_build_object('language','en','title','Fixture','summary',long_text,'description',long_text,'storyline',long_text,'aliases','[]'::jsonb)),'credits','[]'::jsonb,'releases','[]'::jsonb,'languages','[]'::jsonb,'classifications','[]'::jsonb)::text;
 bytes:=convert_to(data,'UTF8');
 result:=public.stage_text_transfer(repeat('a',64),'create',null,'00000000-0000-4000-8000-0000000000a2',octet_length(bytes),encode(sha256(bytes),'hex'),null,null,null);
 transfer:=(result->>'id')::uuid;
 assert public.integration_read_metadata_transfer(repeat('a',64),transfer)->>'status'='unavailable';
 for i in 0..ceil(octet_length(bytes)::numeric/262144)::integer-1 loop
   part:=substring(bytes from i*262144+1 for 262144);
   perform public.stage_text_transfer(repeat('a',64),'chunk',transfer,null,null,null,i,part,encode(sha256(part),'hex'));
 end loop;
 perform public.stage_text_transfer(repeat('a',64),'complete',transfer,null,null,null,null,null,null);
 result:=public.integration_read_metadata_transfer(repeat('a',64),transfer);
 assert result->>'status'='complete' and result->>'content'=data and (result->>'byteLength')::integer=octet_length(bytes) and result->>'sha256'=encode(sha256(bytes),'hex');
 game:=(public.integration_create_game_draft(repeat('a',64),'00000000-0000-4000-8000-0000000000a3','{"title":"Fixture","language":"en","source":"https://example.invalid/game","sourceKind":"official_api","itemType":"game","identity":{"provider":"example","namespace":"example.id","kind":"game_id","value":"42"}}')->>'gameId')::uuid;
 revision:=(public.integration_save_metadata(repeat('a',64),'00000000-0000-4000-8000-0000000000a4',game,null,(result->>'content')::jsonb,'Fixture source',0.8,'Fixture')->>'revisionId')::uuid;
 assert (select summary from catalog.metadata_localizations where revision_id=revision)=long_text;
 assert (select description from catalog.metadata_localizations where revision_id=revision)=long_text;
 assert (select storyline from catalog.metadata_localizations where revision_id=revision)=long_text;
 assert public.integration_read_metadata_transfer(repeat('b',64),transfer)->>'status'='unavailable';
 assert public.integration_read_metadata_transfer(repeat('c',64),transfer)->>'status'='denied';
 assert public.integration_read_metadata_transfer(repeat('d',64),transfer)->>'status'='denied';
 update catalog.admin_members set role='moderator' where user_id=actor;
 assert public.integration_read_metadata_transfer(repeat('a',64),transfer)->>'status'='denied';
 update catalog.admin_members set role='super_admin' where user_id=actor;
 update catalog.text_transfers set expires_at=now()-interval '1 second' where id=transfer;
 assert public.integration_read_metadata_transfer(repeat('a',64),transfer)->>'status'='unavailable';
 result:=public.stage_text_transfer(repeat('a',64),'create',null,'00000000-0000-4000-8000-0000000000a5',octet_length(bytes),encode(sha256(bytes),'hex'),null,null,null);
 transfer:=(result->>'id')::uuid;
 for i in 0..ceil(octet_length(bytes)::numeric/262144)::integer-1 loop
   part:=substring(bytes from i*262144+1 for 262144);
   perform public.stage_text_transfer(repeat('a',64),'chunk',transfer,null,null,null,i,part,encode(sha256(part),'hex'));
 end loop;
 perform public.stage_text_transfer(repeat('a',64),'complete',transfer,null,null,null,null,null,null);
 result:=public.integration_read_metadata_transfer(repeat('a',64),transfer);
 result:=public.integration_save_metadata(repeat('a',64),'00000000-0000-4000-8000-0000000000a4',game,null,(result->>'content')::jsonb,'Fixture source',0.8,'Fixture');
 assert result->>'status'='existing' and (result->>'revisionId')::uuid=revision;
 update catalog.text_transfer_chunks set data=decode('00','hex') where transfer_id=transfer and chunk_index=0;
 begin perform public.integration_read_metadata_transfer(repeat('a',64),transfer);raise exception 'Corrupt transfer accepted';exception when check_violation then null;end;
 update catalog.integration_credentials set revoked_at=now() where key_hash=repeat('a',64);
 assert public.integration_read_metadata_transfer(repeat('a',64),transfer)->>'status'='denied';
end $$;
reset role;
set local role anon;
do $$ begin
 begin perform public.integration_read_metadata_transfer(repeat('a',64),null);raise exception 'Anonymous access allowed';exception when insufficient_privilege then null;end;
end $$;
reset role;
