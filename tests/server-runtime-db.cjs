const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {fixture}=require('./team-fixture.cjs');
(async()=>{const {db,as,rpc,users:[owner,other]}=await fixture();try{
 const map={parts:[],gui:[{id:'secret',class:'Script',name:'Server',mode:'code',code:'PRIVATE_SOURCE_SENTINEL',blocks:[{type:'print',args:{text:'PRIVATE_BLOCK_SENTINEL'}}],children:[{id:'local',class:'LocalScript',code:'PUBLIC_CLIENT_SOURCE'}]}]};
 await db.query('insert into custom_games(id,created_by,map) values($1,$2,$3)',['cruntime',owner,JSON.stringify(map)]);
 const publicMap=JSON.parse((await as(other,"select map from custom_games where id='cruntime'")).rows[0].map);
 assert.equal(publicMap.serverRuntime,true);assert.equal(publicMap.gui[0].code,undefined);assert.equal(publicMap.gui[0].blocks,undefined);assert.equal(publicMap.gui[0].children[0].code,'PUBLIC_CLIENT_SOURCE');
 assert.deepEqual(await rpc(owner,'studio_runtime_source',{p_game:'cruntime'}),map);
 await assert.rejects(rpc(other,'studio_runtime_source',{p_game:'cruntime'}),/game_not_owned/);
 await assert.rejects(rpc(other,'game_runtime_load',{p_game:'cruntime'}),/permission denied/);
 await assert.rejects(as(other,'select * from private.game_runtime_sources'),/permission denied/);
 await db.exec(fs.readFileSync(path.join(__dirname,'../supabase_server_runtime.sql'),'utf8'));
 assert.deepEqual(await rpc(owner,'studio_runtime_source',{p_game:'cruntime'}),map,'migration rerun preserves original sources');
 await db.query("update custom_games set name='Renamed' where id='cruntime'");assert.deepEqual(await rpc(owner,'studio_runtime_source',{p_game:'cruntime'}),map);
 map.gui[0].code='NEW_PRIVATE_SOURCE';await db.query('update custom_games set map=$1 where id=$2',[JSON.stringify(map),'cruntime']);
 assert.equal((await rpc(owner,'studio_runtime_source',{p_game:'cruntime'})).gui[0].code,'NEW_PRIVATE_SOURCE');
 const service=await db.transaction(async tx=>{await tx.exec('set local role service_role');return (await tx.query("select game_runtime_load('cruntime') result")).rows[0].result});assert.equal(service.map.gui[0].code,'NEW_PRIVATE_SOURCE');
 console.log('Server source privacy checks passed: public code/block stripping, retained LocalScripts, private schema/RPC permissions, author access, republishing and idempotent migration.');
}finally{await db.close()}})().catch(e=>{console.error(e);process.exitCode=1});
