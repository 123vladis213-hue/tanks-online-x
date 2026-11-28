// мок Upstash: проверяем, что аккаунт переживает перезапуск
var http=require('http'),cp=require('child_process'),store={};
var mock=http.createServer(function(q,r){var b='';q.on('data',function(d){b+=d});q.on('end',function(){
 if(q.headers.authorization!=='Bearer TOK'){r.statusCode=401;return r.end('{}')}
 if(q.url==='/get/toa_db')return r.end(JSON.stringify({result:store.v||null}));
 if(q.url==='/set/toa_db'){store.v=b;return r.end('{"result":"OK"}')}
 r.statusCode=404;r.end('{}')})}).listen(8191,function(){run(1,function(){run(2,function(){mock.close();process.exit(0)})})});
function req(m,p,b,cb){var d=b?JSON.stringify(b):'';var r=http.request({port:8192,path:p,method:m,headers:{'Content-Type':'application/json'}},function(s){var t='';s.on('data',function(x){t+=x});s.on('end',function(){cb(s.statusCode,t)})});r.end(d)}
function run(n,done){
 var c=cp.spawn('node',['server.js'],{env:Object.assign({},process.env,{PORT:8192,DATA_DIR:'/tmp/nofile'+Date.now(),UPSTASH_REDIS_REST_URL:'http://127.0.0.1:8191',UPSTASH_REDIS_REST_TOKEN:'TOK'})});
 setTimeout(function(){
  if(n===1)req('POST','/api/register',{name:'Redisman',pass:'secret1'},function(s){console.log('запуск1 регистрация',s);setTimeout(function(){c.kill();done()},3500)});
  else req('POST','/api/login',{name:'Redisman',pass:'secret1'},function(s){console.log('запуск2 вход после перезапуска',s);c.kill();done()});
 },700);
}
