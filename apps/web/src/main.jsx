import React,{useCallback,useMemo,useState,useRef}from"react";
import{createRoot}from"react-dom/client";
import{createPortal}from"react-dom";
import Papa from"papaparse";
import"./styles.css";

const num=v=>{const n=Number(String(v??"").replace(/[₹,%\s,]/g,""));return Number.isFinite(n)?n:0};
const money=n=>"₹"+Number(n||0).toLocaleString("en-IN",{maximumFractionDigits:2});
const plainNum=n=>Number(n||0).toLocaleString("en-IN",{maximumFractionDigits:2});
const integer=n=>Number(n||0).toLocaleString("en-IN",{maximumFractionDigits:0});
const STOCK_PROFIT_BANDS=[{min:10000,label:"₹10,000+",color:"#15803d"},{min:7500,label:"₹7,500–9,999",color:"#4ade80"},{min:5000,label:"₹5,000–7,499",color:"#bbf7d0"},{min:4000,label:"₹4,000–4,999",color:"#d9ed92"},{min:3000,label:"₹3,000–3,999",color:"#fde68a"},{min:2000,label:"₹2,000–2,999",color:"#fbbf24"},{min:0,label:"Under ₹2,000",color:"#f59e0b"}];
const stockProfitColor=profit=>STOCK_PROFIT_BANDS.find(band=>profit>=band.min)?.color||"#f59e0b";

