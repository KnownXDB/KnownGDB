begin;
-- Only the API service may read an already completed transfer. A credential must
-- independently hold both permissions and own the transfer being read.
create function public.integration_read_metadata_transfer(p_hash text,p_transfer uuid) returns jsonb
language plpgsql security invoker set search_path=pg_catalog as $$
declare cred catalog.integration_credentials; transfer catalog.text_transfers; bytes bytea; chunk_count integer;
begin
 select * into cred from catalog.integration_credentials where key_hash=p_hash and 'catalog:write'=any(string_to_array(scope,'+')) and 'intake:text'=any(string_to_array(scope,'+')) and revoked_at is null and (expires_at is null or expires_at>clock_timestamp()) for share;
 if not found or not exists(select 1 from catalog.admin_members where user_id=cred.created_by and active and role='super_admin') then return jsonb_build_object('status','denied'); end if;
 select * into transfer from catalog.text_transfers where id=p_transfer and credential_id=cred.id and status='complete' and expires_at>clock_timestamp() for share;
 if not found then return jsonb_build_object('status','unavailable'); end if;
 chunk_count:=ceil(transfer.expected_size::numeric/262144)::integer;
 if (select count(*) from catalog.text_transfer_chunks where transfer_id=transfer.id)<>chunk_count then raise check_violation; end if;
 select coalesce(string_agg(data,''::bytea order by chunk_index),''::bytea) into bytes from catalog.text_transfer_chunks where transfer_id=transfer.id;
 if octet_length(bytes)<>transfer.expected_size or encode(sha256(bytes),'hex')<>transfer.expected_hash then raise check_violation; end if;
 return jsonb_build_object('status','complete','content',convert_from(bytes,'UTF8'),'byteLength',transfer.expected_size,'sha256',transfer.expected_hash);
end $$;
revoke all on function public.integration_read_metadata_transfer(text,uuid) from public,anon,authenticated;
grant execute on function public.integration_read_metadata_transfer(text,uuid) to service_role;
notify pgrst,'reload schema';
commit;
