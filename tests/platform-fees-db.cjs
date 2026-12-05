const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require(process.env.TRIANCLE_TEST_NODE_MODULES?path.join(process.env.TRIANCLE_TEST_NODE_MODULES,'@electric-sql/pglite'):'@electric-sql/pglite');
const seller='11111111-1111-4111-8111-111111111111',buyer='22222222-2222-4222-8222-222222222222',treasury='33333333-3333-4333-8333-333333333333',legacy='44444444-4444-4444-8444-444444444444';
const root=path.join(__dirname,'..'),read=name=>fs.readFileSync(path.join(root,name),'utf8');
(async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create schema auth;
   create table auth.users(id uuid primary key,email text);
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   grant usage on schema auth to authenticated;
   create table player_profiles(id uuid primary key,username text,updated_at timestamptz);
   create table wallet(user_id uuid primary key,balance bigint default 0 check(balance>=0),updated_at timestamptz);
   create table transactions(user_id uuid,kind text,amount bigint,description text,item_id text,other_user uuid);
   create table badges(user_id uuid,badge text);
   create table notifications(user_id uuid,title text,body text);
   create table username_history(user_id uuid,old_username text);
   create function public.username_available(p text) returns boolean language sql as $$select not exists(select 1 from player_profiles where lower(username)=lower(p))$$;`);
  const schema=read('supabase_schema.sql');
  for(const name of ['ugc_items','ugc_inventory']){
   const start=schema.indexOf('create table if not exists '+name+' (');
   await db.exec(schema.slice(start,schema.indexOf('\n);',start)+4));
  }
  await db.exec(schema.slice(schema.indexOf('create or replace function public.wallet_add'),schema.indexOf('-- ---------------------------------------------------------------------',schema.indexOf('create or replace function public.wallet_add'))));
  await db.exec(read('supabase_groups.sql'));
  // Simulate older live definitions; the migration must replace these safely.
  await db.exec('create function public.buy_gamepass(text,uuid,bigint) returns bigint language sql as $$select 0::bigint$$;');
  await db.exec(`create table custom_games(id text primary key,created_by uuid);create table gamepasses(id uuid primary key,game_id text,name text,price bigint,on_sale boolean);create table gamepass_inventory(user_id uuid,pass_id uuid);`);
  await db.exec(read('supabase_platform_fees.sql'));
  await db.exec('create trigger ugc_items_upload_fee before insert on ugc_items for each row execute function public.ugc_upload_fee();grant insert on ugc_items to authenticated;');
  for(const [id,name,balance]of [[seller,'Seller',2000],[buyer,'Buyer',1000],[treasury,'Triancle',0],[legacy,'THETriancleTaxer',77]]){
   await db.query('insert into auth.users values($1,$2)',[id,name.toLowerCase()+'@players.bounded.app']);
   await db.query('insert into player_profiles(id,username) values($1,$2)',[id,name]);
   await db.query('insert into wallet(user_id,balance) values($1,$2)',[id,balance]);
  }
  const as=(user,sql,args=[])=>db.transaction(async tx=>{await tx.exec('set local role authenticated');await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[user]);return tx.query(sql,args)});
  const bal=async id=>(await db.query('select balance from wallet where user_id=$1',[id])).rows[0].balance;
  await as(seller,"insert into ugc_items(id,name,attach,creator,price,published,file_path) values('hat','Hat','Head',$1,100,false,'hat.glb')",[seller]);
  assert.equal(await bal(seller),1850);assert.equal(await bal(treasury),150);
  await as(seller,"insert into ugc_items(id,name,attach,creator,price,published,file_path) values('shirt','Shirt','Shirt',$1,10,false,'shirt.png')",[seller]);
  assert.equal(await bal(seller),1845);assert.equal(await bal(treasury),155);
  await as(seller,"select set_item_sale('hat',100,true)");
  assert.equal(await bal(seller),1830);assert.equal(await bal(treasury),170);
  await as(buyer,"select buy_ugc_item('hat',100)");
  assert.equal(await bal(buyer),900);assert.equal(await bal(seller),1910);assert.equal(await bal(treasury),190);
  await as(buyer,"select change_username('BuyerRenamed')");
  assert.equal(await bal(buyer),750);assert.equal(await bal(treasury),340);
  await as(buyer,"select create_group('A group','Description')");
  assert.equal(await bal(buyer),650);assert.equal(await bal(treasury),440);
  const pass='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  await db.query("insert into custom_games values('game',$1)",[seller]);
  await db.query("insert into gamepasses values($1,'game','VIP',100,true)",[pass]);
  await as(buyer,"select buy_gamepass('game',$1,100)",[pass]);
  assert.equal(await bal(buyer),550);assert.equal(await bal(seller),1990);assert.equal(await bal(treasury),460);
  assert.equal(await bal(legacy),77);
  assert.equal(Number((await db.query('select sum(amount) total from transactions')).rows[0].total),0);
  await assert.rejects(as(buyer,"select tx_log($1,'fee',-1,'Spoof',null,null)",[buyer]),/permission denied/);
  await db.query("update player_profiles set username='MissingTreasury' where id=$1",[treasury]);
  await assert.rejects(as(seller,"select set_item_sale('hat',200,true)"),/triancle_account_missing/);
  assert.equal(await bal(seller),1990);
  assert.equal((await db.query("select price from ugc_items where id='hat'")).rows[0].price,100);
  await db.query("update player_profiles set username='Triancle' where id=$1",[treasury]);
  await db.exec(read('supabase_platform_fees.sql'));
  assert.equal(await bal(treasury),460);assert.equal(await bal(legacy),77);
  console.log('Platform fee checks passed: UGC upload/listing/sales, gamepass taxes, username/group fees all credit Triancle; receipts balance, missing-account rollback, helper permissions and migration reruns.');
 }finally{await db.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