const normalize=rows=>rows.map((r,i)=>{
const c={};Object.keys(r).forEach(k=>{c[String(k).trim().toLowerCase()]=r[k]});
return{
RK:num(c.rank??c.rk)||i+1,
STRATEGY:String(c.strategy??((c.option_type??"").toUpperCase()==="CE"?"BEAR_CALL":"BULL_PUT")).toUpperCase(),
OPTION_TYPE:String(c.option_type??((c.strategy??"").toUpperCase()==="BEAR_CALL"?"CE":"PE")).toUpperCase(),
STOCK:String(c.stock??"").trim().toUpperCase(),
EXPIRY:String(c.expiry??"").trim(),
SPOT:num(c.spot),
SELL:num(c.sell_strike??c.sell),
BUY:num(c.buy_strike??c.buy),
SELL_BID:num(c.sell_bid??c.sell_pe_bid??c.sell_ce_bid),
SELL_OFFER:num(c.sell_offer??c.sell_pe_offer??c.sell_ce_offer),
BUY_BID:num(c.buy_bid??c.buy_pe_bid??c.buy_ce_bid),
BUY_OFFER:num(c.buy_offer??c.buy_pe_offer??c.buy_ce_offer),
"OTM%":num(c.otm_percent??c["otm%"]),
"OTM PTS":num(c.otm_points??c["otm pts"]),
WIDTH:num(c.width),
CREDIT:num(c.credit),
LOT:num(c.lot_size??c.lot)||1,
"PROFIT/LOT":num(c.profit_per_lot??c["profit/lot"]),
"LOSS/LOT":num(c.loss_per_lot??c["loss/lot"]),
BREAKEVEN:num(c.breakeven),
"P:L":num(c.profit_to_loss??c["p:l"]),
SELL_IV:num(c.sell_iv),
BUY_IV:num(c.buy_iv),
SELL_DELTA:num(c.sell_delta),
BUY_DELTA:num(c.buy_delta)
}}).filter(r=>r.STOCK);
function score(r,minOtm,maxOtm,maxWidth,minPL,maxPL){
const otm=Math.max(0,Math.min(1,(r["OTM%"]-minOtm)/Math.max(.1,maxOtm-minOtm)));
const pl=1-Math.max(0,Math.min(1,(r["P:L"]-minPL)/Math.max(.1,maxPL-minPL)));
const width=Math.max(0,1-Math.min(1,r.WIDTH/Math.max(1,maxWidth)));
const credit=Math.max(0,Math.min(1,r.CREDIT/Math.max(1,r.SPOT*.01)));
return Math.round(100*(.35*otm+.30*pl+.20*width+.15*credit));
}
const grade=s=>s>=82?"A+":s>=72?"A":s>=62?"B":s>=52?"C":"D";
const gradeClass=g=>g==="A+"?"Aplus":g;
const completeColumns=[
{key:"STOCK",label:"STOCK",group:"identity",value:r=>r.STOCK},
{key:"SPOT",label:"SPOT",group:"market",value:r=>r.SPOT},
{key:"SELL",label:"SELL",group:"strikes",value:r=>r.SELL},
{key:"BUY",label:"BUY",group:"strikes",value:r=>r.BUY},
{key:"SELL_BID",label:"SELL BID",group:"quotes",value:r=>r.SELL_BID},
{key:"SELL_OFFER",label:"SELL OFFER",group:"quotes",value:r=>r.SELL_OFFER},
{key:"BUY_BID",label:"BUY BID",group:"quotes",value:r=>r.BUY_BID},
{key:"BUY_OFFER",label:"BUY OFFER",group:"quotes",value:r=>r.BUY_OFFER},
{key:"SELL_IV",label:"SELL IV",group:"metrics",value:r=>r.SELL_IV},
{key:"BUY_IV",label:"BUY IV",group:"metrics",value:r=>r.BUY_IV},
{key:"OTM%",label:"OTM%",group:"metrics",value:r=>r["OTM%"]},
{key:"OTM PTS",label:"OTM PTS",group:"metrics",value:r=>r["OTM PTS"]},
{key:"WIDTH",label:"WIDTH",group:"metrics",value:r=>r.WIDTH},
{key:"CREDIT",label:"CREDIT",group:"economics",value:r=>r.CREDIT},
{key:"LOT",label:"LOT",group:"economics",value:r=>r.LOT},
{key:"PROFIT/LOT",label:"PROFIT/LOT",group:"economics",value:r=>r["PROFIT/LOT"]},
{key:"LOSS/LOT",label:"LOSS/LOT",group:"risk",value:r=>r["LOSS/LOT"]},
{key:"BREAKEVEN",label:"BREAKEVEN",group:"risk",value:r=>r.BREAKEVEN},
{key:"P:L",label:"P:L",group:"risk",value:r=>r["P:L"]},
{key:"GRADE",label:"GRADE",group:"dashboard",value:r=>r.GRADE},
{key:"SCORE",label:"SCORE",group:"dashboard",value:r=>r.SCORE}
];
const filterMatch=(value,query)=>{const q=String(query??"").trim().toLowerCase();if(!q)return true;const raw=String(value??"").replace(/,/g,"").replace(/₹/g,"").replace(/%/g,"").trim();const m=q.match(/^(>=|<=|>|<|=)\s*(-?\d+(?:\.\d+)?)$/);if(m){const n=Number(raw),v=Number(m[2]);if(!Number.isFinite(n))return false;if(m[1]===">=")return n>=v;if(m[1]==="<=")return n<=v;if(m[1]===">")return n>v;if(m[1]==="<")return n<v;return n===v}return raw.toLowerCase().includes(q)};
const localDateISO=()=>{const d=new Date();const pad=n=>String(n).padStart(2,"0");return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`};
const addMonthsISO=(months)=>{const d=new Date();d.setMonth(d.getMonth()+months);const pad=n=>String(n).padStart(2,"0");return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`};
const toExpiryISO=v=>{if(!v)return "";const s=String(v).trim();if(/^\d{4}-\d{2}-\d{2}$/.test(s))return s;const m=s.match(/^(\d{2})-([A-Za-z]{3})-(\d{4})$/);if(!m)return "";const months={Jan:"01",Feb:"02",Mar:"03",Apr:"04",May:"05",Jun:"06",Jul:"07",Aug:"08",Sep:"09",Oct:"10",Nov:"11",Dec:"12"};return months[m[2]]?`${m[3]}-${months[m[2]]}-${m[1]}`:""};
const formatExpiryDisplay=v=>{if(!v)return "—";const s=String(v).trim();const m=s.match(/^(\d{4})-(\d{2})-(\d{2})$/);if(m){const months=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];return `${m[3]}-${months[Number(m[2])-1]}-${m[1]}`};return s};
const expiryFromRows=rows=>{const values=[...new Set(rows.map(r=>String(r.EXPIRY||"").trim()).filter(Boolean))];return values.length===1?values[0]:values.length>1?"Mixed expiries":""};
const timestampFromName=name=>{const match=String(name||"").match(/_(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})\.csv$/i);if(!match)return null;const date=new Date(`${match[1]}T${match[2]}:${match[3]}:${match[4]}`);return Number.isNaN(date.getTime())?null:date};
const formatDataTimestamp=date=>date?date.toLocaleString("en-IN",{day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit"}):"—";

function App(){
const loadedResult=useRef("");
const controllerLinesRef=useRef([]);
const pageParams=new URLSearchParams(window.location.search);
const screenMode=pageParams.get("screen");
const trackerController=pageParams.get("controller");
const[activePanel,setActivePanel]=useState(screenMode==="workbench"?"analysis":"scan");
const[showSessionToken,setShowSessionToken]=useState(false);
const[rows,setRows]=useState([]),[fileName,setFileName]=useState(""),[dataTimestamp,setDataTimestamp]=useState(null),[strategy,setStrategy]=useState("BULL_PUT"),[minOtm,setMinOtm]=useState(5),[maxOtm,setMaxOtm]=useState(20),[maxWidth,setMaxWidth]=useState(2000),[minPL,setMinPL]=useState(1),[maxPL,setMaxPL]=useState(8),[minDelta,setMinDelta]=useState(.05),[maxDelta,setMaxDelta]=useState(.10),[expiry,setExpiry]=useState(""),[topN,setTopN]=useState(25),[sortBy,setSortBy]=useState("SCORE"),[search,setSearch]=useState(""),[selected,setSelected]=useState(null),[plSelection,setPlSelection]=useState(null),[loadingDemo,setLoadingDemo]=useState(false),[gradeFilter,setGradeFilter]=useState(["A+","A","B","C","D"]),[gradeOpen,setGradeOpen]=useState(false),[filterNotice,setFilterNotice]=useState(""),[applied,setApplied]=useState({minOtm:5,maxOtm:20,maxWidth:2000,minPL:1,maxPL:8,minDelta:.05,maxDelta:.10,grades:["A+","A","B","C","D"],search:""}),[scenario,setScenario]=useState(null),[controller,setController]=useState({running:false,status:"idle",message:"Ready",lines:[],error:null}),[runCfg,setRunCfg]=useState({host:"",user:"ec2-user",keyPath:"",remoteDir:"/home/ec2-user/option-scanner",csvPublicDir:"",sessionToken:"",minOI:10000,minVolume:10000}),[runPanel,setRunPanel]=useState(true),[lastRunConfig,setLastRunConfig]=useState(null),[logTimes,setLogTimes]=useState([]),[csvInputKey,setCsvInputKey]=useState(0),[tableResetKey,setTableResetKey]=useState(0),[showBestRevision,setShowBestRevision]=useState(0),[completeFilters,setCompleteFilters]=useState({});

const isCall=strategy==="BEAR_CALL";
const[logHeader,setLogHeader]=useState(null),[logCopyLabel,setLogCopyLabel]=useState("Copy log");
const[bestPicksMinProfitEnabled,setBestPicksMinProfitEnabled]=useState(true);
const[stockNameFilter,setStockNameFilter]=useState("");
const[stockMinProfit,setStockMinProfit]=useState("");
const[stockChartPage,setStockChartPage]=useState(0);
const[stockToolbar,setStockToolbar]=useState(null);
const[leastLossFirst,setLeastLossFirst]=useState(false);
const[bestProfitLossRatioFirst,setBestProfitLossRatioFirst]=useState(false);
const[selectedProfitStock,setSelectedProfitStock]=useState("");
const[selectedWidthBand,setSelectedWidthBand]=useState(-1);
const[chartComponents,setChartComponents]=useState(null),[chartLoadError,setChartLoadError]=useState("");
const panelContextRef=useRef({activePanel,runPanel});
panelContextRef.current={activePanel,runPanel};
const lastRunConfigRef=useRef(lastRunConfig);
lastRunConfigRef.current=lastRunConfig;
React.useEffect(()=>{
  if(activePanel!=="analysis"||!rows.length||chartComponents||chartLoadError)return;
  let active=true;
  import("recharts").then(components=>{
    if(active)setChartComponents(components);
  }).catch(error=>{
    if(active)setChartLoadError(error.message||"Unable to load analysis charts.");
  });
  return()=>{active=false};
},[activePanel,rows.length,chartComponents,chartLoadError]);
const strategyLabel=isCall?"Bear Call Spread":"Bull Put Spread";
const optionSide=isCall?"CALL":"PUT";
const resultLatest=isCall?"latest_bcs_results.csv":"latest_bps_results.csv";

React.useEffect(()=>{
  fetch("http://127.0.0.1:8787/api/config").then(r=>r.json()).then(c=>setRunCfg(x=>({...x,host:c.host||x.host,user:c.user||x.user,keyPath:c.keyPath||x.keyPath,remoteDir:c.remoteDir||x.remoteDir,csvPublicDir:c.csvPublicDir||x.csvPublicDir}))).catch(()=>{});
},[]);
React.useEffect(()=>{setLogHeader(activePanel==="scan"&&runPanel?document.querySelector(".runLogHead"):null)},[activePanel,runPanel,controller.lines]);
React.useEffect(()=>{setStockToolbar(activePanel==="analysis"?document.querySelector(".stockProfitFilters"):null)},[activePanel,rows.length]);

const DEFAULT_FILTERS={minOtm:5,maxOtm:20,maxWidth:2000,minPL:1,maxPL:8,minDelta:.05,maxDelta:.10,grades:["A+","A","B","C","D"],search:""};
const load=(data,name,scanConfig=null,sourceTimestamp=null)=>{
  const parsed=normalize(data);
  const cfg=scanConfig||null;
  const loadedStrategy=String(cfg?.strategy||parsed[0]?.STRATEGY||strategy).toUpperCase();
  setStrategy(loadedStrategy==="BEAR_CALL"?"BEAR_CALL":"BULL_PUT");
  const loadedExpiry=cfg?.expiry || expiryFromRows(parsed);
  const loadedExpiryISO=toExpiryISO(loadedExpiry);
  if(loadedExpiryISO){
    setExpiry(loadedExpiryISO);
  }
  setRows(parsed);
  setFileName(name);
  setDataTimestamp(sourceTimestamp||timestampFromName(name));
  setSelected(null);
  setScenario(null);
  if(cfg){
    setMinOtm(num(cfg.minOtm));
    setMaxOtm(num(cfg.maxOtm));
    setMaxWidth(num(cfg.maxWidth));
    setMinPL(num(cfg.minPL));
    setMaxPL(num(cfg.maxPL));
    setMinDelta(num(cfg.minDelta ?? .05));
    setMaxDelta(num(cfg.maxDelta ?? .10));
    setApplied(a=>({...a,minOtm:num(cfg.minOtm),maxOtm:num(cfg.maxOtm),maxWidth:num(cfg.maxWidth),minPL:num(cfg.minPL),maxPL:num(cfg.maxPL),minDelta:num(cfg.minDelta ?? .05),maxDelta:num(cfg.maxDelta ?? .10)}));
  }else{
    setMinOtm(DEFAULT_FILTERS.minOtm);
    setMaxOtm(DEFAULT_FILTERS.maxOtm);
    setMaxWidth(DEFAULT_FILTERS.maxWidth);
    setMinPL(DEFAULT_FILTERS.minPL);
    setMaxPL(DEFAULT_FILTERS.maxPL);
    setMinDelta(DEFAULT_FILTERS.minDelta);
    setMaxDelta(DEFAULT_FILTERS.maxDelta);
    setApplied({...DEFAULT_FILTERS,grades:[...DEFAULT_FILTERS.grades]});
  }
  setSearch("");
  setCompleteFilters({});
  setGradeFilter([...DEFAULT_FILTERS.grades]);
  setTableResetKey(key=>key+1);
};
const handleCsvFile=e=>{
  const f=e.target.files?.[0];
  if(!f)return;
  Papa.parse(f,{
    header:true,
    skipEmptyLines:true,
    complete:r=>load(r.data,f.name,null,new Date(f.lastModified)),
    error:err=>syncController({...controller,status:"error",message:err.message||"Unable to parse CSV",error:err.message||"Unable to parse CSV"})
  });
  e.target.value="";
};

const loadDemo=async()=>{setLoadingDemo(true);try{const text=await fetch(strategy==="BEAR_CALL"?"/sample_bcs_results.csv":"/sample_bps_results.csv").then(r=>r.text());Papa.parse(text,{header:true,skipEmptyLines:true,complete:r=>{load(r.data,`Demo · ${strategyLabel}`);setLoadingDemo(false)}})}catch(e){setLoadingDemo(false)}};

const strategyRows=useMemo(()=>rows.filter(r=>r.STRATEGY===strategy||!r.STRATEGY),[rows,strategy]);
const scored=useMemo(()=>strategyRows.map(r=>{const s=score(r,applied.minOtm,applied.maxOtm,applied.maxWidth,applied.minPL,applied.maxPL);return Object.assign({},r,{SCORE:s})}),[strategyRows,applied.minOtm,applied.maxOtm,applied.maxWidth,applied.minPL,applied.maxPL]);
const matching=useMemo(()=>scored.filter(r=>r.STOCK.toLowerCase().includes(applied.search.toLowerCase())),[scored,applied.search]);

// Base screening is evaluated first. Grade filtering must NOT participate here,
// because grades are recalculated for the current screening universe below.
const screened=useMemo(()=>matching.filter(r=>r["OTM%"]>=applied.minOtm&&r["OTM%"]<=applied.maxOtm&&r.WIDTH<=applied.maxWidth&&r["P:L"]>=applied.minPL&&r["P:L"]<=applied.maxPL&&(!r.SELL_DELTA||(Math.abs(r.SELL_DELTA)>=applied.minDelta&&Math.abs(r.SELL_DELTA)<=applied.maxDelta))),[matching,applied.minOtm,applied.maxOtm,applied.maxWidth,applied.minPL,applied.maxPL,applied.minDelta,applied.maxDelta]);

// Rank the CURRENT screening universe first. The ranking therefore changes
// when OTM / width / P:L criteria change.
const rankedBase=useMemo(()=>[...screened].sort((a,b)=>{
if(sortBy==="PROFIT/LOT")return b["PROFIT/LOT"]-a["PROFIT/LOT"];
if(sortBy==="P:L")return a["P:L"]-b["P:L"];
if(sortBy==="OTM%")return b["OTM%"]-a["OTM%"];
if(sortBy==="WIDTH")return a.WIDTH-b.WIDTH;
return b.SCORE-a.SCORE;
}),[screened,sortBy]);

// Grades are relative to the CURRENT selected criteria, not fixed absolute
// score cut-offs. This prevents a new scan universe from making every valid
// candidate appear as D.
const ranked=useMemo(()=>{
const total=rankedBase.length;
return rankedBase.map((r,index)=>{
const p=total?((index+1)/total):1;
const g=p<=.10?"A+":p<=.30?"A":p<=.60?"B":p<=.85?"C":"D";
return Object.assign({},r,{GRADE:g});
});
},[rankedBase]);

// Grade selection is applied only after the current universe has been scored,
// ranked and graded.
const qualified=useMemo(()=>ranked.filter(r=>applied.grades.includes(r.GRADE)),[ranked,applied.grades]);

const bestPickCandidates=useMemo(()=>bestPicksMinProfitEnabled?qualified.filter(r=>num(r["PROFIT/LOT"])>1000):qualified,[bestPicksMinProfitEnabled,qualified]);
const best=useMemo(()=>bestPickCandidates.slice(0,topN),[bestPickCandidates,topN]);
const gradeKey=r=>`${r.STOCK}|${r.EXPIRY||""}|${r.SELL}|${r.BUY}`;
const gradeByKey=useMemo(()=>{
const m=new Map();
ranked.forEach(r=>m.set(gradeKey(r),r.GRADE));
return m;
},[ranked]);
const allRows=useMemo(()=>matching.map(r=>Object.assign({},r,{GRADE:gradeByKey.get(gradeKey(r))||""})).sort((a,b)=>a.RK-b.RK),[matching,gradeByKey]);
const completeFiltered=useMemo(()=>allRows.filter(r=>completeColumns.every(c=>filterMatch(c.value(r),completeFilters[c.key]))),[allRows,completeFilters]);
const stats=useMemo(()=>({all:strategyRows.length,q:qualified.length,screened:screened.length,stocks:new Set(qualified.map(r=>r.STOCK)).size,bestProfit:qualified.length?Math.max(...qualified.map(r=>r["PROFIT/LOT"])):0,avgPL:qualified.length?qualified.reduce((s,r)=>s+r["P:L"],0)/qualified.length:0,avgScore:qualified.length?qualified.reduce((s,r)=>s+r.SCORE,0)/qualified.length:0}),[strategyRows,qualified,screened]);
const controllerBadge=useMemo(()=>{
  if(controller.running)return {label:controller.status==="starting"?"Starting scan":"Scanner running",tone:"ok"};
  if(controller.status==="error")return {label:"Scan error",tone:"bad"};
  if(controller.status==="offline")return {label:"Controller offline",tone:"warn"};
  if(controller.status==="complete")return {label:"Latest scan ready",tone:"ok"};
  return {label:"Controller idle",tone:"neutral"};
},[controller]);

const plData=useMemo(()=>{
  const lo=num(applied.minPL),hi=num(applied.maxPL);
  const span=Math.max(0.0001,hi-lo);
  const step=span/4;
  const fmt=v=>Number(v).toFixed(2).replace(/\.00$/,"").replace(/(\.\d)0$/,"$1");
  return Array.from({length:4},(_,i)=>{
    const a=lo+i*step;
    const b=i===3?hi:lo+(i+1)*step;
    const count=qualified.filter(r=>{
      const p=num(r["P:L"]);
      return i===3?p>=a&&p<=b:p>=a&&p<b;
    }).length;
    return {name:`${fmt(a)}–${fmt(b)}`,count};
  });
},[qualified,applied.minPL,applied.maxPL]);

// P:L pie drill-down. Keep the exact same boundaries used to build the pie.
const selectedPLRows=useMemo(()=>{
  if(!plSelection)return [];
  const lo=num(applied.minPL),hi=num(applied.maxPL);
  const span=Math.max(0.0001,hi-lo),step=span/4;
  const a=lo+plSelection.index*step;
  const b=plSelection.index===3?hi:lo+(plSelection.index+1)*step;
  return qualified.filter(r=>{
    const p=num(r["P:L"]);
    return plSelection.index===3?p>=a&&p<=b:p>=a&&p<b;
  });
},[plSelection,qualified,applied.minPL,applied.maxPL]);

const handlePLSliceClick=i=>{
  if(!Number.isInteger(i)||!plData[i]||plData[i].count===0)return;
  setSelectedWidthBand(-1);
  setPlSelection(current=>current?.index===i?null:{index:i,name:plData[i].name});
};

// Lower P:L means less loss relative to profit, so the lower band is stronger.
const plColors=["#22c55e","#14b8a6","#f59e0b","#ef4444"];

const widthData=useMemo(()=>[
{name:"0–25",count:qualified.filter(r=>r.WIDTH<=25).length},
{name:"26–50",count:qualified.filter(r=>r.WIDTH>25&&r.WIDTH<=50).length},
{name:"51–100",count:qualified.filter(r=>r.WIDTH>50&&r.WIDTH<=100).length},
{name:"101–150",count:qualified.filter(r=>r.WIDTH>100&&r.WIDTH<=150).length},
{name:"151+",count:qualified.filter(r=>r.WIDTH>150).length}
],[qualified]);

const selectedWidthRows=useMemo(()=>{
  if(selectedWidthBand<0)return [];
  const lowerBounds=[0,25,50,100,150];
  const upperBounds=[25,50,100,150,Infinity];
  return qualified.filter(r=>selectedWidthBand===0
    ?r.WIDTH<=upperBounds[selectedWidthBand]
    :r.WIDTH>lowerBounds[selectedWidthBand]&&r.WIDTH<=upperBounds[selectedWidthBand]);
},[selectedWidthBand,qualified]);

const selectedBreakdownRows=plSelection?selectedPLRows:selectedWidthRows;

const stockData=useMemo(()=>completeFiltered.map((row,index)=>({STOCK:`${row.STOCK} · ${integer(row.SELL)}/${integer(row.BUY)}`,stock:row.STOCK,best:num(row["PROFIT/LOT"]),row,index})).sort((a,b)=>{
if(bestProfitLossRatioFirst){
const ratioA=a.best>0?Math.max(0,num(a.row["LOSS/LOT"]))/a.best:Infinity;
const ratioB=b.best>0?Math.max(0,num(b.row["LOSS/LOT"]))/b.best:Infinity;
return ratioA-ratioB||b.best-a.best||num(a.row["LOSS/LOT"])-num(b.row["LOSS/LOT"]);
}
return leastLossFirst?num(a.row["LOSS/LOT"])-num(b.row["LOSS/LOT"])||b.best-a.best:b.best-a.best;
}),[completeFiltered,leastLossFirst,bestProfitLossRatioFirst]);
const eligibleStockData=useMemo(()=>stockData.filter(item=>item.stock.toLowerCase().includes(stockNameFilter.trim().toLowerCase())&&item.best>=num(stockMinProfit)),[stockData,stockNameFilter,stockMinProfit]);
const stockChartPageSize=40;
const stockChartPages=Math.ceil(eligibleStockData.length/stockChartPageSize);
const currentStockChartPage=Math.min(stockChartPage,Math.max(0,stockChartPages-1));
const filteredStockData=useMemo(()=>eligibleStockData.slice(currentStockChartPage*stockChartPageSize,(currentStockChartPage+1)*stockChartPageSize),[eligibleStockData,currentStockChartPage]);
const chartRenderKey=useMemo(()=>({}),[
chartComponents,chartLoadError,plSelection,selectedPLRows,plData,
strategyLabel,optionSide,stockNameFilter,stockMinProfit,leastLossFirst,
bestProfitLossRatioFirst,filteredStockData,stockData,selectedProfitStock,
widthData,selectedWidthBand,qualified,applied.minOtm,applied.maxOtm
]);
const rowTooltip=r=>`${r.STOCK}\nProfit / lot: ${money(r["PROFIT/LOT"])}    Loss / lot: ${money(r["LOSS/LOT"])}\n${r.STRATEGY?.replace("_"," ")}: SELL ${integer(r.SELL)} ${r.OPTION_TYPE} / BUY ${integer(r.BUY)} ${r.OPTION_TYPE}\nCredit ${money(r.CREDIT)} · Width ${integer(r.WIDTH)}\nOTM ${r["OTM%"].toFixed(2)}% · OTM pts ${r["OTM PTS"].toFixed(2)}\nP:L 1:${r["P:L"].toFixed(2)} · Grade ${r.GRADE} · Score ${r.SCORE}\nLot ${integer(r.LOT)} · Expiry ${r.EXPIRY||"—"}`;

const validateFilters=()=>{
  const checks=[];
  if(num(minOtm)>num(maxOtm))checks.push("OTM min must be <= OTM max");
  if(num(minPL)>num(maxPL))checks.push("P:L min must be <= P:L max");
  if(num(minDelta)<0||num(maxDelta)>1||num(minDelta)>num(maxDelta))checks.push("Delta range must be between 0 and 1");
  if(num(maxWidth)<=0)checks.push("Spread width must be greater than zero");
  return checks;
};
const applyFilters=()=>{
  const errors=validateFilters();
  if(errors.length){
    setFilterNotice(errors.join(" • "));
    return;
  }
  setFilterNotice("");
  setApplied({minOtm,maxOtm,maxWidth,minPL,maxPL,minDelta,maxDelta,grades:[...gradeFilter],search});
  setShowBestRevision(revision=>revision+1);
  setGradeOpen(false);
};
const resetScreen=()=>{const grades=["A+","A","B","C","D"];setMinOtm(5);setMaxOtm(20);setMaxWidth(2000);setMinPL(1);setMaxPL(8);setMinDelta(.05);setMaxDelta(.10);setSearch("");setGradeFilter(grades);setFilterNotice("");setApplied({minOtm:5,maxOtm:20,maxWidth:2000,minPL:1,maxPL:8,minDelta:.05,maxDelta:.10,grades,search:""});setShowBestRevision(revision=>revision+1);setGradeOpen(false)};
const openStrategy=useCallback(r=>{setSelected(r);setScenario({lots:1,spot:r.SPOT,sellStrike:r.SELL,buyStrike:r.BUY,lotSize:r.LOT,sellBid:r.SELL_BID,sellOffer:r.SELL_OFFER,buyBid:r.BUY_BID,buyOffer:r.BUY_OFFER,sellPrice:r.SELL_BID||0,buyPrice:r.BUY_OFFER||0})},[]);
const updateScenario=(key,value)=>setScenario(s=>({...s,[key]:value}));
const calc=useMemo(()=>{if(!selected||!scenario)return null;const lots=Math.max(1,num(scenario.lots)),spot=num(scenario.spot),sellStrike=num(scenario.sellStrike),buyStrike=num(scenario.buyStrike),lotSize=Math.max(1,num(scenario.lotSize)),sellPrice=num(scenario.sellPrice),buyPrice=num(scenario.buyPrice);const credit=sellPrice-buyPrice,width=Math.abs(buyStrike-sellStrike),quantity=lotSize*lots,maxProfit=credit*quantity,maxLoss=(width-credit)*quantity,breakeven=isCall?sellStrike+credit:sellStrike-credit,otmPts=isCall?sellStrike-spot:spot-sellStrike,otm=spot>0?(otmPts/spot)*100:0,pl=maxProfit>0?maxLoss/maxProfit:0;return{lots,spot,sellStrike,buyStrike,lotSize,sellPrice,buyPrice,credit,width,maxProfit,maxLoss,breakeven,otm,otmPts,pl,quantity};},[selected,scenario]);
const setRun=(k,v)=>setRunCfg(x=>({...x,[k]:v}));

const syncController=(x)=>{
  const {activePanel:currentPanel,runPanel:isRunPanelOpen}=panelContextRef.current;
  const trackLogs=currentPanel==="scan"&&isRunPanelOpen;
  const nextController=trackLogs?x:{...x,lines:[]};
  if(trackLogs&&Array.isArray(x.lines)){
    const previous=controllerLinesRef.current;
    const linesChanged=x.lines.length!==previous.length||x.lines.some((line,index)=>line!==previous[index]);
    if(linesChanged){
      const timestamp=new Date().toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",second:"2-digit"});
      setLogTimes(times=>{
        if(x.lines.length===previous.length+1&&previous.every((line,index)=>line===x.lines[index]))return [...times,timestamp].slice(-x.lines.length);
        if(previous.length===500&&x.lines.length===500&&previous.slice(1).every((line,index)=>line===x.lines[index]))return [...times.slice(1),timestamp];
        return x.lines.map((_,index)=>times[index]||timestamp);
      });
      controllerLinesRef.current=x.lines;
    }
  }
  setController(current=>{
    const sameLines=Array.isArray(nextController.lines)&&Array.isArray(current.lines)&&nextController.lines.length===current.lines.length&&nextController.lines.every((line,index)=>line===current.lines[index]);
    if(current.running===nextController.running&&current.status===nextController.status&&current.message===nextController.message&&current.resultFile===nextController.resultFile&&current.error===nextController.error&&sameLines)return current;
    return nextController;
  });
};
const copyScanLog=async()=>{
  const text=(controller.lines||[]).map((line,index)=>`${logTimes[index]||""} ${line}`.trim()).join("\n");
  try{
    if(navigator.clipboard?.writeText){
      await navigator.clipboard.writeText(text);
    }else{
      const textarea=document.createElement("textarea");
      textarea.value=text;
      textarea.setAttribute("readonly","");
      textarea.style.position="fixed";
      textarea.style.opacity="0";
      document.body.appendChild(textarea);
      textarea.select();
      const copied=document.execCommand("copy");
      textarea.remove();
      if(!copied)throw new Error("Clipboard copy is unavailable");
    }
    setLogCopyLabel("Copied");
  }catch{
    setLogCopyLabel("Copy failed");
  }
  window.setTimeout(()=>setLogCopyLabel("Copy log"),1600);
};

const loadLatestResults=(scanConfig=null,resultFile="")=>{
  const sourceName=resultFile||controller.resultFile||"";
  fetch(`http://127.0.0.1:8787/api/results/${resultLatest}?ts=${Date.now()}`).then(r=>{if(!r.ok)throw new Error("No latest scan result is available yet.");return r.text()}).then(t=>Papa.parse(t,{header:true,skipEmptyLines:true,complete:r=>load(r.data,sourceName||"EC2 Scan",scanConfig)})).catch(e=>setController(current=>({...current,status:"error",message:e.message,error:e.message})));
};
const loadLatest=()=>loadLatestResults(lastRunConfig);
const pollController=async signal=>{
  try{
    const response=await fetch("http://127.0.0.1:8787/api/status",{signal});
    if(!response.ok)throw new Error(`Controller status returned HTTP ${response.status}`);
    const status=await response.json();
    syncController(status);
    if(status.status==="complete"&&status.resultFile&&loadedResult.current!==status.resultFile){
      loadedResult.current=status.resultFile;
      loadLatestResults(lastRunConfigRef.current,status.resultFile);
    }
  }catch(error){
    if(error.name==="AbortError")return;
    setController(current=>({...current,status:"offline",message:"Local controller not running"}));
  }
};
React.useEffect(()=>{
  let stopped=false;
  let timer;
  let request;
  const poll=async()=>{
    request=new AbortController();
    await pollController(request.signal);
    if(!stopped)timer=setTimeout(poll,2000);
  };
  poll();
  return()=>{
    stopped=true;
    clearTimeout(timer);
    request?.abort();
  };
},[strategy]);

const runScan=async()=>{
  try{
    if(!expiry)throw new Error("Select an expiry date before running the scan.");
    const scanConfig={
      strategy,
      minOtm:num(minOtm),
      maxOtm:num(maxOtm),
      maxWidth:num(maxWidth),
      minPL:num(minPL),
      maxPL:num(maxPL),
      minDelta:num(minDelta),
      maxDelta:num(maxDelta),
      minOI:num(runCfg.minOI),
      minVolume:num(runCfg.minVolume),
      expiry:String(expiry).trim()
    };
    const payload={...runCfg,...scanConfig};
    setLastRunConfig(scanConfig);
    setApplied(a=>({...a,...scanConfig}));
    setLogTimes([]);
    const r=await fetch("http://127.0.0.1:8787/api/run",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify(payload)
    });
    if(!r.ok)throw new Error((await r.json()).error||"Unable to start scan");
    const startedAt=new Date().toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",second:"2-digit"});
    controllerLinesRef.current=[];
    setController(x=>({...x,running:true,status:"starting",message:`Starting scan · ${startedAt}`,lines:[]}));
  }catch(e){
    syncController({running:false,status:"error",message:e.message,lines:[],error:e.message});
  }
};


const switchStrategy=next=>{
  if(controller.running)return;
  setStrategy(next);setRows([]);setFileName("");setSelected(null);setScenario(null);setPlSelection(null);setExpiry("");setCompleteFilters({});setTableResetKey(key=>key+1);setSearch("");setApplied({...DEFAULT_FILTERS,grades:[...DEFAULT_FILTERS.grades]});setMinOtm(5);setMaxOtm(20);setMaxWidth(2000);setMinPL(1);setMaxPL(8);setMinDelta(.05);setMaxDelta(.10);setGradeFilter([...DEFAULT_FILTERS.grades]);setGradeOpen(false);setLogTimes([]);
};
const{ResponsiveContainer,BarChart,Bar,XAxis,YAxis,Tooltip,CartesianGrid,PieChart,Pie,Cell,Legend,ScatterChart,Scatter,ZAxis,ReferenceLine}=chartComponents||{};

return <div className="app">
 
<header className="topbar">
<div className="brand"><div className="eyebrow">OPTIONS CREDIT SPREAD · TRADING ANALYTICS</div><h1>Options Spread Workbench</h1><p>Scan Bull Put and Bear Call credit spreads using the same screening and risk framework.</p></div>
<div className="actions"><button onClick={loadLatest}>↻ Latest scan</button><label className="upload"><input key={csvInputKey} type="file" accept=".csv,text/csv" onChange={handleCsvFile}/><span>＋ Choose CSV</span></label><button onClick={loadDemo}>{loadingDemo?"Loading…":"Demo · 176"}</button>{rows.length>0&&<button onClick={()=>{setRows([]);setFileName("");setSelected(null);setScenario(null);setPlSelection(null)}}>Clear</button>}</div>
</header>
<nav className="workspaceTabs" aria-label="Workbench panels"><button type="button" className={activePanel==="scan"?"active":""} aria-selected={activePanel==="scan"} onClick={()=>setActivePanel("scan")}>Scan Opportunities</button><button type="button" className={activePanel==="analysis"?"active":""} aria-selected={activePanel==="analysis"} onClick={()=>setActivePanel("analysis")}>Analyze Opportunities</button><button type="button" className={activePanel==="tracker"?"active":""} aria-selected={activePanel==="tracker"} onClick={()=>setActivePanel("tracker")}>Analyse Opportunities - New</button></nav>
{activePanel!=="tracker"&&<div className="strategyTabs"><button className={!isCall?"active":""} onClick={()=>switchStrategy("BULL_PUT")}>Bull Put Spread</button><button className={isCall?"active":""} onClick={()=>switchStrategy("BEAR_CALL")}>Bear Call Spread</button></div>}

{activePanel==="scan"&&<section className="runPanel">
<div className="runHead"><div><span className="pill">⚙ EC2 SCAN CONTROL</span><h2>Configure & run scanner</h2><p>Set execution/screening rules here before the EC2 scan. The controller starts EC2 if needed, prepares the scanner, saves the scanner .env on EC2, and runs the selected strategy.</p></div><div className="runHeadMeta"><span className={"controllerBadge "+controllerBadge.tone}>{controllerBadge.label}</span><button className="collapse" onClick={()=>setRunPanel(!runPanel)}>{runPanel?"Hide":"Show"}</button></div></div>
{runPanel&&<><div className="runGrid"><label>EC2 Public IP<input value={runCfg.host} onChange={e=>setRun("host",e.target.value)}/></label><label>SSH User<input value={runCfg.user} onChange={e=>setRun("user",e.target.value)}/></label><label>SSH Key<input value={runCfg.keyPath} onChange={e=>setRun("keyPath",e.target.value)}/></label><label>Remote folder<input value={runCfg.remoteDir} onChange={e=>setRun("remoteDir",e.target.value)}/></label><label>Expiry date<input type="date" min={localDateISO()} max={addMonthsISO(3)} value={/^\d{4}-\d{2}-\d{2}$/.test(String(expiry||""))?expiry:""} onChange={e=>setExpiry(e.target.value)}/><small>Used exactly by the EC2 scanner; no automatic fallback.</small></label><label>Session token<div className="sessionTokenField"><input type={showSessionToken?"text":"password"} placeholder="Paste fresh Breeze session token" value={runCfg.sessionToken} onChange={e=>setRun("sessionToken",e.target.value)}/><button type="button" className="sessionTokenToggle" aria-label={showSessionToken?"Hide session token":"Show session token"} title={showSessionToken?"Hide session token":"Show session token"} onClick={()=>setShowSessionToken(value=>!value)}><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">{showSessionToken?<><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></>:<><path d="M3 3l18 18M10.6 5.2A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a16 16 0 0 1-3.1 3.8M6.2 6.3C3.5 8.1 2 12 2 12s3.6 7 10 7c1.5 0 2.8-.4 4-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></>}</svg></button></div><small>Only sent to EC2 for this scan; API credentials come from the Windows .env.</small></label><label>OTM min<input type="number" step=".1" value={minOtm} onChange={e=>setMinOtm(num(e.target.value))}/>%</label><label>OTM max<input type="number" step=".1" value={maxOtm} onChange={e=>setMaxOtm(num(e.target.value))}/>%</label><label>Max spread width<input type="number" value={maxWidth} onChange={e=>setMaxWidth(num(e.target.value))}/>₹</label><label>Min P:L<input type="number" step=".1" value={minPL} onChange={e=>setMinPL(num(e.target.value))}/></label><label>Max P:L<input type="number" step=".1" value={maxPL} onChange={e=>setMaxPL(num(e.target.value))}/></label><label>Min OI<input type="number" value={runCfg.minOI} onChange={e=>setRun("minOI",num(e.target.value))}/></label><label>Min volume<input type="number" value={runCfg.minVolume} onChange={e=>setRun("minVolume",num(e.target.value))}/></label><div className="runRules"><b>Scan configuration</b><span>Expiry {formatExpiryDisplay(expiry)} · OTM {minOtm}–{maxOtm}% · Width ≤ ₹{maxWidth} · P:L 1:{minPL}–1:{maxPL} · OI ≥ {integer(runCfg.minOI)} · Volume ≥ {integer(runCfg.minVolume)}</span></div></div><div className="runActions"><button className="runBtn" disabled={controller.running} onClick={runScan}>{controller.running?"⏳ Running…":`🚀 Run ${strategyLabel}`}</button><button className="testBtn" onClick={pollController}>↻ Refresh status</button><span className={"controllerStatus "+(controller.status==="complete"?"ok":controller.status==="error"?"bad":"")}>● {controller.message}</span></div><div className="runLog"><div className="runLogHead"><strong>SCAN LOG</strong><span>{controller.status}</span></div><div className="runLogScroll">{controller.lines?.map((x,i)=><div className="runLogLine" key={i}><span className="runLogTime">{logTimes[i]||"—"}</span><span>{x}</span></div>)}{!controller.lines?.length&&<div className="runLogEmpty">No scanner log received yet.</div>}</div></div></>}
</section>}

{activePanel==="tracker"&&<iframe className="trackerFrame" src={`/opportunity-tracker.html?strategy=${strategy}${trackerController?`&controller=${encodeURIComponent(trackerController)}`:""}`} title="Analyse Opportunities - New" />}

{activePanel==="analysis"&&<>{!rows.length?<section className="empty"><div className="dropIcon">CSV</div><h2>Load your scanner results</h2><p>Use the current scanner result CSV. All analysis runs locally in your browser.</p><div className="emptyActions"><label className="upload primary"><input key={csvInputKey} type="file" accept=".csv,text/csv" onChange={handleCsvFile}/><span>Choose CSV</span></label><button className="text primaryText" onClick={loadDemo}>Load demo dataset</button></div></section>:
<>
<div className="fileBar"><span>● <b>{fileName}</b> · <b>{stats.all}</b> strategies loaded</span><span><b>{stats.q}</b> qualified · <b>{stats.all-stats.q}</b> outside · <b>{applied.grades.length}/5</b> grades active · OTM {applied.minOtm}–{applied.maxOtm}% · P:L {applied.minPL}–{applied.maxPL}</span></div>

<section className="filters">
<div className="filterTitle">BEST-PICK SCREEN <span>Set criteria, then apply</span></div>
<label>OTM min <input type="number" step=".1" value={minOtm} onChange={e=>setMinOtm(num(e.target.value))}/>%</label>
<label>OTM max <input type="number" step=".1" value={maxOtm} onChange={e=>setMaxOtm(num(e.target.value))}/>%</label>
<label>Max width <input type="number" value={maxWidth} onChange={e=>setMaxWidth(num(e.target.value))}/>₹</label><label>P:L min <input type="number" step=".1" value={minPL} onChange={e=>setMinPL(num(e.target.value))}/></label><label>P:L max <input type="number" step=".1" value={maxPL} onChange={e=>setMaxPL(num(e.target.value))}/></label>
<div className="gradeFilterWrap"><span className="fieldLabel">Grade</span><button className="gradeSelect" onClick={()=>setGradeOpen(!gradeOpen)}>{gradeFilter.length===5?"All Grades":gradeFilter.length+" selected"} <span>⌄</span></button>{gradeOpen&&<div className="gradeMenu" onClick={e=>e.stopPropagation()}>{["A+","A","B","C","D"].map(g=><label key={g}><input type="checkbox" checked={gradeFilter.includes(g)} onChange={()=>setGradeFilter(x=>x.includes(g)?x.filter(v=>v!==g):[...x,g])}/><Grade g={g}/><span>{g==="A+"?"Exceptional":g==="A"?"Strong":g==="B"?"Good":g==="C"?"Watch":"Weak"}</span></label>)}<div className="gradeActions"><button className="selectAll" onClick={()=>setGradeFilter(["A+","A","B","C","D"])}>Select all</button><button className="deselectAll" onClick={()=>setGradeFilter([])}>Deselect all</button></div><div className="pendingNote">Selection changes apply when you click Apply Filters.</div></div>}</div>
<label>Search <input className="search" placeholder="Stock..." value={search} onChange={e=>setSearch(e.target.value)}/></label>
<label>Best picks <select value={topN} onChange={e=>setTopN(num(e.target.value))}><option value="5">Top 5</option><option value="10">Top 10</option><option value="15">Top 15</option><option value="25">Top 25</option></select></label>
<label>Rank by <select value={sortBy} onChange={e=>setSortBy(e.target.value)}><option value="SCORE">Opportunity score</option><option value="PROFIT/LOT">Profit / lot</option><option value="P:L">P:L</option><option value="OTM%">Far OTM</option><option value="WIDTH">Narrow width</option></select></label>
<label className="bestProfitFilter"><input type="checkbox" checked={bestPicksMinProfitEnabled} onChange={e=>setBestPicksMinProfitEnabled(e.target.checked)}/><span>List only picks over ₹1,000 profit / lot</span></label>
<div className="filterActions"><button className="apply" onClick={applyFilters}>✓ Apply Filters</button><button className="reset" onClick={resetScreen}>Reset</button></div>
{filterNotice&&<div className="filterNotice" role="alert">{filterNotice}</div>}
</section>

<section className="cards">
<Metric title="CSV UNIVERSE" value={stats.all} sub="all loaded strategies"/>
<Metric title="QUALIFIED" value={stats.q} sub={stats.stocks+" stocks · "+stats.screened+" pass base rules"} tone="green"/>
<Metric title="BEST PROFIT / LOT" value={money(stats.bestProfit)} sub="maximum filtered profit" tone="green"/>
<Metric title="AVERAGE P:L" value={"1:"+stats.avgPL.toFixed(2)} sub={"avg opportunity score "+stats.avgScore.toFixed(0)} tone="amber"/>
</section>

<section className="hero">
<div><span className="pill">⚡ LIVE SCREENING LOGIC</span><div style={{display:"flex",alignItems:"center",gap:16,flexWrap:"wrap"}}><h2 style={{margin:0}}>Opportunity ranking</h2><span style={{fontSize:11,fontWeight:800,color:"#b7c5d9",letterSpacing:".08em"}}>EXPIRY</span><strong style={{fontSize:16,color:"#ffffff"}}>{formatExpiryDisplay(expiry)}</strong><span style={{fontSize:11,fontWeight:800,color:"#b7c5d9",letterSpacing:".08em"}}>DATA USED</span><strong style={{fontSize:14,color:"#ffffff"}}>{formatDataTimestamp(dataTimestamp)}</strong></div><p>Score = OTM 35% + P:L 30% + width 20% + credit/spot 15%. Grades are relative to the currently selected scan criteria. Use this as a shortlist, not as a trade signal.</p></div>
<div className="heroStats"><div><b>{best.length}</b><span>best picks</span></div><div><b>{stats.all}</b><span>strategies</span></div><div><b>{stats.q?Math.round(stats.q/stats.all*100):0}%</b><span>pass rate</span></div></div>
</section>

<div className="colorLegend"><span><i className="dot aplus"></i>A+ Exceptional</span><span><i className="dot a"></i>A Strong</span><span><i className="dot b"></i>B Good</span><span><i className="dot c"></i>C Watch</span><span><i className="dot d"></i>D Weak</span><span className="legendNote">Row tint = opportunity grade</span></div>

<OpportunityTable
  key={tableResetKey}
  best={best}
  allRows={allRows}
  completeFiltered={completeFiltered}
  completeColumns={completeColumns}
  completeFilters={completeFilters}
  setCompleteFilters={setCompleteFilters}
  onOpenStrategy={openStrategy}
  showBestRevision={showBestRevision}
/>

{chartLoadError?<div className="chartsLoading" role="alert">Charts could not be loaded: {chartLoadError}. Your CSV results are still available above.</div>:!chartComponents?<div className="chartsLoading" role="status">Loading analysis charts…</div>:<section className="charts">
<Chart renderKey={chartRenderKey} title="P:L distribution" sub={plSelection?`Selected ${plSelection.name} · ${selectedPLRows.length} matching strategies · click another slice`:"Click a P:L range to show matching stocks · green = stronger risk/reward · red = weaker risk/reward"}><ResponsiveContainer><PieChart><Pie data={plData} dataKey="count" nameKey="name" cx="50%" cy="46%" outerRadius={108} innerRadius={62} paddingAngle={3} label>{plData.map((x,i)=><Cell key={i} fill={plColors[i]} cursor={x.count>0?"pointer":"default"} onMouseDown={event=>event.preventDefault()} onClick={()=>handlePLSliceClick(i)} style={plSelection?.index===i?{filter:"brightness(.78)"}:undefined}/>)}</Pie><Tooltip/><Legend/></PieChart></ResponsiveContainer></Chart>
<Chart renderKey={chartRenderKey} wide title="Best profit by stock" sub="Highest profit/lot among qualified stocks · each bar is the best {strategyLabel} found for that stock" plotClassName="stockProfitPlot" toolbar={<div className="stockProfitToolbar"><div className="stockProfitFilters"><label>Stock<input type="search" value={stockNameFilter} onChange={e=>setStockNameFilter(e.target.value)} placeholder="Filter stock"/></label><label>Min profit / lot<input type="number" min="0" step="500" value={stockMinProfit} onChange={e=>setStockMinProfit(e.target.value)} placeholder="Any"/></label><label className="stockSortToggle"><input type="checkbox" checked={leastLossFirst} onChange={e=>setLeastLossFirst(e.target.checked)}/><span>Least loss first, then best profit</span></label><button type="button" onClick={()=>{setStockNameFilter("");setStockMinProfit("")}}>Clear</button><span>{filteredStockData.length} of {stockData.length} stocks</span></div><div className="stockProfitLegend" aria-label="Profit per lot color legend">{STOCK_PROFIT_BANDS.map(band=><span key={band.min}><i style={{background:band.color}}/>{band.label}</span>)}</div></div>}><div className="stockProfitChart" style={{height:Math.max(350,filteredStockData.length*26)}}>{filteredStockData.length?<ResponsiveContainer><BarChart data={filteredStockData} layout="vertical" margin={{top:5,right:30,left:8,bottom:5}}><CartesianGrid strokeDasharray="3 3" stroke="#dbe4ef"/><XAxis type="number" tickFormatter={integer}/><YAxis type="category" dataKey="STOCK" width={135} interval={0} tick={<StockTick selectedStock={selectedProfitStock}/>} tickLine={false} axisLine={false}/><Tooltip cursor={{fill:"#eef7f6"}} content={({active,payload,label})=>{if(!active||!payload?.length)return null;const item=filteredStockData.find(x=>x.STOCK===label);const r=item?.row;if(!r)return null;return <div style={{background:"#fff",border:"1px solid #dbe4ef",borderRadius:10,padding:"10px 12px",boxShadow:"0 8px 20px #17243a18",minWidth:210}}><div style={{fontWeight:900,color:"#17243a",marginBottom:5}}>{r.STOCK}</div><div style={{fontSize:12}}>Profit / lot: <b style={{color:"#087f5b"}}>{money(r["PROFIT/LOT"])}</b></div><div style={{fontSize:12,marginTop:3}}>Loss / lot: <b style={{color:"#b42318"}}>{money(r["LOSS/LOT"])}</b></div><div style={{fontSize:11,color:"#61758e",marginTop:4}}>{strategyLabel}: SELL {integer(r.SELL)} {optionSide} / BUY {integer(r.BUY)} {optionSide}</div><div style={{fontSize:11,color:"#61758e",marginTop:3}}>Credit {money(r.CREDIT)} · Width {integer(r.WIDTH)}</div><div style={{fontSize:11,color:"#61758e",marginTop:3}}>OTM {r["OTM%"].toFixed(2)}% · OTM pts {r["OTM PTS"].toFixed(2)}</div><div style={{fontSize:11,color:"#61758e",marginTop:3}}>P:L 1:{r["P:L"].toFixed(2)} · Grade {r.GRADE} · Score {r.SCORE}</div><div style={{fontSize:10,color:"#8a9aab",marginTop:6}}>Lot {integer(r.LOT)} · Expiry {r.EXPIRY||"—"}</div></div>}}/><Bar dataKey="best" name="Profit / lot" radius={[0,7,7,0]} cursor="pointer" onMouseDown={event=>event.preventDefault()} onClick={entry=>{const item=entry?.payload||entry;const row=item?.row||item;if(!row?.STOCK)return;setSelectedProfitStock(row.STOCK);openStrategy(row)}}>
{filteredStockData.map((x,i)=><Cell key={i} cursor="pointer" fill={stockProfitColor(x.best)} style={x.STOCK===selectedProfitStock?{filter:"brightness(.78)"}:undefined}/>)}</Bar></BarChart></ResponsiveContainer>:<div className="stockProfitEmpty">No stocks match these filters.</div>}</div></Chart>
<Chart renderKey={chartRenderKey} title="Spread width" sub="Green → amber → red as width/risk increases"><ResponsiveContainer><BarChart data={widthData}><CartesianGrid strokeDasharray="3 3" stroke="#dbe4ef"/><XAxis dataKey="name"/><YAxis allowDecimals={false}/><Tooltip/><Bar dataKey="count" name="Strategies" radius={[7,7,2,2]}>{widthData.map((_,i)=><Cell key={i} cursor="pointer" onMouseDown={event=>event.preventDefault()} onClick={()=>{setPlSelection(null);setSelectedWidthBand(index=>index===i?-1:i)}} fill={["#22c55e","#f59e0b","#3b82f6","#ef4444","#991b1b"][i]} style={selectedWidthBand===i?{filter:"brightness(.78)"}:undefined}/>)}</Bar></BarChart></ResponsiveContainer></Chart>
<Chart renderKey={chartRenderKey} wide title="OTM vs profit" sub="Each dot is a qualified strategy · select a point to open its full What-If details"><ResponsiveContainer><ScatterChart margin={{top:15,right:15,bottom:5,left:10}}><CartesianGrid stroke="#dbe4ef"/><XAxis type="number" dataKey="OTM%" name="OTM" unit="%"/><YAxis type="number" dataKey="PROFIT/LOT" name="Profit / lot" tickFormatter={integer}/><ZAxis range={[50,95]}/><Tooltip cursor={{stroke:"#64748b",strokeDasharray:"4 4"}} content={({active,payload})=>{const r=payload?.[0]?.payload;if(!active||!r)return null;return <div style={{background:"#fff",border:"1px solid #dbe4ef",borderRadius:10,padding:"10px 12px",boxShadow:"0 8px 20px #17243a18",minWidth:220}}><div style={{fontWeight:900,color:"#17243a",marginBottom:5}}>{r.STOCK}</div><div style={{fontSize:12}}>Profit / lot: <b style={{color:"#087f5b"}}>{money(r["PROFIT/LOT"])}</b></div><div style={{fontSize:12,marginTop:3}}>Loss / lot: <b style={{color:"#b42318"}}>{money(r["LOSS/LOT"])}</b></div><div style={{fontSize:11,color:"#61758e",marginTop:4}}>{strategyLabel}: SELL {integer(r.SELL)} {optionSide} / BUY {integer(r.BUY)} {optionSide}</div><div style={{fontSize:11,color:"#61758e",marginTop:3}}>Credit {money(r.CREDIT)} · Width {integer(r.WIDTH)}</div><div style={{fontSize:11,color:"#61758e",marginTop:3}}>OTM {r["OTM%"].toFixed(2)}% · OTM pts {r["OTM PTS"].toFixed(2)}</div><div style={{fontSize:11,color:"#61758e",marginTop:3}}>P:L 1:{r["P:L"].toFixed(2)} · Grade {r.GRADE} · Score {r.SCORE}</div><div style={{fontSize:10,color:"#8a9aab",marginTop:6}}>Lot {integer(r.LOT)} · Expiry {r.EXPIRY||"—"}</div></div>}}/><ReferenceLine x={applied.minOtm} stroke="#f59e0b" strokeDasharray="5 5"/><ReferenceLine x={applied.maxOtm} stroke="#ef4444" strokeDasharray="5 5"/>{["A+","A","B","C","D"].map(g=><Scatter key={g} name={g} data={qualified.filter(r=>r.GRADE===g)} fill={g==="A+"?"#16a34a":g==="A"?"#0f766e":g==="B"?"#2563eb":g==="C"?"#f59e0b":"#ef4444"} cursor="pointer" onClick={entry=>openStrategy(entry?.payload||entry)}/>)}</ScatterChart></ResponsiveContainer></Chart>
</section>}
{(plSelection||selectedWidthBand>=0)&&<section className="panel chartBreakdown" style={{marginTop:16}}>
  <div className="tabs">
    <span><b>{plSelection?"P:L RANGE":"SPREAD WIDTH"}</b> · {plSelection?.name||widthData[selectedWidthBand]?.name}</span>
    <span className="hint">{selectedBreakdownRows.length} matching {selectedBreakdownRows.length===1?"strategy":"strategies"} · click a row to open the What-If Workbench</span>
    <button className="reset" aria-label="Close chart details" title="Close details" onClick={()=>{setPlSelection(null);setSelectedWidthBand(-1)}}>×</button>
  </div>
  <div className="table">
    {selectedBreakdownRows.length?<table><thead><tr style={{position:"sticky",top:0,zIndex:5}}><th>STOCK</th><th>GRADE</th><th>SPOT</th><th>SELL</th><th>BUY</th><th>OTM</th><th>WIDTH</th><th>CREDIT</th><th>PROFIT/LOT</th><th>LOSS/LOT</th><th>P:L</th></tr></thead>
    <tbody>{selectedBreakdownRows.map((r,i)=><tr className={"clickable scoreRow "+gradeClass(r.GRADE)} onClick={()=>openStrategy(r)} key={r.STOCK+"-"+r.SELL+"-"+r.BUY+"-breakdown-"+i}>
      <td className="stock">{r.STOCK}</td><td style={{textAlign:"center"}}><Grade g={r.GRADE}/></td><td style={{textAlign:"right",fontVariantNumeric:"tabular-nums"}}>{plainNum(r.SPOT)}</td><td style={{textAlign:"right",fontVariantNumeric:"tabular-nums"}}>{integer(r.SELL)}</td><td style={{textAlign:"right",fontVariantNumeric:"tabular-nums"}}>{integer(r.BUY)}</td><td style={{textAlign:"right",fontVariantNumeric:"tabular-nums"}}>{r["OTM%"].toFixed(2)}%</td><td style={{textAlign:"right",fontVariantNumeric:"tabular-nums"}}>{integer(r.WIDTH)}</td><td style={{textAlign:"right",fontVariantNumeric:"tabular-nums"}}>{plainNum(r.CREDIT)}</td><td className="profit" style={{textAlign:"right",fontVariantNumeric:"tabular-nums"}}>{plainNum(r["PROFIT/LOT"])}</td><td className="loss" style={{textAlign:"right",fontVariantNumeric:"tabular-nums"}}>{plainNum(r["LOSS/LOT"])}</td><td style={{textAlign:"right",fontVariantNumeric:"tabular-nums"}}><b>1:{r["P:L"].toFixed(2)}</b></td>
    </tr>)}</tbody></table>:<div className="completeTableToolbar"><b>No matching strategies in this range.</b></div>}
  </div>
</section>}
</>}</>}

{stockToolbar&&createPortal(<div className="stockChartPager"><button type="button" disabled={currentStockChartPage===0} onClick={()=>setStockChartPage(currentStockChartPage-1)}>←</button><span>{eligibleStockData.length?`${currentStockChartPage*stockChartPageSize+1}–${Math.min((currentStockChartPage+1)*stockChartPageSize,eligibleStockData.length)} of ${eligibleStockData.length} spreads`:"0 spreads"}</span><button type="button" disabled={currentStockChartPage>=stockChartPages-1} onClick={()=>setStockChartPage(currentStockChartPage+1)}>→</button></div>,stockToolbar)}
{stockToolbar&&createPortal(<label className="stockSortToggle" title="Sort spreads by lowest loss relative to profit"><input type="checkbox" checked={bestProfitLossRatioFirst} onChange={e=>setBestProfitLossRatioFirst(e.target.checked)}/><span>Best profit / loss ratio (least loss per profit)</span></label>,stockToolbar)}
{logHeader&&createPortal(<button type="button" className="runLogCopy" onClick={copyScanLog} disabled={!controller.lines?.length} title="Copy scan log">{logCopyLabel}</button>,logHeader)}
{selected&&scenario&&calc&&<div className="overlay" onClick={()=>setSelected(null)}><aside className="drawer" onClick={e=>e.stopPropagation()}>
  <div className="drawerTop"><div><span className="pill dark">LIVE {isCall?"BEAR CALL":"BULL PUT"} SCENARIO</span><h2>{selected.STOCK}</h2><p>Scanner rank #{selected.RK} · dashboard score {selected.SCORE}{selected.EXPIRY&&" · "+selected.EXPIRY}</p></div><button className="close" onClick={()=>setSelected(null)}>×</button></div>
  <div className="gradeBig"><Grade g={selected.GRADE}/><strong>{selected.SCORE}</strong><span>Opportunity score</span></div>
  <div className="scenarioSection"><div className="sectionTitle">WHAT-IF WORKBENCH <span>all execution inputs editable · derived values recalculate instantly</span></div>
    <div className="scenarioInputs fullScenario">
      <label>Qty / Lots<input type="number" min="1" step="1" value={scenario.lots} onChange={e=>updateScenario("lots",e.target.value)}/><small>Total quantity: {integer(calc.quantity)}</small></label>
      <label>Lot size<input type="number" min="1" step="1" value={scenario.lotSize} onChange={e=>updateScenario("lotSize",e.target.value)}/><small>Scanner: {integer(selected.LOT)}</small></label>
      <label>Spot<input type="number" step=".05" value={scenario.spot} onChange={e=>updateScenario("spot",e.target.value)}/><small>Scanner: {money(selected.SPOT)}</small></label>
      <label>Sell strike<input type="number" value={scenario.sellStrike} onChange={e=>updateScenario("sellStrike",e.target.value)}/><small>Scanner: {integer(selected.SELL)}</small></label>
      <label>Buy strike<input type="number" value={scenario.buyStrike} onChange={e=>updateScenario("buyStrike",e.target.value)}/><small>Scanner: {integer(selected.BUY)}</small></label>
      <label>Sell {optionSide} BID<input type="number" step=".01" value={scenario.sellBid} onChange={e=>{updateScenario("sellBid",e.target.value);updateScenario("sellPrice",e.target.value)}}/><small>Scanner: {money(selected.SELL_BID)}</small></label>
      <label>Sell {optionSide} OFFER<input type="number" step=".01" value={scenario.sellOffer} onChange={e=>updateScenario("sellOffer",e.target.value)}/><small>Scanner: {money(selected.SELL_OFFER)}</small></label>
      <label>Buy {optionSide} BID<input type="number" step=".01" value={scenario.buyBid} onChange={e=>updateScenario("buyBid",e.target.value)}/><small>Scanner: {money(selected.BUY_BID)}</small></label>
      <label>Buy {optionSide} OFFER<input type="number" step=".01" value={scenario.buyOffer} onChange={e=>{updateScenario("buyOffer",e.target.value);updateScenario("buyPrice",e.target.value)}}/><small>Scanner: {money(selected.BUY_OFFER)}</small></label>
      <label>Actual sell fill<input type="number" step=".01" value={scenario.sellPrice} onChange={e=>updateScenario("sellPrice",e.target.value)}/><small>Used for P/L calculation</small></label>
      <label>Actual buy fill<input type="number" step=".01" value={scenario.buyPrice} onChange={e=>updateScenario("buyPrice",e.target.value)}/><small>Used for P/L calculation</small></label>
    </div>
    <button className="scenarioReset" onClick={()=>openStrategy(selected)}>↺ Reset to scanner values</button>
  </div>
  <div className="legs"><D k={isCall?"SELL CALL":"SELL PUT"} v={integer(calc.sellStrike)}/><D k={isCall?"BUY CALL":"BUY PUT"} v={integer(calc.buyStrike)}/><D k="WIDTH" v={money(calc.width)}/></div>
  <div className="riskbar"><div><span>MAX PROFIT</span><b>{money(calc.maxProfit)}</b></div><div><span>MAX LOSS</span><b>{money(calc.maxLoss)}</b></div></div>
  <div className="detailGrid"><D k="NET CREDIT" v={money(calc.credit)}/><D k="BREAKEVEN" v={money(calc.breakeven)}/><D k="OTM" v={calc.otm.toFixed(2)+"%"}/><D k="OTM PTS" v={calc.otmPts.toFixed(2)}/><D k="P:L" v={calc.pl>=0?"1:"+calc.pl.toFixed(2):"Invalid"}/><D k="TOTAL QTY" v={integer(calc.quantity)}/></div>
  <div className="executionNote"><b>SCANNER VS WHAT-IF</b><span>Original CSV remains unchanged. This panel is temporary scenario analysis.</span><em>Default calculation uses SELL at bid and BUY at offer; actual fills can be overridden independently.</em></div>
  <div className="why"><b>Live strategy analysis</b><p>Edit spot, strikes, bid/offer prices, actual fills, lot size or number of lots. Width, credit, OTM, breakeven, max profit, max loss and P:L recalculate automatically.</p></div>
</aside></div>}

<footer>Options Spread Workbench · Bull Put + Bear Call · local-only analytics</footer>
</div>
}
const OpportunityTable=React.memo(function OpportunityTable({best,allRows,completeFiltered,completeColumns,completeFilters,setCompleteFilters,onOpenStrategy,showBestRevision}){
const[view,setView]=useState("all");
const[page,setPage]=useState(1);
const[pageSize,setPageSize]=useState(25);
const[hoveredRow,setHoveredRow]=useState(null);
const showBestRevisionRef=useRef(showBestRevision);
const displayed=view==="best"?best:completeFiltered;
const totalPages=Math.max(1,Math.ceil(displayed.length/pageSize));
const safePage=Math.min(page,totalPages);
const paged=view==="best"?displayed:displayed.slice((safePage-1)*pageSize,safePage*pageSize);
React.useEffect(()=>setPage(1),[completeFiltered]);
React.useEffect(()=>{
  if(showBestRevisionRef.current===showBestRevision)return;
  showBestRevisionRef.current=showBestRevision;
  setView("best");
  setPage(1);
},[showBestRevision]);
const numericHeaders=["SPOT","SELL","BUY","SELL IV","BUY IV","OTM","WIDTH","CREDIT","LOT","PROFIT/LOT","LOSS/LOT","BREAKEVEN","P:L","SCORE","SELL BID","SELL OFFER","BUY BID","BUY OFFER","OTM PTS","OTM%"];
const cellStyle={textAlign:"right",fontVariantNumeric:"tabular-nums"};
const renderCell=(row,column,index)=>{
  const key=column.key;
  const completeClass=`col-${column.group}`;
  if(key==="STOCK")return <td key={key} className={view==="all"?"stock "+completeClass:"stock"}>{row.STOCK}</td>;
  if(key==="GRADE")return <td key={key} className={view==="all"?completeClass:""} style={{textAlign:"center"}}>{row.GRADE?<Grade g={row.GRADE}/>:<span style={{opacity:.45}}>—</span>}</td>;
  if(key==="SPOT")return <td key={key} className={view==="all"?completeClass:""} style={cellStyle}>{plainNum(row.SPOT)}</td>;
  if(key==="SELL"||key==="BUY")return <td key={key} className={view==="all"?completeClass:""} style={cellStyle}>{integer(row[key])}</td>;
  if(key==="SELL_IV"||key==="BUY_IV")return <td key={key} className={view==="all"?completeClass:""} style={cellStyle}>{row[key]>0?row[key].toFixed(2)+"%":"—"}</td>;
  if(key==="OTM%")return <td key={key} className={view==="all"?completeClass:""} style={cellStyle}>{row["OTM%"].toFixed(2)}%</td>;
  if(key==="OTM PTS")return <td key={key} className={completeClass} style={cellStyle}>{row["OTM PTS"].toFixed(2)}</td>;
  if(key==="WIDTH"||key==="LOT")return <td key={key} className={view==="all"?completeClass:""} style={cellStyle}>{integer(row[key])}</td>;
  if(key==="CREDIT"||key==="BREAKEVEN")return <td key={key} className={view==="all"?completeClass:""} style={cellStyle}>{plainNum(row[key])}</td>;
  if(key==="PROFIT/LOT")return <td key={key} className={"profit "+(view==="all"?completeClass:"")} style={cellStyle}>{plainNum(row["PROFIT/LOT"])}</td>;
  if(key==="LOSS/LOT")return <td key={key} className={"loss "+(view==="all"?completeClass:"")} style={cellStyle}>{plainNum(row["LOSS/LOT"])}</td>;
  if(key==="P:L")return <td key={key} className={view==="all"?completeClass:""} style={cellStyle}><b>1:{row["P:L"].toFixed(2)}</b></td>;
  if(key==="SCORE")return <td key={key} className={completeClass} style={cellStyle}><b>{row.SCORE}</b></td>;
  if(key==="RANK")return <td key={key}><span className="rankBadge">{(safePage-1)*pageSize+index+1}</span></td>;
  if(key==="SELL_BID"||key==="SELL_OFFER"||key==="BUY_BID"||key==="BUY_OFFER")return <td key={key} className={completeClass} style={cellStyle}>{plainNum(row[key])}</td>;
  return null;
};
const columns=view==="all"?completeColumns:[{key:"RANK",label:"RANK"},{key:"STOCK",label:"STOCK"},{key:"GRADE",label:"GRADE"},{key:"SPOT",label:"SPOT"},{key:"SELL",label:"SELL"},{key:"BUY",label:"BUY"},{key:"SELL_IV",label:"SELL IV"},{key:"BUY_IV",label:"BUY IV"},{key:"OTM%",label:"OTM%"},{key:"WIDTH",label:"WIDTH"},{key:"CREDIT",label:"CREDIT"},{key:"LOT",label:"LOT"},{key:"PROFIT/LOT",label:"PROFIT/LOT"},{key:"LOSS/LOT",label:"LOSS/LOT"},{key:"BREAKEVEN",label:"BREAKEVEN"},{key:"P:L",label:"P:L"}];
return <>
<section className="panel">
  <div className="tabs">
    <button className={view==="best"?"active":""} onClick={()=>{setView("best");setPage(1)}}>⭐ Best Picks <span className="tabCount">{best.length}</span></button>
    <button className={view==="all"?"active":""} onClick={()=>{setView("all");setPage(1)}}>☷ Complete CSV <span className="tabCount">{completeFiltered.length}</span></button>
    <span className="hint">Complete CSV starts with every loaded strategy · column filters narrow this table · Apply Filters controls Best Picks</span>
  </div>
  <div className="table" style={{width:"100%",maxWidth:"100%",height:"68vh",maxHeight:"68vh",overflowX:"auto",overflowY:"auto",boxSizing:"border-box",WebkitOverflowScrolling:"touch"}}>
    {view==="all"&&<div className="completeTableToolbar" style={{position:"sticky",top:0,zIndex:7}}><span><b>Complete CSV</b> · {completeFiltered.length} of {allRows.length} rows</span><button onClick={()=>setCompleteFilters({})}>Clear column filters</button><span className="filterHelp">Text = contains · numeric = exact or use &gt; / &lt; / &gt;= / &lt;=</span></div>}
    <table className={view==="all"?"completeTable":""} style={{width:"max-content",minWidth:"100%",tableLayout:"auto",whiteSpace:"nowrap"}}>
      <thead>
        <tr style={{position:"sticky",top:view==="all"?42:0,zIndex:6}}>{columns.map(column=><th key={column.key} className={view==="all"?`col-${column.group}`:""} style={{textAlign:numericHeaders.includes(column.label)?"right":column.key==="GRADE"?"center":"left",whiteSpace:"nowrap"}}>{column.label||column.key}</th>)}</tr>
        {view==="all"&&<tr className="columnFilterRow" style={{position:"sticky",top:0,zIndex:5}}>{completeColumns.map(column=><th key={column.key} className={`col-${column.group}`} style={{textAlign:"left"}}><input aria-label={`Filter ${column.label}`} value={completeFilters[column.key]||""} onChange={event=>setCompleteFilters(current=>({...current,[column.key]:event.target.value}))} placeholder="Filter…"/></th>)}</tr>}
      </thead>
      <tbody>{paged.map((row,index)=><tr className={"clickable scoreRow "+gradeClass(row.GRADE)} onMouseEnter={event=>setHoveredRow({row,x:event.clientX,y:event.clientY})} onMouseMove={event=>setHoveredRow(current=>current?{...current,x:event.clientX,y:event.clientY}:current)} onMouseLeave={()=>setHoveredRow(null)} onClick={()=>onOpenStrategy(row)} key={`${row.STOCK}-${row.SELL}-${row.BUY}-${index}`}>{columns.map(column=>renderCell(row,column,index))}</tr>)}</tbody>
    </table>
  </div>
  {view==="all"&&<div className="pagination"><span>Showing <b>{displayed.length?((safePage-1)*pageSize+1):0}–{Math.min(safePage*pageSize,displayed.length)}</b> of <b>{displayed.length}</b></span><div><button disabled={safePage<=1} onClick={()=>setPage(safePage-1)}>← Prev</button><select value={pageSize} onChange={event=>{setPageSize(num(event.target.value));setPage(1)}}><option value="25">25 / page</option><option value="50">50 / page</option><option value="100">100 / page</option><option value="999999">All</option></select><button disabled={safePage>=totalPages} onClick={()=>setPage(safePage+1)}>Next →</button></div></div>}
</section>
{hoveredRow&&<HoverCard row={hoveredRow.row} x={hoveredRow.x} y={hoveredRow.y}/>}
</>;
},(previous,next)=>previous.best===next.best&&previous.allRows===next.allRows&&previous.completeFiltered===next.completeFiltered&&previous.completeFilters===next.completeFilters&&previous.setCompleteFilters===next.setCompleteFilters&&previous.showBestRevision===next.showBestRevision);

