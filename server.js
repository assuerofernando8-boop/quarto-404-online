
const express = require('express');
const http = require('http');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { Server } = require('socket.io');
const crypto = require('crypto');
const path = require('path');

const app = express();

// CORREÇÃO PARA O PROXY DO RENDER
app.set('trust proxy', 1);

app.disable('x-powered-by');

app.use(helmet({contentSecurityPolicy:{directives:{
  defaultSrc:["'self'"], scriptSrc:["'self'"], styleSrc:["'self'","'unsafe-inline'"],
  imgSrc:["'self'","data:"], connectSrc:["'self'","ws:","wss:"],
  objectSrc:["'none'"], baseUri:["'self'"], frameAncestors:["'none'"]
}}}));

app.use(rateLimit({
  windowMs:60_000,
  limit:120,
  standardHeaders:true,
  legacyHeaders:false
}));

app.use(express.static(path.join(__dirname,'public'),{
  etag:true,
  maxAge:'1h'
}));

app.get('/health',(_,res)=>res.json({ok:true}));

const server=http.createServer(app);

const io=new Server(server,{
  maxHttpBufferSize:16_384,
  perMessageDeflate:false
});

const rooms=new Map();
const allowedCharacters=new Set(['lara','kiko','nuno','sofia']);
const maxPlayers=8;
const socketLimits=new Map();

function cleanName(v){
  return String(v||'Jogador').replace(/[<>]/g,'').trim().slice(0,18)||'Jogador'
}

