const API_KEY = "529d9a43e8873eb96259f4af51356181";
const ESPN_LEAGUES = ['bra.1','bra.2','arg.1','eng.1','eng.2','esp.1','esp.2','ita.1','ita.2','ger.1','ger.2','fra.1','fra.2','por.1','ned.1','bel.1','usa.1','mex.1','sco.1','tur.1'];

function teamPower(name){
  const n=String(name||'').toLowerCase();
  const strong=['manchester city','liverpool','barcelona','real madrid','inter','milan','bayern','dortmund','psg','flamengo','palmeiras','arsenal','chelsea','benfica','porto','river','boca'];
  const medium=['napoli','juventus','roma','atletico','tottenham','newcastle','sociedad','sevilla','ajax','feyenoord','corinthians','sao paulo','gremio','vasco','santos'];
  if(strong.some(x=>n.includes(x))) return 5;
  if(medium.some(x=>n.includes(x))) return 3;
  return 2;
}
async function j(url, headers={}){const r=await fetch(url,{headers});if(!r.ok) throw new Error('falhou');return r.json();}
function normalizeKey(t){return String(t||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'');}
function fixtureToRecent(item, teamId){const homeId=item?.teams?.home?.id;const hg=item?.goals?.home??0;const ag=item?.goals?.away??0;const isHome=teamId===homeId;return {gf:isHome?hg:ag,ga:isHome?ag:hg};}
async function fetchTeamRecent(teamId){try{const d=await j(`https://v3.football.api-sports.io/fixtures?team=${teamId}&last=5`, {'x-apisports-key':API_KEY});return (d.response||[]).map(i=>fixtureToRecent(i,teamId));}catch{return [];}}
async function fetchApiFootball(){
  try{
    const d=await j('https://v3.football.api-sports.io/fixtures?live=all', {'x-apisports-key':API_KEY});
    const base=(d.response||[]).map(m=>({league:m?.league?.name||'Liga',home:m?.teams?.home?.name||'Casa',away:m?.teams?.away?.name||'Fora',homeId:m?.teams?.home?.id||null,awayId:m?.teams?.away?.id||null,score:`${m?.goals?.home??0}-${m?.goals?.away??0}`,minute:m?.fixture?.status?.elapsed||0,homeStrength:teamPower(m?.teams?.home?.name),awayStrength:teamPower(m?.teams?.away?.name),sourceRef:'API-Football'})).filter(g=>g.home&&g.away);
    return await Promise.all(base.map(async g=>({...g,homeRecent:g.homeId?await fetchTeamRecent(g.homeId):[],awayRecent:g.awayId?await fetchTeamRecent(g.awayId):[]})));
  }catch{return [];}
}
function stateIsLive(state, detail){const s=String(state||'').toLowerCase(), d=String(detail||'').toLowerCase();return ['in','live','halftime'].includes(s)||d.includes('ht')||d.includes("'")||d.includes('1st')||d.includes('2nd');}
function normalizeEspnEvents(events){
  return events.map(e=>{const comp=e?.competitions?.[0], c=comp?.competitors||[], home=c.find(x=>x.homeAway==='home')||c[0]||{}, away=c.find(x=>x.homeAway==='away')||c[1]||{}, st=e?.status?.type?.state||comp?.status?.type?.state||'', sd=e?.status?.type?.shortDetail||comp?.status?.type?.shortDetail||e?.status?.displayClock||'', rc=e?.status?.displayClock||comp?.status?.displayClock||'0', minute=parseInt(String(rc).replace(/[^\d]/g,''),10)||(String(sd).includes('HT')?45:0); return {league:e?.league?.name||comp?.league?.name||'Liga',home:home?.team?.displayName||home?.team?.name||'Casa',away:away?.team?.displayName||away?.team?.name||'Fora',score:`${home?.score??0}-${away?.score??0}`,minute,statusType:st,shortDetail:sd};}).filter(g=>g.home&&g.away);
}
async function fetchEspnLeague(league){
  try{
    const d=await j(`https://site.api.espn.com/apis/site/v2/sports/soccer/${league}/scoreboard?lang=pt`);
    return normalizeEspnEvents(Array.isArray(d?.events)?d.events:[]).filter(g=>stateIsLive(g.statusType,g.shortDetail)).map(g=>({...g,homeStrength:teamPower(g.home),awayStrength:teamPower(g.away),sourceRef:'ESPN',homeRecent:[],awayRecent:[]}));
  }catch{return [];}
}
async function fetchEspn(){const settled=await Promise.allSettled(ESPN_LEAGUES.map(fetchEspnLeague));let all=[];for(const x of settled){if(x.status==='fulfilled') all.push(...x.value);}return all;}
export default async function handler(req,res){
  res.setHeader('Cache-Control','s-maxage=20, stale-while-revalidate=40');
  try{
    const [apiGames,espnGames]=await Promise.all([fetchApiFootball(),fetchEspn()]);
    const map=new Map();
    for(const g of [...apiGames,...espnGames]){
      const k=`${normalizeKey(g.home)}|${normalizeKey(g.away)}`;
      if(!map.has(k)) map.set(k,g);
      else {
        const ex=map.get(k);
        if(ex.sourceRef!=='API-Football' && g.sourceRef==='API-Football') map.set(k,g);
        else if(ex.sourceRef==='ESPN' && g.sourceRef==='ESPN' && (g.minute||0)>(ex.minute||0)) map.set(k,g);
      }
    }
    const games=Array.from(map.values()).sort((a,b)=>b.minute-a.minute).slice(0,30);
    let source='Sem leitura', modeColor='yellow', notice='Nenhum jogo ao vivo encontrado agora nas duas fontes.';
    if(apiGames.length && espnGames.length){source='API-Football + ESPN'; modeColor='green'; notice=`Sistema híbrido ativo. API-Football: ${apiGames.length} jogo(s) • ESPN: ${espnGames.length} jogo(s).`;}
    else if(apiGames.length){source='API-Football'; modeColor='green'; notice=`API-Football ativa. ${apiGames.length} jogo(s) ao vivo.`;}
    else if(espnGames.length){source='ESPN'; modeColor='green'; notice=`Fallback ESPN ativo. ${espnGames.length} jogo(s) ao vivo. Histórico pode ficar mais leve nestes jogos.`;}
    res.status(200).json({source, modeColor, notice, games});
  }catch{
    res.status(200).json({source:'Erro', modeColor:'red', notice:'Falha geral nas duas fontes.', games:[]});
  }
}
