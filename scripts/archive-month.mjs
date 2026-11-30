import { readFile, mkdir, writeFile } from 'node:fs/promises';

const SHEET_ID = '1MudKA6z5i5FjVs3tUEpEoR8tv4zz_M9yv4LMLkIQ6RA';
const SHEET_NAME = 'LinSu';
const ARCHIVE_PATH = 'data/auto-archives.json';
const CSV_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(SHEET_NAME)}`;
const UPDATE_TIME_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(SHEET_NAME)}&range=BF3:BF3`;
const monthNames = ['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'];
const monthWhere = ['январе','феврале','марте','апреле','мае','июне','июле','августе','сентябре','октябре','ноябре','декабре'];

function parseCSV(text){
  const rows=[]; let row=[],cell='',quoted=false;
  for(let i=0;i<text.length;i++){
    const c=text[i],next=text[i+1];
    if(c==='"'&&quoted&&next==='"'){cell+='"';i++;}
    else if(c==='"'){quoted=!quoted;}
    else if(c===','&&!quoted){row.push(cell);cell='';}
    else if((c==='\n'||c==='\r')&&!quoted){
      if(c==='\r'&&next==='\n')i++;
      row.push(cell);
      if(row.some(Boolean))rows.push(row);
      row=[];cell='';
    }else cell+=c;
  }
  if(cell||row.length){row.push(cell);rows.push(row);}
  const headers=rows.shift()||[];
  return rows.map(r=>Object.fromEntries(headers.map((h,i)=>[h,r[i]??''])));
}

function getMoscowParts(date=new Date()){
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{
    timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
  }).formatToParts(date).filter(part=>part.type!=='literal').map(part=>[part.type,part.value]));
  return {year:+parts.year,month:+parts.month,day:+parts.day,hour:+parts.hour,minute:+parts.minute,second:+parts.second};
}

function isLastDayOfMonth({year,month,day}){
  const probe=new Date(Date.UTC(year,month-1,day+1,12,0,0));
  return getMoscowParts(probe).month!==month;
}

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function fetchWithRetry(url,attempts=4){
  let lastError;
  for(let attempt=1;attempt<=attempts;attempt++){
    try{
      const response=await fetch(`${url}&_=${Date.now()}`,{headers:{'user-agent':'VPF-monthly-archive/2.0'}});
      if(response.ok)return response;
      lastError=new Error(`Request failed with HTTP ${response.status}`);
    }catch(error){lastError=error}
    if(attempt<attempts)await sleep(1500*attempt);
  }
  throw lastError||new Error('Request failed');
}

function clean(value){return String(value??'').trim();}
function number(value){
  const parsed=Number(clean(value).replace(/[\s\u00a0]/g,'').replace(',','.'));
  return Number.isFinite(parsed)?parsed:0;
}
function group(value){
  const n=number(value);
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g,' ');
}
function pair(rows,nameKey,valueKey,limit=3){
  return rows.filter(r=>clean(r[nameKey])).slice(0,limit).map(r=>[clean(r[nameKey]),number(r[valueKey])]);
}
function updateStamp(rows){
  const date=clean(rows[0]?.obnova);
  const time=clean(rows[1]?.obnova);
  if(date&&time)return `${date} · ${time}`;
  return date||time||'—';
}