function cleanText(v){
  return String(v||'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,240)
}

function newCode(){
  let s;
  do{
    s=crypto.randomBytes(4).toString('hex').slice(0,6).toUpperCase()
  }while(rooms.has(s));
  return s
}

function state(r){
  return {
    started:r.started,
    ended:r.ended,
    turns:r.turns,
    clues:[...r.clues],
    inventory:[...r.inventory],
    players:[...r.players.values()].map(p=>({
      id:p.id,
      name:p.name,
      character:p.character,
      ready:p.ready,
      host:p.host,
      score:p.score,
      affinity:p.affinity
    }))
  }
}

function update(r){
  io.to(r.code).emit('roomState',state(r))
}

function feed(r,text,kind='sys'){
  io.to(r.code).emit('feed',{text,kind})
}

function fail(cb,message){
  if(typeof cb==='function')cb({ok:false,message})
}

function getRoom(s,code){
  const r=rooms.get(String(code||'').toUpperCase());
  return r&&r.players.has(s.id)?r:null
}

function allow(s){
  const now=Date.now();
  const x=socketLimits.get(s.id)||{start:now,count:0};
  if(now-x.start>10_000){
    x.start=now;
    x.count=0
  }
  x.count++;
  socketLimits.set(s.id,x);
  return x.count<=18
}

function leave(s,code){
  const r=rooms.get(String(code||'').toUpperCase());
  if(!r||!r.players.has(s.id))return;
  r.players.delete(s.id);
  s.leave(r.code);
  if(!r.players.size){
    rooms.delete(r.code);
    return
  }
  if(r.host===s.id){
    const p=r.players.values().next().value;
    p.host=true;
    r.host=p.id
  }
  update(r)
}

io.on('connection',s=>{

  s.on('createRoom',(d,cb)=>{
    if(!allow(s))return fail(cb,'Demasiadas tentativas. Aguarda um pouco.');
    const code=newCode();
    const r={
      code,
      host:s.id,
      players:new Map(),
      started:false,
      ended:false,
      turns:0,
      clues:new Set(),
      inventory:[]
    };
    rooms.set(code,r);
    s.join(code);
    r.players.set(s.id,{
      id:s.id,
      name:cleanName(d?.name),
      character:'lara',
      ready:true,
      host:true,
      score:0,
      affinity:0
    });
    if(cb)cb({ok:true,code,playerId:s.id});
    update(r)
  });

  s.on('joinRoom',(d,cb)=>{
    if(!allow(s))return fail(cb,'Demasiadas tentativas. Aguarda um pouco.');
    const code=String(d?.code||'').toUpperCase();
    if(!/^[A-F0-9]{6}$/.test(code))return fail(cb,'Código inválido.');
    const r=rooms.get(code);
    if(!r)return fail(cb,'Sala não encontrada.');
    if(r.started)return fail(cb,'A partida já começou.');
    if(r.players.size>=maxPlayers)return fail(cb,'Sala cheia.');
    s.join(code);
    r.players.set(s.id,{
      id:s.id,
      name:cleanName(d?.name),
      character:'lara',
      ready:false,
      host:false,
      score:0,
      affinity:0
    });
    if(cb)cb({ok:true,code,playerId:s.id});
    update(r)
  });

  s.on('chooseCharacter',(d,cb)=>{
    const r=getRoom(s,d?.room);
    if(!r)return fail(cb,'Sala inválida.');
    if(r.started)return fail(cb,'A partida já começou.');
    if(!allowedCharacters.has(d.character))return fail(cb,'Personagem inválida.');
    r.players.get(s.id).character=d.character;
    update(r);
    if(cb)cb({ok:true})
  });

  s.on('ready',d=>{
    const r=getRoom(s,d?.room);
    if(!r||r.started)return;
    const p=r.players.get(s.id);
    p.ready=!p.ready;
    update(r)
  });

  s.on('start',d=>{
    const r=getRoom(s,d?.room);
    if(!r||r.host!==s.id||r.started)return;
    if([...r.players.values()].some(p=>!p.ready)){
      s.emit('notice','Ainda há jogadores que não estão prontos.');
      return
    }
    r.started=true;
    feed(r,'A porta está trancada. Explorem a sala e descubram as três pistas.');
    update(r)
  });

  s.on('examine',d=>{
    const r=getRoom(s,d?.room);
    if(!r||!r.started||r.ended||!allow(s))return;
    const p=r.players.get(s.id);
    const obj=String(d?.object||'');
    r.turns++;
    let text='';
    let kind='sys';

    const map={
      Mesa:['mesa','A nota diz: «1.º dígito: os dedos de uma mão.»',5],
      Estante:['estante','O diário diz: «2.º dígito: o número de pessoas na sala.»',4],
      Quadro:['quadro','Atrás do quadro: «3.º dígito: os lados de um cubo menos um.»',5]
    };

    if(map[obj]){
      const [key,hint,points]=map[obj];
      if(!r.clues.has(key)){
        r.clues.add(key);
        p.score+=points;
        text=hint;
        kind='clue'
      }else text='Esta pista já foi descoberta.'
    }else if(obj==='Cofre'){
      if(!r.clues.has('quadro'))text='Ainda não encontraram o cofre.';
      else if(!r.inventory.includes('Chave da porta')){
        r.inventory.push('Chave da porta');
        p.score+=10;
        text='O cofre abriu. A equipa encontrou a chave da porta.';
        kind='clue'
      }else text='O cofre está vazio.'
    }else if(obj==='Porta'){
      if(r.inventory.includes('Chave da porta')){
        r.ended=true;
        text='A porta abriu! A equipa escapou do Quarto 404.';
        kind='clue'
      }else text='A porta está trancada. Precisam da chave do cofre.'
    }else if(obj==='Tapete'){
      text='Debaixo do tapete há uma moeda e um bilhete rasgado.'
    }else if(obj==='Janela'){
      text='A janela está gradeada. O telemóvel não tem rede.'
    }else return;

    p.score+=1;
    feed(r,p.name+': '+text,kind);
    update(r)
  });

  s.on('support',d=>{
    const r=getRoom(s,d?.room);
    if(!r||!r.started||r.ended||!allow(s))return;
    const from=r.players.get(s.id);
    const to=r.players.get(String(d?.target||''));
    if(!to||to.id===from.id)return;
    from.score+=1;
    to.affinity=Math.min(10,to.affinity+1);
    feed(r,from.name+' apoiou '+to.name+'. A afinidade aumentou!','clue');
    update(r)
  });

  s.on('chat',d=>{
    const r=getRoom(s,d?.room);
    if(!r||!r.started||!allow(s))return;
    const text=cleanText(d?.text);
    if(!text)return;
    const p=r.players.get(s.id);
    io.to(r.code).emit('feed',{
      text:p.name+': '+text,
      kind:'chat'
    })
  });

  s.on('leave',d=>leave(s,d?.room));

  s.on('disconnect',()=>{
    socketLimits.delete(s.id);
    for(const r of rooms.values()){
      if(r.players.has(s.id))leave(s,r.code)
    }
  });

});

const port=Number(process.env.PORT)||3000;

server.listen(port,'0.0.0.0',()=>{
  console.log('Quarto 404 online na porta '+port)
});