function Metric({title,value,sub,tone=""}){return <div className={"metric "+tone}><small>{title}</small><strong>{value}</strong><em>{sub}</em></div>}
function Grade({g}){return <span className={"grade g"+gradeClass(g)}>{g}</span>}
function D({k,v}){return <div className="d"><small>{k}</small><b>{v}</b></div>}
function RowTooltip({row}){return <span className="rowTooltipTrigger">{row.STOCK}<span className="rowTooltipCard"><strong>{row.STOCK}</strong><span>Profit / lot: <b className="tooltipProfit">{money(row["PROFIT/LOT"])}</b></span><span>Loss / lot: <b className="tooltipLoss">{money(row["LOSS/LOT"])}</b></span><span className="tooltipMuted">{row.STRATEGY?.replace("_"," ")}: SELL {integer(row.SELL)} {row.OPTION_TYPE} / BUY {integer(row.BUY)} {row.OPTION_TYPE}</span><span className="tooltipMuted">Credit {money(row.CREDIT)} · Width {integer(row.WIDTH)}</span><span className="tooltipMuted">OTM {row["OTM%"].toFixed(2)}% · OTM pts {row["OTM PTS"].toFixed(2)}</span><span className="tooltipMuted">P:L 1:{row["P:L"].toFixed(2)} · Grade {row.GRADE} · Score {row.SCORE}</span><span className="tooltipFine">Lot {integer(row.LOT)} · Expiry {row.EXPIRY||"—"}</span></span></span>}
function HoverCard({row,x,y}){return <div className="hoverCard" style={{left:Math.min(x+12,window.innerWidth-325),top:Math.min(y+12,window.innerHeight-190)}}><strong>{row.STOCK}</strong><span>Profit / lot: <b className="tooltipProfit">{money(row["PROFIT/LOT"])}</b></span><span>Loss / lot: <b className="tooltipLoss">{money(row["LOSS/LOT"])}</b></span><span className="tooltipMuted">{row.STRATEGY?.replace("_"," ")}: SELL {integer(row.SELL)} {row.OPTION_TYPE} / BUY {integer(row.BUY)} {row.OPTION_TYPE}</span><span className="tooltipMuted">Credit {money(row.CREDIT)} · Width {integer(row.WIDTH)}</span><span className="tooltipMuted">OTM {row["OTM%"].toFixed(2)}% · OTM pts {row["OTM PTS"].toFixed(2)}</span><span className="tooltipMuted">P:L 1:{row["P:L"].toFixed(2)} · Grade {row.GRADE} · Score {row.SCORE}</span><span className="tooltipFine">Lot {integer(row.LOT)} · Expiry {row.EXPIRY||"—"}</span></div>}
function StockTick({x,y,payload,selectedStock}){const isSelected=payload.value===selectedStock;return <g transform={`translate(${x},${y})`}><text x={-8} y={0} dy="4" textAnchor="end" fontSize="9" fontWeight={isSelected?900:400} fill={isSelected?"#253348":"#61758e"} style={{fontFamily:"inherit",whiteSpace:"nowrap"}}>{payload.value}</text></g>}
const Chart=React.memo(function Chart({renderKey,title,sub,wide,toolbar,plotClassName="",children}){const chartTitle=title==="Best profit by stock"?"Profit by spread":title;const chartSub=title==="Best profit by stock"?"Each bar is one spread from the filtered Complete CSV · hover for strategy details":sub;return <div className={"chart "+(wide?"wide":"")}><div className="head"><h2>{chartTitle}</h2><p>{chartSub}</p>{toolbar}</div><div className={"plot "+plotClassName}>{children}</div></div>},(previous,next)=>previous.renderKey===next.renderKey&&previous.title===next.title&&previous.sub===next.sub&&previous.wide===next.wide&&previous.plotClassName===next.plotClassName);
createRoot(document.getElementById("root")).render(<App/>);