function buildSnapshot(rows,now){
  const first=rows[0]||{};
  const members=rows.filter(r=>{
    const name=clean(r.top_club_playrs);
    const count=number(r.top_club_playrs77);
    return name&&!/^нет клуба$/i.test(name)&&count>=0&&count<=30;
  }).slice(0,10).map(r=>[clean(r.top_club_playrs),number(r.top_club_playrs77)]);
  const effective=rows.filter(r=>clean(r.club_efect)).slice(0,10)
    .map(r=>[clean(r.club_efect),`${group(r.club_efect_cubki)} / ${group(r.club_efect77)} ⚡`]);
  const brawlers=rows.filter(r=>clean(r.top_pers)).slice(0,3)
    .map(r=>[clean(r.top_pers),clean(r.top_pers_00)||'Боец',number(r.top_pers_77)]);
  const clubPushers=[];
  for(let i=1;i<=11;i++){
    const name=clean(first[`top_push${i}`]);
    if(name)clubPushers.push([`#${i}`,name,number(first[`top_push_k${i}`])]);
  }
  return {
    name:monthNames[now.month-1],
    where:monthWhere[now.month-1],
    start:`01.${String(now.month).padStart(2,'0')}.${now.year} · 00:00:00`,
    updated:updateStamp(rows),
    plus:number(first.plus_kubki),
    total:number(first.obchie_kubki),
    topClubs:pair(rows,'top_club','top_club77'),
    antiClub:[clean(first.antitop_club),number(first.antitop_club77)],
    members,
    effective,
    pushers:pair(rows,'top_push','top_push77'),
    antiPusher:[clean(first.antitop_push),number(first.antitop_push77)],
    x3:pair(rows,'top_3x3','top_3x3_77'),
    anti3:[clean(first.antitop_3x3),number(first.antitop_3x3_77)],
    solo:pair(rows,'top_solo','top_solo_77'),
    shd:pair(rows,'top_shd','top_shd_77'),
    wins:pair(rows,'top_win','top_win_77'),
    antiWins:[clean(first.antitop_win),number(first.antitop_win_77)],
    brawlers,
    antiBrawler:[clean(first.antitop_pers),clean(first.antitop_pers_00)||'Боец',number(first.antitop_pers_77)],
    top10:pair(rows,'top10','top1010',10),
    clubPushers,
    tournament:[]
  };
}

let now=getMoscowParts();
const force=process.env.ARCHIVE_FORCE==='1';
const waitForFinal=process.env.ARCHIVE_WAIT_FOR_FINAL==='1';

if(!force&&(!isLastDayOfMonth(now)||now.hour!==23||now.minute<30)){
  console.log(`Skip: Moscow time is ${now.year}-${String(now.month).padStart(2,'0')}-${String(now.day).padStart(2,'0')} ${String(now.hour).padStart(2,'0')}:${String(now.minute).padStart(2,'0')}; not the month-end archive window.`);
  process.exit(0);
}

if(waitForFinal&&!force){
  console.log('Final archive run armed; waiting for 23:59 Moscow time.');
  while(true){
    now=getMoscowParts();
    if(!isLastDayOfMonth(now)||now.hour!==23){
      console.log('Final run started too late; keeping the latest earlier backup instead of risking next-month data.');
      process.exit(0);
    }
    if(now.minute>=59)break;
    const secondsLeft=Math.max(1,(59-now.minute)*60-now.second);
    await sleep(Math.min(60_000,secondsLeft*1000));
  }
}

now=getMoscowParts();
const csvResponse=await fetchWithRetry(CSV_URL);
let timeResponse=null;
try{timeResponse=await fetchWithRetry(UPDATE_TIME_URL,3)}catch(error){
  console.warn(`Update-time request failed; snapshot will use the date available in the main CSV: ${error.message}`);
}
const csvText=await csvResponse.text();
const rows=parseCSV(csvText);
const requiredHeaders=['plus_kubki','obchie_kubki','top_club','top10','obnova'];
if(!rows.length||!requiredHeaders.every(header=>Object.prototype.hasOwnProperty.call(rows[0],header))||!clean(rows[0]?.plus_kubki)){
  throw new Error('Sheet returned no usable monthly data or required columns are missing.');
}
if(timeResponse&&rows[1]){
  const time=(await timeResponse.text()).trim().replace(/^"|"$/g,'').replace(/""/g,'"');
  if(time)rows[1].obnova=time;
}

let archives={};
try{archives=JSON.parse(await readFile(ARCHIVE_PATH,'utf8'));}catch{}
const key=`${now.year}-${String(now.month).padStart(2,'0')}`;
archives[key]=buildSnapshot(rows,now);

const sorted=Object.fromEntries(Object.entries(archives).sort(([a],[b])=>a.localeCompare(b)));
await mkdir('data',{recursive:true});
await writeFile(ARCHIVE_PATH,JSON.stringify(sorted,null,2)+'\n','utf8');
console.log(`Saved ${key}: +${sorted[key].plus} trophies, total ${sorted[key].total}, updated ${sorted[key].updated}`);
