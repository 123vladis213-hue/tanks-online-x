var http=require('http');process.env.DATA_DIR='/tmp/acc_test_'+Date.now();process.env.PORT=8097;
var srv=require('./server');srv.server.listen(8097,go);
function rq(m,p,b,c,cb){var d=b?JSON.stringify(b):'';var r=http.request({port:8097,path:p,method:m,headers:{'Content-Type':'application/json','Cookie':c||''}},function(s){var t='';s.on('data',function(x){t+=x});s.on('end',function(){cb(s.statusCode,t?JSON.parse(t):{},s.headers['set-cookie'])})});r.end(d)}
function go(){
 rq('POST','/api/register',{name:'Ab',pass:'123456'},'',function(c,o){console.log('короткое имя',c,o.error);
 rq('POST','/api/register',{name:'Танкист',pass:'12345'},'',function(c,o){console.log('короткий пароль',c,o.error);
 rq('POST','/api/register',{name:'Танкист',pass:'secret1'},'',function(c,o,sc){console.log('регистрация',c,o.name,o.prog.silver);var ck=sc[0].split(';')[0];
 rq('POST','/api/register',{name:'танкист',pass:'x234567'},'',function(c,o){console.log('дубль',c,o.error);
 rq('POST','/api/login',{name:'Танкист',pass:'bad'},'',function(c,o){console.log('плохой пароль',c);
 rq('GET','/api/me',null,ck,function(c,o){console.log('me',c,o.name);
 // читерство: накрутить серебро и купить T-28 без изучения
 rq('PUT','/api/prog',{xp:99999,silver:99999,owned:{vickers:true,t26:true,t28:true},researched:{},sel:'t28'},ck,function(c,o){console.log('читы:',c,JSON.stringify({s:o.prog.silver,x:o.prog.xp,o:o.prog.owned,sel:o.prog.sel}));
 rq('GET','/api/me',null,'',function(c){console.log('без куки',c);
 rq('POST','/api/logout',{},ck,function(c){rq('GET','/api/me',null,ck,function(c){console.log('после выхода',c);process.exit(0)})})})})})})})})})})}
