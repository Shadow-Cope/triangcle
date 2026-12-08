const fs=require('node:fs'),path=require('node:path');
const {PGlite}=require(process.env.TRIANCLE_TEST_NODE_MODULES?path.join(process.env.TRIANCLE_TEST_NODE_MODULES,'@electric-sql/pglite'):'@electric-sql/pglite');
const root=path.resolve(__dirname,'..');
const users=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333'];
async function fixture({runtime=true}={}){
 const db=new PGlite();await db.exec(`
 create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 grant usage on schema auth to authenticated,anon;grant execute on function auth.uid() to authenticated,anon;
 create table custom_games(id text primary key,created_by uuid references auth.users(id),name text default 'Game',owner_name text,description text,max_players integer default 12,thumb text,icon text,map text default '{"parts":[]}',created_at timestamptz default now(),updated_at timestamptz default now());
 create table player_profiles(id uuid primary key,username text);
 create table badges(user_id uuid,badge text);
 grant select on badges to authenticated;
 create table wallet(user_id uuid primary key,balance bigint default 0,updated_at timestamptz default now());
 create table notifications(user_id uuid,title text,body text);
 grant select on custom_games to authenticated,anon;grant update on custom_games to authenticated;
 `);
 await db.exec(fs.readFileSync(path.join(root,'supabase_gamepasses.sql'),'utf8'));
 await db.exec(fs.readFileSync(path.join(root,'supabase_studio_drafts.sql'),'utf8'));
 await db.exec(fs.readFileSync(path.join(root,'supabase_team_create.sql'),'utf8'));
 if(runtime){
  await db.exec(fs.readFileSync(path.join(root,'supabase_server_runtime.sql'),'utf8'));
  await db.exec(fs.readFileSync(path.join(root,'supabase_studio_services.sql'),'utf8'));
 }
 for(let i=0;i<users.length;i++){await db.query('insert into auth.users values($1)',[users[i]]);await db.query('insert into player_profiles values($1,$2)',[users[i],['Owner','Builder','Stranger'][i]]);if(i<2)await db.query("insert into badges values($1,'alpha')",[users[i]])}
 const as=(user,sql,args=[])=>db.transaction(async tx=>{await tx.exec('set local role authenticated');await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[user||'']);return tx.query(sql,args)});
 const rpc=async(user,name,args={})=>{
  if(!/^studio_team_/.test(name)&&!['game_runtime_load','studio_runtime_source'].includes(name))throw Error('unexpected RPC '+name);
  const keys=Object.keys(args);const r=await as(user,`select public.${name}(${keys.map((k,i)=>`${k} => $${i+1}`).join(',')}) result`,keys.map(k=>args[k]&&typeof args[k]==='object'?JSON.stringify(args[k]):args[k]));return r.rows[0].result;
 };
 return {db,as,rpc,users};
}
module.exports={fixture,users,root};
