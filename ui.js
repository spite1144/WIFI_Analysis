const $ = id => document.getElementById(id)
const show = (id, value) => $(id).textContent = value
const stamp = t => new Date(t).toLocaleTimeString()
const time = () => new Date().toISOString()
let live, networks = [], historyData = [], points = [], events = [], speed, scanned
let paused = false, timer, busy = false, closed = false

async function api(path, body={}) {
  const response = await fetch('/' + path, {method:'POST', body:JSON.stringify(body), headers:{
    'X-Session':document.querySelector('meta[name=session]').content
  }, signal:AbortSignal.timeout(85000)})
  const result = await response.json()
  if (!response.ok || result.error) throw Error(result.error || 'Restart the app and reopen the dashboard.')
  return result
}

function metric(id, value, unit) {
  show(id, value ?? '—')
  if (value != null && unit) {
    const label = document.createElement('em')
    label.textContent = ' ' + unit
    $(id).append(label)
  }
}

function render() {
  const {signal, noise, channel, rate, band, id, name, quality} = live || {}
  show('status', closed ? 'Stopped' : paused ? 'Paused' : live ? '● Live · '+stamp(live.time) : 'Unavailable')
  show('ssid', live ? name || 'Private network name' : 'Waiting for Wi-Fi')
  metric('signal', signal ?? quality, signal == null ? '%' : 'dBm')
  metric('rate', rate, 'Mbps')
  metric('channel', channel)
  metric('snr', noise && signal ? signal-noise : null, 'dB')
  metric('floor',noise,'dBm')
  metric('band',band || (id && networks.find(n=>n.id===id && n.channel===channel)?.band),'GHz')
  show('details', live ? 'BSSID  '+(id || 'Unavailable') +
    (!name || !id ? ' · Check Location permissions if network identifiers are hidden.' : '') :
    'No active connection data.')
  $('events').replaceChildren(...events.slice(-5).reverse().map(e => {
    const line = document.createElement('div')
    line.textContent = stamp(e.time)+' · '+e.change
    return line
  }))
  dashboard()
  extras()
  draw()
}

async function refresh() {
  clearTimeout(timer)
  if (busy || paused || closed) return
  busy = true
  try {
    const next = await api('live')
    if (paused || closed) return
    if (live?.id && next.id && live.id !== next.id) {
      events.push({time:time(),from:live.id,to:next.id,gap:Date.now()-Date.parse(live.time),change:live.name && live.name === next.name ?
        'Access point changed on the same network' : 'Connection changed'})
      if (events.length > 100) events.shift()
    }
    const match=next.id && networks.find(n=>n.id===next.id && n.channel===next.channel)
    live = {...next,band:next.band||match?.band,width:next.width||match?.width,time:time()}
    historyData.push(live)
    recordWalk()
    if (historyData.length > 120) historyData.shift()
    $('notice').hidden = true
  } catch (error) {
    live = null
    $('notice').hidden = false
    show('notice', error.message)
  } finally {
    busy = false
    render()
    if (!paused && !closed) timer = setTimeout(refresh, Number($('interval').value)*1000)
  }
}

let page = 'overview', baseline
function navigate(next) {
  const tab = document.querySelector('[data-page="'+next+'"]')
  if (!tab) return
  page = next
  document.querySelectorAll('[data-pages]').forEach(el=>el.hidden=!el.dataset.pages.split(' ').includes(page))
  document.querySelectorAll('[data-page]').forEach(el=>{
    el.classList.toggle('active',el === tab)
    if (el === tab) el.setAttribute('aria-current','page')
    else el.removeAttribute('aria-current')
  })
  show('title',tab.textContent)
  if (page==='coverage' || page==='walk') {
    show('walkHeading',page==='coverage' ? 'Floor plan & heatmap' : 'Compare locations')
    $('walkHeading').prepend(document.querySelector('[data-page="'+page+'"] svg').cloneNode(true))
    $('map').classList.remove('readonly')
    plot()
  }
  toggle(false)
  window.scrollTo(0,0)
  render()
}
function toggle(open) {
  $('sidebar').classList.toggle('open',open)
  $('menu').setAttribute('aria-expanded',String(open))
}
$('menu').onclick = () => toggle(!$('sidebar').classList.contains('open'))
document.addEventListener('click',e=>{
  if (!e.target.closest('aside,#menu')) toggle(false)
})
document.addEventListener('keydown',e=>{if(e.key==='Escape') toggle(false)})
document.querySelectorAll('[data-page],[data-go]').forEach(el=>{
  el.onclick = ()=>navigate(el.dataset.page || el.dataset.go)
})
const scheme = matchMedia('(prefers-color-scheme: dark)')
function theme() {
  document.documentElement.classList.toggle('dark',$('theme').value==='dark' || ($('theme').value==='auto' && scheme.matches))
  draw()
}
scheme.addEventListener('change',theme)
$('theme').onchange = theme
$('series').onchange = draw
$('formula').onclick = ()=>$('explain').showModal()
$('quickScan').onclick = ()=>{navigate('nearby');$('scan').click()}
$('download').onclick = ()=>$('save').click()
$('baseline').onclick = $('replace').onclick = ()=>{
  if (!live || paused || Date.now()-Date.parse(live.time)>12000) return
  if (baseline && !confirm('Replace the saved baseline?')) return
  baseline = {...live}
  capture('Baseline')
  navigate('compare')
}
function line(parent,label,value,tone) {
  const row = document.createElement('div')
  row.className = 'line'
  const key = document.createElement('span'), val = document.createElement('b')
  key.textContent = label
  val.textContent = value
  if (tone) val.style.color = 'var(--'+tone+')'
  row.append(key,val)
  $(parent).append(row)
}
function bar(parent,label,value,max=100,tone='blue') {
  line(parent,label,value)
  const track = document.createElement('progress')
  track.max=max
  track.value=value
  track.style.setProperty('--tone','var(--'+tone+')')
  track.setAttribute('aria-label',label)
  $(parent).append(track)
}
const clamp = n => Math.round(Math.max(0,Math.min(100,n)))
const snr = d => d?.noise && d.signal ? d.signal-d.noise : null
const color = n => n == null ? 'sub' : n>=82 ? 'good' : n>=65 ? 'blue' : n>=45 ? 'warn' : 'bad'
function dashboard() {
  const {signal,quality,noise,channel,band,name,id} = live || {}
  const strength = signal == null ? quality : clamp((signal+90)*2.5)
  const ratio = snr(live)
  const values = [strength,ratio==null ? null : clamp((ratio-5)*100/30)].filter(n=>n!=null)
  const score = values.length ? Math.round(values.reduce((a,b)=>a+b)/values.length) : null
  show('score',score ?? '—')
  show('sideScore',score==null?'—':score+'/100')
  $('ring').style.setProperty('--pct',(score??0)+'%')
  $('ring').style.setProperty('--tone','var(--'+color(score)+')')
  show('summary',score==null ? 'Waiting for measurements' : score>=82 ? 'Excellent wireless link' : score>=65 ? 'Good wireless link' : score>=45 ? 'Fair wireless link' : 'Weak wireless link')
  show('meters','')
  if (strength!=null) bar('meters',signal==null?'Quality':'Signal',strength,100,color(strength))
  if (ratio!=null) bar('meters','SNR',values.at(-1),100,color(values.at(-1)))
  else line('meters','SNR','Unavailable')
  $('status').classList.toggle('idle',paused || !live)
  show('updated',live ? 'Last reading at '+stamp(live.time) : 'No connection data')
  $('baseline').disabled = $('replace').disabled = !live || paused || Date.now()-Date.parse(live.time)>12000
  const currentBand = band || (id && networks.find(n=>n.id===id && n.channel===channel)?.band)
  const peers = networks.filter(n=>currentBand && n.band===currentBand && channel && n.channel===channel)
  show('channelNote',scanned ? 'Last scan at '+stamp(scanned) : 'Scan nearby networks to compare primary channels.')
  show('shortlist','')
  line('shortlist','Current channel',channel ? [currentBand && currentBand+' GHz','Ch '+channel].filter(Boolean).join(' · ') : '—')
  line('shortlist','Access points on channel',scanned && currentBand && channel ? peers.length : '—')
  const checks = []
  if (!live) checks.push(['Wi-Fi','Check the adapter and connection','warn'])
  else {
    if (signal!=null) checks.push(['Signal',signal>=-67?'Good coverage':'Try moving closer',signal>=-67?'good':'warn'])
    else checks.push(['RSSI','Unavailable on this adapter','warn'])
    if (ratio!=null) checks.push(['Signal to noise',ratio>=25?'Clear signal':'Check for interference',ratio>=25?'good':'warn'])
    if (!id || !name) checks.push(['Network identity','Check location access','warn'])
    if (peers.length>=3) checks.push(['Shared channel',peers.length+' access points observed','warn'])
    if (paused) checks.unshift(['Paused','Showing the last reading','warn'])
  }
  const probe=pings.at(-1)
  if(probe?.local.ms>=20||probe?.local.loss>0)checks.push(['Gateway','Retest near the router and compare with Ethernet','warn'])
  if(probe?.remote.ms>=70||probe?.remote.loss>0)checks.push(['Internet','Check a second endpoint before blaming the ISP','warn'])
  if(speed?.loaded.ms-speed?.idle.ms>60)checks.push(['Latency under load','Retest with traffic management enabled','warn'])
  show('diagnostics','')
  show('alerts','')
  checks.sort((a,b)=>Number(a[2]==='good')-Number(b[2]==='good')).forEach((check,i)=>{
    line('diagnostics',...check)
    if(i<3) line('alerts',...check)
  })
  line('diagnostics','Internet download',speed ? speed.mbps+' Mbps at '+stamp(speed.time) : 'Not tested')
  if(page==='nearby' && scanned && $('rows').dataset.current!==(id||'')) table()
  if(page==='mesh') {
    show('nodes','')
    const nodes=networks.filter(n=>name && n.name===name)
    if (!nodes.length) show('nodes',name ? 'No matches in this scan. Scan again to refresh.' : 'Network name unavailable.')
    nodes.forEach(n=>line('nodes',n.id || 'Private address',(n.signal??'—')+' dBm'+(id && n.id===id?' · Connected':'')))
    if (!events.length) show('events','No access point changes observed.')
  }
  if(page==='compare') {
    show('diff','')
    show('comparison',baseline ? 'Baseline saved at '+stamp(baseline.time)+(baseline.id && id && baseline.id!==id ? ' · Access point changed' : '') : 'Save a baseline before moving or changing router settings.')
    if(baseline) for(const [key,label,unit] of [['signal','Signal','dBm'],['noise','Noise','dBm'],['rate','Transmit rate','Mbps'],['channel','Channel',''],['quality','Adapter quality','%']]) {
      const a=baseline[key], b=live?.[key]
      if (a!=null || b!=null) line('diff',label,(a??'—')+' → '+(b??'—')+' '+unit)
    }
  }
  if(page==='reports') {
    show('report','')
    for(const [label,val] of [['History samples',historyData.length],['Access points',networks.length],['Location readings',points.length],['Connection changes',events.length],['Baseline',baseline ? stamp(baseline.time) : 'Not saved'],['Download',speed ? speed.mbps+' Mbps':'Not tested']]) line('report',label,val)
  }
}
function spectrum() {
  const groups = new Map()
  for(const n of networks) if(n.band && n.channel) {
    const key=n.band+' GHz · Ch '+n.channel
    groups.set(key,(groups.get(key)||0)+1)
  }
  show('bars',groups.size ? '' : 'No channel data available yet.')
  for(const [name,count] of [...groups].sort((a,b)=>b[1]-a[1])) bar('bars',name,count,Math.max(...groups.values()))
}
function draw() {
  const canvas=$('chart'), w=canvas.clientWidth, h=canvas.clientHeight
  if(!w) return
  const scale=window.devicePixelRatio||1
  canvas.width=w*scale
  canvas.height=h*scale
  const ctx=canvas.getContext('2d')
  ctx.scale(scale,scale)
  const css=getComputedStyle(document.documentElement)
  const ink=key=>css.getPropertyValue('--'+key).trim()
  const key=$('series').value
  const get=d=>key==='snr'?snr(d):d[key]
  const data=historyData.filter(d=>get(d)!=null)
  const unit={signal:'dBm',snr:'dB',rate:'Mbps',quality:'%'}[key]
  const min=key==='signal'?-120:0
  const max=key==='signal'?0:key==='quality'?100:Math.max(10,Math.ceil(Math.max(0,...data.map(get))*1.1/10)*10)
  const y=v=>12+(h-40)*(max-v)/(max-min)
  ctx.font='12px system-ui'
  for(let i=0;i<=4;i++){
    const v=Math.round(min+(max-min)*i/4)
    ctx.fillStyle=ink('sub')
    ctx.fillText(v,0,y(v)+4)
    ctx.fillStyle=ink('edge')
    ctx.fillRect(42,y(v),w-43,1)
  }
  show('range',data.length+' samples · '+unit)
  show('average',data.length ? 'Average '+(data.reduce((s,d)=>s+get(d),0)/data.length).toFixed(1)+' '+unit : 'No readings for this metric')
  if(!data.length) return
  const first=Date.parse(data[0].time), last=Date.parse(data.at(-1).time)
  const x=d=>46+(w-56)*(Date.parse(d.time)-first)/Math.max(1,last-first)
  ctx.fillStyle=ink('sub')
  ctx.fillText(stamp(first),42,h-3)
  if(last>first) ctx.fillText(stamp(last),w-90,h-3)
  function plotLine(rows,value,tone) {
    if(!rows.length) return
    ctx.beginPath()
    rows.forEach(d=>ctx.lineTo(x(d),y(value(d))))
    ctx.strokeStyle=ink(tone)
    ctx.lineWidth=2.3
    ctx.stroke()
    const end=rows.at(-1)
    ctx.beginPath()
    ctx.arc(x(end),y(value(end)),4,0,Math.PI*2)
    ctx.fillStyle=ink(tone)
    ctx.fill()
  }
  plotLine(data,get,'blue')
  if(key==='signal' && data.some(d=>d.noise!=null)) {
    plotLine(data.filter(d=>d.noise!=null),d=>d.noise,'warn')
    $('average').append(' · Blue: RSSI · Amber: noise')
  }
}
$('pause').onclick = () => {
  paused = !paused
  clearTimeout(timer)
  show('pause',paused ? 'Resume' : 'Pause')
  render()
  if (!paused) refresh()
}
$('interval').onchange = refresh
$('reset').onclick = () => { historyData = []; events = []; render() }
window.addEventListener('resize',()=>{draw();extras();planChannels()})

function table() {
  $('rows').dataset.current=live?.id||''
  const query = $('search').value.toLowerCase(), filter = $('filter').value
  const matches = networks.filter(n => (!filter || filter === n.band) &&
    [n.name,n.id,String(n.channel??'')].some(s => (s || '').toLowerCase().includes(query)) &&
    (!$('ownership').value || (live?.name && n.name && (n.name===live.name)===($('ownership').value==='own'))))
  const order=$('order').value
  if(order==='name') matches.sort((a,b)=>(a.name||'').localeCompare(b.name||''))
  if(order==='channel') matches.sort((a,b)=>a.channel-b.channel)
  if(order==='width') matches.sort((a,b)=>(b.width||0)-(a.width||0))
  visible=matches
  const counts = new Map()
  $('rows').replaceChildren(...matches.map(n => {
    const tr = document.createElement('tr')
    for (const value of [n.name || 'Hidden or private',n.id,n.band && n.band+' GHz',n.channel,
      n.signal == null ? null : n.signal+' dBm']) {
      const td = tr.insertCell()
      td.textContent = value ?? '—'
    }
    tr.insertCell().textContent=n.width?n.width+' MHz':'—'
    const check=document.createElement('input')
    check.type='checkbox'
    check.disabled=!n.id
    check.checked=selected.has(n.id)
    check.setAttribute('aria-label','Compare '+(n.name||'private network'))
    check.onchange=()=>{if(check.checked)selected.add(n.id);else selected.delete(n.id);apGraph()}
    tr.insertCell().append(check)
    if (n.id && n.id === live?.id) tr.cells[0].textContent += ' · Connected'
    if (n.channel && n.band) {
      const key = n.band+' GHz · Ch '+n.channel
      counts.set(key,(counts.get(key)||0)+1)
    }
    return tr
  }))
  $('channels').replaceChildren(...[...counts].sort((a,b)=>b[1]-a[1]).map(([key,count])=>{
    const chip = document.createElement('span')
    chip.textContent = key+' × '+count
    return chip
  }))
  spectrum()
  apGraph()
  planChannels()
  if (scanned) show('scanInfo',stamp(scanned)+' · '+matches.length+' of '+networks.length+
    ' visible · Counts by primary channel, not airtime usage.')
}
$('filter').onchange = $('search').oninput = table
$('scan').onclick = async () => {
  $('scan').disabled = true

  show('scanInfo','Scanning nearby networks…')
  try {
    networks = (await api('scan')).sort((a,b)=>(b.signal??-200)-(a.signal??-200))
    scanned = time()
    scans.push({time:scanned,networks})
    if(scans.length>60) scans.shift()
    table()
    render()
  } catch (e) { show('scanInfo',e.message) }
  finally { $('scan').disabled = false }
}
$('quit').onclick = async () => {
  if (!confirm('Stop monitoring? Unsaved readings will be discarded.')) return
  if (persisting) await persist()
  await api('quit')
  closed = true
  clearTimeout(timer)
  document.body.textContent = 'WiFi Analysis stopped. You can close this tab.'
}
let snapshots=[], tests=[], aliases={}, scans=[], visible=[], selected=new Set()
let net={}, pings=[], dnsResults={}, route='', lanResult=null, toastTimer, scanTimer, stopping=false
let persisting=false, saveQueue=Promise.resolve(), choice=null
const val=id=>$(id).value
const num=id=>Number(val(id))
const checked=id=>$(id).checked
const fmt=(v,unit='')=>v==null || v===''?'—':v+(unit?' '+unit:'')
const fresh=()=>live && !paused && Date.now()-Date.parse(live.time)<12000
const mean=a=>a.length ? +(a.reduce((s,n)=>s+n,0)/a.length).toFixed(1) : null
const palette=['#1581ed','#e79226','#16aa84','#b883fa','#f36784','#00b6d3']
function toast(msg) {
  clearTimeout(toastTimer)
  show('toast',msg)
  $('toast').hidden=false
  toastTimer=setTimeout(()=>$('toast').hidden=true,4200)
}
function options(id,items,preferred=val(id)) {
  const list=items.map(item=>Array.isArray(item)?new Option(item[1],item[0]):new Option(item,item))
  $(id).replaceChildren(...list)
  if(list.some(o=>o.value===String(preferred))) $(id).value=preferred
}
function tiles(id,items) {
  $(id).replaceChildren(...items.map(([label,value])=>{
    const box=document.createElement('div'),text=document.createElement('strong')
    text.textContent=fmt(value)
    box.append(label,text)
    return box
  }))
}
function canvas(id) {
  const el=$(id), w=el.clientWidth,h=el.clientHeight,r=window.devicePixelRatio||1
  if(!w || !h)return
  el.width=w*r;el.height=h*r
  const c=el.getContext('2d')
  c.scale(r,r)
  c.font='11px system-ui'
  return {c,w,h,ink:getComputedStyle(el).color}
}
function graph(id,series,legend,unit) {
  const scene=canvas(id)
  if(!scene)return
  const {c,w,h,ink}=scene
  const values=series.flatMap(a=>a.data).filter(Number.isFinite)
  if(!values.length){
    c.fillStyle=ink
    c.fillText('Waiting for measurements',12,h/2)
    show(legend,'No '+unit+' readings yet.')
    return
  }
  const min=unit==='dBm'?-110:0, max=unit==='dBm'?0:Math.max(10,...values)*1.1
  const y=v=>14+(h-36)*(max-v)/(max-min)
  for(let i=0;i<=4;i++){
    const v=min+i*(max-min)/4
    c.fillStyle=ink
    c.fillText(Math.round(v),1,y(v)+4)
    c.globalAlpha=.15;c.fillRect(41,y(v),w-44,1);c.globalAlpha=1
  }
  show(legend,'')
  series.forEach(({name,data},i)=>{
    const color=palette[i%palette.length]
    c.beginPath();c.lineWidth=2;c.strokeStyle=color
    let connected=false
    data.forEach((v,j)=>{
      if(!Number.isFinite(v)){connected=false;return}
      const x=45+(w-56)*j/Math.max(1,data.length-1)
      if(connected)c.lineTo(x,y(v));else c.moveTo(x,y(v))
      connected=true
      c.fillStyle=color;c.fillRect(x-2,y(v)-2,4,4)
    })
    c.stroke()
    const tag=document.createElement('span')
    tag.style.borderLeft='4px solid '+color
    tag.style.padding='0 9px'
    tag.textContent=name+' '+fmt(data.at(-1),unit)
    $(legend).append(tag)
  })
}
function apGraph(){
  const list=selected.size?networks.filter(n=>selected.has(n.id)):visible.slice(0,4)
  graph('apChart',list.map(n=>({name:n.name||'Ch '+n.channel,data:scans.map(scan=>
    n.id?scan.networks.find(a=>a.id===n.id)?.signal:scan.networks===networks?n.signal:null)})),'apLegend','dBm')
}
function extras(){
  const d=live||{}
  show('pill',[d.name,fmt(d.signal,'dBm'),d.channel?'Ch '+d.channel:''].filter(Boolean).join(' · '))
  show('rf',fresh()?'RSSI '+fmt(d.signal,'dBm')+' · Estimated distance '+fmt(estimate(d),'m')+' · '+fmt(d.band,'GHz'):'Waiting for a fresh reading.')
  show('surveyCount',walking?'Walk session · '+track.length+' readings':'')
  if(page==='monitor'){
    tiles('readouts',[['SSID',d.name],['BSSID',d.id],['Interface',d.interface],['Country',d.country],
      ['PHY standard',d.phy],['Security',d.security],['Width',fmt(d.width,'MHz')],['Adapter quality',fmt(d.quality,'%')],
      ['Receive rate',fmt(d.rx,'Mbps')],['Default IPv4',net.ip],['Default gateway',net.gateway],['DNS servers',net.dns]])
    show('routeNote','Default route'+(net.interface?' via '+net.interface:'')+' may use Ethernet or VPN. A dash means the value is unavailable.')
  }
  if(page==='overview'||page==='monitor'){
    graph('latencyChart',['local','remote'].map((k,i)=>({name:i?'Internet':'Gateway',data:pings.map(d=>d[k].ms)})),'pingLegend','ms')
    graph('rateChart',[{name:'Transmit',data:historyData.map(d=>d.rate)}],'rateLegend','Mbps')
    graph('ratioChart',[{name:'SNR',data:historyData.map(snr)}],'ratioLegend','dB')
  }
  if(scanned && !$('scan').disabled){
    const own=networks.filter(n=>live?.name && live.name===n.name).length
    show('scanInfo',stamp(scanned)+' · '+networks.length+' radios · '+(live?.name?own+' same name · ':'')+networks.filter(n=>!n.name).length+' hidden or private'+(page==='nearby'?' · '+visible.length+' shown':''))
  }
  if(page==='nearby')apGraph()
  if(page==='spectrum'||page==='overview')planChannels()
  if(page==='mesh')mesh()
  if(page==='speedtest')show('isp','ISP benchmark · '+(num('downPlan')||'—')+' / '+(num('upPlan')||'—')+' Mbps · Edit in Settings')
  if(page==='checks')show('endpoint','Default gateway '+fmt(net.gateway)+' · Internet '+val('target')+' · Change in Settings')
}
function mesh(){
  const nodes=networks.filter(n=>live?.name && n.name===live.name)
  if(nodes.length)show('nodes','')
  nodes.forEach(n=>{
    line('nodes',aliases[n.id]||n.id||'Private address',fmt(n.signal,'dBm')+' · Ch '+fmt(n.channel)+(n.id && n.id===live.id?' · Connected':''))
    if(!n.id)return
    const b=document.createElement('button')
    b.textContent='Rename'
    b.onclick=()=>{
      const name=prompt('Node name',aliases[n.id]||'')
      if(name!==null){aliases[n.id]=name.trim().slice(0,64);persist();render()}
    }
    $('nodes').lastChild.append(b)
  })
  const alt=nodes.find(n=>live.id && n.id && n.id!==live.id && n.signal!=null && live.signal!=null && n.signal>live.signal+10)
  show('meshAdvice',alt?'A same-name radio is over 10 dB stronger. Check roaming near '+(aliases[alt.id]||alt.id)+'.':
    nodes.some((n,i)=>nodes.slice(i+1).some(m=>n.channel && n.channel===m.channel && n.band===m.band))?'Same-name radios share a primary channel. Check their placement.':'No stronger alternative identified in this scan.')
  if(events.length){
    show('events','')
    events.slice().reverse().forEach(e=>line('events',stamp(e.time)+' · '+e.change,
      (aliases[e.from]||e.from)+' → '+(aliases[e.to]||e.to)+' · '+e.gap+' ms sampling gap'))
  }
}
async function networkInfo(){
  try{
    net=await api('info')
    if(net.system==='darwin' && $('engine').options.length===1)$('engine').add(new Option('Apple Network Quality','apple'))
    show('folder','Data folder · '+net.folder)
    extras()
  }catch(e){toast(e.message)}
}
$('routeRefresh').onclick=networkInfo
$('refresh').onclick=()=>{refresh();$('scan').click();networkInfo()}
$('ownership').onchange=$('order').onchange=table
$('unselect').onclick=()=>{selected.clear();table()}
function widths(width){
  const band=val('planBand')
  const sizes=band==='2.4'?[20,40]:band==='5'?[20,40,80,160]:[20,40,80,160,320]
  options('width',sizes.map(v=>[v,v+' MHz']),width||num('width'))
  choice=null
  planChannels()
}
function groups(band,width){
  const n=width/20, seq=(first,count)=>Array.from({length:count},(_,i)=>first+i*4)
  if(band==='2.4')return Array.from({length:n===1?13:9},(_,i)=>seq(i+1,n))
  const ext=checked('extended')
  const sets=band==='5'?[seq(36,8),seq(100,ext?12:8),seq(149,ext?5:4)]:[seq(1,ext?59:24)]
  return sets.flatMap(set=>{
    const out=[]
    for(let i=0;i+n<=set.length;i+=width===320?8:n)out.push(set.slice(i,i+n))
    return out
  })
}
function planChannels(){
  const band=val('planBand'), width=num('width')
  if(!width)return
  const candidates=groups(band,width), aps=networks.filter(n=>n.band===band && n.channel)
  const occupancy=aps.map(n=>{
    const blocks=groups(band,n.width||20).filter(g=>g.includes(n.channel))
    return {...n,channels:blocks.length===1?blocks[0]:[n.channel]}
  })
  const ranked=candidates.map(g=>{
    const overlap=occupancy.filter(n=>!(live?.id && n.id===live.id) &&
      n.channels.some(c=>g.some(k=>Math.abs(c-k)<(band==='2.4'?5:1))))
    const cost=overlap.reduce((a,n)=>a+Math.pow(10,((n.signal??-70)+70)/20),0)
    const dfs=band==='5' && g.some(c=>c>=52 && c<=144)
    return {g,cost,count:overlap.length,dfs,center:(g[0]+g.at(-1))/2}
  }).sort((a,b)=>a.cost-b.cost || Number(a.dfs)-Number(b.dfs) || a.center-b.center)
  if(!aps.length){
    show('ranking','')
    show('planNote',scanned?'No radios detected in this band. Select another band or rescan.':'Scan networks to compare channel blocks by overlap and received signal.')
  }else{
    tiles('ranking',ranked.slice(0,3).map((a,i)=>['#'+(i+1)+' · '+a.count+' overlapping radios'+(a.dfs?' · DFS':''),'Center '+a.center+' · '+a.g.join('/')]))
    Array.from($('ranking').children).forEach((el,i)=>{
      el.tabIndex=0;el.setAttribute('role','button')
      el.onclick=()=>{choice=ranked[i].center;navigate('spectrum')}
      el.onkeydown=e=>{if(e.key==='Enter')el.click()}
      el.classList.toggle('selected',choice===ranked[i].center)
    })
    show('planNote','Estimated overlap only. Unknown widths count as 20 MHz. Ambiguous centers use the primary channel. Verify allowed channels and DFS settings on your router.')
  }
  if(page!=='spectrum')return
  const current=ranked.find(a=>a.center===choice)||ranked[0]
  const last=val('primary')
  options('primary',current.g,current.g.includes(+last)?last:current.g.includes(live?.channel)?live.channel:current.g[0])
  const primary=num('primary')
  const other=occupancy.filter(n=>!live?.id||n.id!==live.id)
  const secondary=other.filter(n=>n.channel!==primary && n.channels.includes(primary))
  const sub=other.filter(n=>n.channel!==primary && current.g.includes(n.channel))
  show('collision','Primary '+primary+' · Same primary '+other.filter(n=>n.channel===primary).length+
    ' · Primary on adjacent radio’s secondary '+secondary.length+' · Other primaries inside block '+sub.length+
    '. Based on known or inferred widths. Default 6 GHz range: channels 1–93.')
  show('widthsTable','')
  Array.from($('width').options).forEach(o=>{
    const groupsForSize=groups(band,+o.value)
    line('widthsTable',o.textContent,groupsForSize.length+' blocks · '+(+o.value/20)+' × 20 MHz · '+(+o.value<=40?'Narrower footprint':'Higher potential rate'))
  })
  $('blocks').replaceChildren(...candidates.map(g=>{
    const a=ranked.find(k=>k.g===g),b=document.createElement('button')
    b.textContent=a.center
    b.title='Primary options '+g.join(', ')+(a.dfs?' · DFS':'')
    b.classList.toggle('dfs',a.dfs)
    b.classList.toggle('selected',current===a)
    b.onclick=()=>{choice=a.center;planChannels()}
    return b
  }))
  show('widthGuide','Center '+current.center+' · Primary options '+current.g.join(', ')+(current.dfs?' · DFS':'')+
    ' · '+(aps.length?current.count+' overlapping radios. ':'')+'Amber underline indicates DFS. Wider blocks can raise throughput but occupy more spectrum.')
  const scene=canvas('waves')
  if(!scene)return
  const {c,w,h,ink}=scene
  const lo=candidates[0][0]-3,hi=candidates.at(-1).at(-1)+3
  const x=v=>12+(w-24)*(v-lo)/(hi-lo)
  c.fillStyle='#1987ed22';c.fillRect(x(current.g[0]-2),0,x(current.g.at(-1)+2)-x(current.g[0]-2),h-24)
  c.fillStyle=ink
  const channels=[...new Set(candidates.flat())]
  channels.forEach((v,i)=>{if(i%Math.ceil(channels.length*35/w)===0)c.fillText(v,x(v)-6,h-6)})
  occupancy.forEach((n,i)=>{
    const y=h-26-(h-45)*clamp(100+(n.signal??-95))/100
    const a=x(n.channels[0]-2),b=x(n.channels.at(-1)+2)
    c.beginPath();c.moveTo(a,h-25);c.lineTo(a+4,y);c.lineTo(b-4,y);c.lineTo(b,h-25)
    c.strokeStyle=palette[i%palette.length];c.stroke()
    c.fillStyle=c.strokeStyle+'22';c.fill()
    c.fillStyle=ink;c.fillText(n.channel,x(n.channel)-4,y-4)
  })
}
$('primary').onchange=planChannels
$('extended').onchange=()=>{choice=null;planChannels()}
$('planBand').onchange=()=>widths()
$('width').onchange=()=>{choice=null;planChannels()}
$('follow').onclick=()=>{
  const band=live?.band || networks.find(n=>live?.id && n.id===live.id)?.band
  if(!band)return toast('Current band unavailable. Try scanning first.')
  $('planBand').value=band;widths(live.width)
  const group=groups(band,num('width')).find(g=>g.includes(live.channel))
  if(group)choice=(group[0]+group.at(-1))/2
  planChannels()
}

function pingText(p){
  return p?.ms==null?'No readable replies':p.ms+' ms · '+fmt(p.jitter,'ms jitter')+' · '+p.loss+'% loss'
}
for(const id of ['ping','dns','trace','lan'])$(id).onclick=async()=>{
  const button=$(id), label=button.textContent
  button.disabled=true;button.textContent='Running…'
  try{
    const r=await api(id,{target:val('target'),server:val('server').trim()})
    if(id==='ping'){
      pings.push({...r,time:time()});if(pings.length>120)pings.shift()
      for(const key of ['local','remote']){
        show(key,'')
        const p=r[key]
        line(key,'Average',fmt(p.ms,'ms'))
        line(key,'Jitter',fmt(p.jitter,'ms'))
        line(key,'Packet loss',fmt(p.loss,'%'))
      }
      show('evidence',stamp(time())+' · '+r.target+' · '+(r.local.ms==null||r.remote.ms==null?'Missing replies may indicate filtered ICMP. No cause confirmed.':
        r.local.ms>15?'Gateway response is elevated. Recheck near the router and over Ethernet.':
        r.remote.ms-r.local.ms>50?'The remote path is slower. Retest another endpoint before attributing this to the ISP.':'No large latency difference observed in this sample.'))
      extras()
    }else if(id==='dns'){
      dnsResults=r;show('dnsRows','')
      Object.entries(r).forEach(([host,v])=>line('dnsRows',host,fmt(v,'ms')))
    }else if(id==='trace'){route=r.route;show('route',route)}
    else {lanResult=r.mbps;show('lanResult',r.mbps+' Mbps received')}
  }catch(e){toast(e.message)}
  finally{button.disabled=false;button.textContent=label}
}
function traffic(){
  const size=num('size'),up=checked('upload')?Math.min(size,20):0
  if(val('engine')==='apple')return show('traffic','Apple Network Quality · '+(size<=10?6:16)+' s limit per run. Transfer size varies and can be large. Ping: '+val('target'))
  show('traffic','Per run · '+size+' MB download + '+up+' MB upload · '+((size+up)*num('runs'))+' MB total, plus overhead. ICMP probes to '+val('target')+'.')
}
$('engine').onchange=traffic
$('mode').onchange=()=>{
  $('size').disabled=!!num('mode')
  if(num('mode'))$('size').value=val('mode')
  $('upload').checked=num('mode')===50
  traffic()
}
for(const id of ['size','runs','upload'])$(id).oninput=traffic
function percent(value,ref){
  return value!=null && ref>0?' · '+Math.round(value/ref*100)+'% of plan':''
}
function speedResults(){
  show('speedHistory','')
  tests.slice().reverse().forEach(t=>line('speedHistory',new Date(t.time).toLocaleString(),
    '↓ '+t.mbps+' Mbps · ↑ '+fmt(t.up,'Mbps')+' · '+t.size+' MB'))
  if(!speed)return
  metric('speed',speed.mbps,'Mbps')
  show('latency',(speed.engine==='apple'?'Apple · '+fmt(speed.rpm,'RPM'):'Response headers in '+speed.delay+' ms')+' · '+stamp(speed.time))
  show('speedDetails','')
  line('speedDetails','Download',speed.mbps+' Mbps'+percent(speed.mbps,num('downPlan')))
  line('speedDetails','Upload',fmt(speed.up,'Mbps')+percent(speed.up,num('upPlan')))
  line('speedDetails','Idle',pingText(speed.idle))
  line('speedDetails','During test',pingText(speed.loaded))
  const delta=speed.loaded.ms-speed.idle.ms
  if(Number.isFinite(delta))line('speedDetails','Latency change',delta.toFixed(1)+' ms · '+(delta>60?'High':delta>25?'Moderate':'Low')+' increase')
}
$('stopTest').onclick=()=>{stopping=true;show('stopTest','Stopping…')}
async function testSpeed(quick=false){
  if($('run').disabled)return
  const size=quick?10:num('size'),runs=quick?1:num('runs'),upload=!quick&&checked('upload')
  if(![size,runs].every(Number.isInteger)||size<1||size>100||runs<1||runs>5)return toast('Use 1–100 MB and 1–5 runs.')
  const target=val('target'),engine=quick?'cloud':val('engine'),spot=quick&&points.at(-1)?.floor===floor?points.at(-1):null
  stopping=false
  $('stopTest').hidden=runs<2;show('stopTest','Stop after this run')
  for(const id of ['run','spotSpeed','engine','size','runs','upload','mode'])$(id).disabled=true
  try{
    for(let i=1;i<=runs&&!stopping;i++){
      show('speed','Testing…');show('latency','Run '+i+' of '+runs)
      if(quick)show('spotResult',' Testing…')
      speed={...await api('download',{size,upload,target,engine}),time:time(),target,engine}
      tests.push(speed);if(tests.length>100)tests.shift()
      speedResults();persist()
      if(quick){
        show('spotResult',' '+speed.mbps+' Mbps')
        if(spot)spot.download=speed.mbps
        plot()
      }
    }
  }catch(e){
    show('speed','—');show('latency',e.message);show('speedDetails','')
    show('spotResult',e.message);toast(e.message)
  }finally{
    $('stopTest').hidden=true
    for(const id of ['run','spotSpeed','engine','runs','upload','mode'])$(id).disabled=false
    $('size').disabled=!!num('mode')
  }
}
$('run').onclick=()=>testSpeed()
$('spotSpeed').onclick=()=>{
  if(confirm('Download 10 MB from Cloudflare and send ICMP probes? The result attaches to your latest point on this floor.'))testSpeed(true)
}
$('clearSpeed').onclick=()=>{
  if(!confirm('Clear speed test history? Saved snapshots remain.'))return
  tests=[];speed=null;show('speed','—');show('latency','No test yet');show('speedDetails','');speedResults();persist()
}

function partitions(a,b,items){
  const crossings=new Set()
  for(const r of items.filter(i=>i.kind==='room')){
    for(const [axis,other,span,length] of [['x','y','width','height'],['y','x','height','width']]){
      if(a[axis]===b[axis])continue
      for(const v of [r[axis],r[axis]+r[span]]){
        const t=(v-a[axis])/(b[axis]-a[axis]),u=a[other]+t*(b[other]-a[other])
        if(t>0 && t<1 && u>=r[other] && u<=r[other]+r[length])crossings.add(t.toFixed(5))
      }
    }
  }
  return crossings.size
}
$('aligned').onchange=$('height').onchange=plot
$('pin').onclick=()=>{
  if(!fresh()||held||!live.signal)return toast('Wait for an active signal.')
  const label=val('room').trim()||val('roomPreset')
  const r=plan().items.find(i=>i.kind==='room' && i.label.toLowerCase()===label.toLowerCase())
  const sample={...live,label,floor,estimate:estimate(live),created:Date.now()}
  if(r)points.push({...sample,x:r.x+r.width/2,y:r.y+r.height/2})
  track.push(sample);walkStats();plot()
  toast(r?'Saved at room center':'Saved to timeline without a map position')
}
function emptyPlan(){return {items:[],scale:null,ratio:1.65,image:null}}
const floors=[emptyPlan()]
let floor=0,anchor=null,zoom=1,walking=false,held=false,reference=null,track=[]
const plan=()=>floors[floor]
const distance=(a,b)=>Math.hypot((a.x-b.x)*plan().ratio,a.y-b.y)
const onFloor=()=>points.filter(p=>p.floor===floor)
function recordWalk(){
  if(!walking || held || !live?.signal)return
  track.push({...live,floor,label:val('room'),estimate:estimate(live)})
  if(track.length>3600)track.shift()
  walkStats()
}
function estimate(d){
  if(!reference || !d.signal || d.band!==reference.band || (reference.id && reference.id!==d.id))return null
  return +(10**((reference.signal-d.signal)/30)).toFixed(1)
}
function walkStats(){
  const data=track.map(d=>d.signal)
  tiles('walkMetrics',[['Samples',track.length],['Mean RSSI',fmt(mean(data),'dBm')],['Weakest',fmt(data.length?Math.min(...data):null,'dBm')]])
  show('timeline','')
  track.slice(-50).reverse().forEach(d=>line('timeline',stamp(d.time)+' · Floor '+(d.floor+1)+' · '+d.label,d.signal+' dBm · '+fmt(d.estimate,'m estimated')))
  show('walking',(walking?(held?'Paused':'Recording'):'Stopped')+' · Up to 3,600 readings retained. '+(reference?'Calibrated at '+reference.signal+' dBm. Distance uses a path-loss exponent of 3 and is approximate.':'Calibrate at 1 m for a rough signal-based distance.'))
  $('hold').disabled=$('finish').disabled=!walking
  $('start').disabled=walking
  show('hold',held?'Resume':'Pause')
  extras()
}
$('calibrate').onclick=()=>{
  if(!fresh()||!live.signal)return toast('Wait for a fresh signal reading.')
  reference={...live};walkStats()
}
$('start').onclick=()=>{
  if(!fresh()||!live.signal)return toast('A live RSSI reading is required.')
  if(track.length && !confirm('Replace the last walk timeline? Marked points stay on the plan.'))return
  track=[];walking=true;held=false;recordWalk()
}
$('hold').onclick=()=>{held=!held;walkStats()}
$('finish').onclick=()=>{held=false;walking=false;walkStats()}
function place(el,p){
  el.style.left=p.x+'%';el.style.top=p.y+'%'
  $('map').append(el)
}
function heatmap(rows){
  const key=val('layer'),value=p=>key==='snr'?snr(p):p[key]
  rows=rows.filter(p=>Number.isFinite(value(p)))
  if(!checked('heat')||new Set(rows.map(p=>p.x+','+p.y)).size<3)return false
  const c=document.createElement('canvas')
  c.width=112;c.height=Math.max(20,Math.min(200,Math.round(c.width/plan().ratio)))
  const ctx=c.getContext('2d')
  const max=Math.max(1,...rows.map(value))
  for(let x=0;x<c.width;x++)for(let y=0;y<c.height;y++){
    const pos={x:100*x/c.width,y:100*y/c.height}
    let sum=0,total=0
    for(const row of rows){
      const weight=1/Math.max(.01,distance(row,pos)**2)
      sum+=weight*value(row);total+=weight
    }
    const v=sum/total,quality=key==='signal'?(v+90)/40:key==='snr'?v/35:v/max
    ctx.fillStyle='hsla('+Math.round(1.3*clamp(100*quality))+',85%,49%,0.42)'
    ctx.fillRect(x,y,1,1)
  }
  $('map').append(c);return true
}
function plot(){
  const f=plan(),rows=onFloor()
  $('map').replaceChildren();show('points','')
  $('map').style.aspectRatio=String(f.ratio)
  $('map').style.width=zoom*100+'%'
  $('map').style.backgroundImage=f.image?'url("'+f.image+'")':''
  $('map').style.backgroundSize=f.image?'100% 100%':''
  const shaded=heatmap(rows)
  for(const item of f.items){
    const el=document.createElement('span')
    el.className=item.kind==='room'?'room':'router'
    el.textContent=item.label
    if(item.kind==='room'){
      el.style.width=item.width+'%';el.style.height=item.height+'%'
    }
    place(el,item)
  }
  if(anchor){
    const dot=document.createElement('b')
    dot.textContent='1';dot.style.background='#95c9ff';place(dot,anchor)
  }
  let origin=floor
  let router=f.items.find(d=>d.kind==='router')
  if(!router && checked('aligned')){
    origin=floors.findIndex(z=>z.items.some(d=>d.kind==='router'))
    router=floors[origin]?.items.find(d=>d.kind==='router')
  }
  show('surveyTable','')
  rows.forEach((p,i)=>{
    const dot=document.createElement('button')
    dot.setAttribute('aria-label',p.label+' '+p.signal+' dBm')
    dot.style.background=p.signal>=-67?'#5df1c5':p.signal>=-75?'#ffd48c':'#ff9696'
    dot.textContent=i+1
    dot.onclick=e=>{e.stopPropagation();show('hint',p.label+' · '+p.signal+' dBm · Channel '+fmt(p.channel))}
    place(dot,p)
    line('points',(i+1)+'. '+p.label,p.signal+' dBm')
    const meters=router && f.scale ? Math.hypot(distance(router,p)*f.scale,(origin-floor)*num('height')).toFixed(1)+' m on plan'+
      (origin===floor?' · '+partitions(router,p,f.items)+' room edges':' · '+Math.abs(origin-floor)+' floors'):fmt(p.estimate,'m estimated')
    line('surveyTable',stamp(p.time)+' · '+p.label,[fmt(p.band,'GHz'),'Ch '+fmt(p.channel),meters,fmt(p.download,'Mbps down')].join(' · '))
  })
  const values=rows.map(p=>p.signal)
  show('mapStats',rows.length?'Strongest '+Math.max(...values)+' dBm · Weakest '+Math.min(...values)+' dBm':'Green ≥ −67 dBm · Amber ≥ −75 dBm · Red below −75 dBm')
  show('scaleInfo',(f.scale?'Floor height '+(100*f.scale).toFixed(1)+' m':'Scale not set')+' · '+Math.round(zoom*100)+'% · '+(shaded?'Estimated colors (inverse distance weighting). Numbered markers are measured.':'No estimated layer. Use at least three distinct positions.'))
  show('hint',anchor?'Select the second point.':rows.length?'':'No locations saved yet.')
  $('undo').disabled=!rows.length&&!f.items.length&&!anchor
}
$('map').onclick=e=>{
  const box=$('map').getBoundingClientRect(),f=plan(),kind=val('tool')
  const pos={x:100*(e.clientX-box.left)/box.width,y:100*(e.clientY-box.top)/box.height}
  const room=f.items.find(i=>i.kind==='room' && pos.x>=i.x && pos.x<=i.x+i.width && pos.y>=i.y && pos.y<=i.y+i.height)
  const label=val('room').trim()||(kind==='point'&&room?.label),created=Date.now()
  if(kind==='scale'||kind==='room'){
    if(!anchor){anchor=pos;plot();return}
    if(distance(anchor,pos)<.1)return toast('Select two distinct locations.')
    if(kind==='scale'){
      if(!(num('distance')>0))return toast('Enter the reference length in meters.')
      f.scale=num('distance')/distance(anchor,pos)
    }else{
      f.items.push({kind,created,label:label||'Room',x:Math.min(pos.x,anchor.x),y:Math.min(pos.y,anchor.y),width:Math.abs(pos.x-anchor.x),height:Math.abs(pos.y-anchor.y)})
    }
    anchor=null
  }else if(kind==='point'){
    if(!fresh() || !live.signal || held)return show('hint','Resume monitoring and wait for a fresh RSSI reading.')
    points.push({...live,...pos,floor,created,label:label||'Spot '+(points.length+1),estimate:estimate(live)})
  }else{
    if(kind==='router')f.items=f.items.filter(i=>i.kind!=='router')
    f.items.push({...pos,created,kind,label:label||(kind==='router'?'Router':'Mesh')})
  }
  $('tool').value='point';$('room').value='';plot()
}
$('undo').onclick=()=>{
  const last=onFloor().at(-1)
  if(anchor)anchor=null
  else if(!last || last.created<plan().items.at(-1)?.created)plan().items.pop()
  else points.splice(points.indexOf(last),1)
  plot()
}
$('floorSelect').onchange=()=>{floor=num('floorSelect');zoom=1;anchor=null;plot()}
$('addFloor').onclick=()=>{
  floors.push(emptyPlan())
  options('floorSelect',floors.map((_,i)=>[i,'Floor '+(i+1)]),floors.length-1)
  $('floorSelect').onchange()
}
$('tool').onchange=()=>{anchor=null;plot()}
$('heat').onchange=$('layer').onchange=plot
$('minus').onclick=()=>{zoom=Math.max(.6,zoom-.2);plot()}
$('plus').onclick=()=>{zoom=Math.min(2.4,zoom+.2);plot()}
$('resetZoom').onclick=()=>{zoom=1;plot()}
$('clearFloor').onclick=()=>{
  if(!confirm('Remove measurements and markers on this floor?'))return
  points=points.filter(p=>p.floor!==floor);plan().items=[];anchor=null;plot()
}
$('plan').onchange=async e=>{
  const file=e.target.files[0],f=plan()
  if(!file)return
  e.target.value=''
  let source=file
  if(file.type==='application/pdf'){
    try{
      const response=await fetch('/floor.pdf',{method:'POST',headers:{'X-Session':document.querySelector('meta[name=session]').content},body:file})
      if(!response.ok)return toast('PDF conversion failed. Use PNG or JPEG, or a PDF under 15 MB.')
      source=await response.blob()
    }catch{return toast('Cannot render the PDF. Try PNG or JPEG.')}
  }else if(!['image/png','image/jpeg'].includes(file.type))return toast('Choose a PNG, JPEG or PDF.')
  const img=new Image();img.src=URL.createObjectURL(source)
  try{
    await img.decode()
    if((f.items.length || onFloor().length) && !confirm('Keep markers at their relative positions and reset the scale?'))return URL.revokeObjectURL(img.src)
    if(f.image)URL.revokeObjectURL(f.image)
    f.image=img.src;f.ratio=img.naturalWidth/img.naturalHeight;f.scale=null;anchor=null;plot()
  }catch{URL.revokeObjectURL(img.src);toast('Cannot read this image.')}
}

function capture(title){
  if(!fresh())return toast('Wait for a current Wi-Fi reading.')
  snapshots.push({...live,title:title||'Snapshot '+(snapshots.length+1),category:title==='Baseline'?'Baseline':val('category'),
    notes:title==='Baseline'?'':val('notes'),speed,ping:pings.at(-1)})
  if(snapshots.length>100)snapshots.shift()
  archive(true);persist();toast('Snapshot saved')
}
$('capture').onclick=()=>capture(val('snapshotName').trim())
function archive(latest=false){
  const list=snapshots.map((d,i)=>[i,d.title+' · '+stamp(d.time)])
  options('before',list,latest?Math.max(0,list.length-2):val('before'))
  options('after',list,latest?list.length-1:val('after'))
  compare()
  show('daily','');show('archive','')
  const days=new Map()
  snapshots.forEach((d,i)=>{
    const date=new Date(d.time).toLocaleDateString()
    const arr=days.get(date)||[];arr.push(d);days.set(date,arr)
    line('archive',d.title+' · '+d.category,stamp(d.time)+' · '+fmt(d.signal,'dBm'))
    const button=document.createElement('button');button.textContent='Delete'
    button.onclick=()=>{
      if(!confirm('Delete this snapshot?'))return
      snapshots.splice(i,1);archive();persist()
    }
    $('archive').lastChild.append(button)
  })
  for(const [day,rows] of days)line('daily',day,rows.length+' snapshots · Mean '+fmt(mean(rows.map(d=>d.signal).filter(Number.isFinite)),'dBm'))
  if(!days.size)show('daily','Save a snapshot in Comparison to start your history.')
}
function compare(){
  const a=snapshots[num('before')],b=snapshots[num('after')]
  show('changes','')
  if(!a || !b || a===b)return show('conditions','Save and select two different snapshots.')
  const diff=['name','id','band','channel','width'].filter(k=>a[k]!==b[k])
  show('conditions',diff.length?'Different conditions · '+diff.map(k=>k==='id'?'BSSID':k).join(', '):'Check that both samples were taken in the same location.')
  line('changes','Notes',(a.notes||'—')+' → '+(b.notes||'—'))
  for(const [key,get,unit,sign] of [['Signal',d=>d.signal,'dBm',1],['Noise',d=>d.noise,'dBm',-1],['SNR',snr,'dB',1],['Transmit rate',d=>d.rate,'Mbps',1],['Download',d=>d.speed?.mbps,'Mbps',1],['Upload',d=>d.speed?.up,'Mbps',1],['Gateway',d=>d.ping?.local.ms,'ms',-1],['Internet',d=>d.ping?.remote.ms,'ms',-1]]){
    const x=get(a),y=get(b),delta=x==null||y==null?null:+(y-x).toFixed(2)
    const pct=delta!=null && x>0 && unit!=='dB'?' · '+(100*delta/x).toFixed(1)+'%':''
    line('changes',key,fmt(x)+' → '+fmt(y)+' '+unit+(delta==null?'':' · Δ '+delta+pct),!delta?'sub':sign*delta>0?'good':'warn')
  }
  for(const key of ['speed','ping'])line('changes',key+' sample', [a,b].map(s=>s[key]?new Date(s[key].time).toLocaleString():'—').join(' → '))
}
$('before').onchange=$('after').onchange=compare
const settings=['theme','interval','target','downPlan','upPlan','autoScan']
function persist(){
  if(!persisting)return Promise.resolve()
  const data={settings:Object.fromEntries(settings.map(k=>[k,val(k)])),snapshots,tests,aliases}
  saveQueue=saveQueue.then(()=>api('save',data)).then(()=>show('storageStatus','Saved locally.')).catch(e=>{toast(e.message);show('storageStatus','Save failed. Export before quitting.')})
  return saveQueue
}
function schedule(){
  clearInterval(scanTimer)
  if(num('autoScan'))scanTimer=setInterval(()=>{if(!paused&&!closed)$('scan').click()},1000*num('autoScan'))
}
$('persist').onclick=()=>{
  persisting=!persisting
  show('persist',persisting?'Stop saving':'Enable local history')
  if(persisting)persist()
  else show('storageStatus','Saving stopped. Delete local history to remove previously saved data.')
}
$('wipe').onclick=async()=>{
  if(!confirm('Delete stored preferences, aliases, speed tests and snapshots from this computer and session?'))return
  await saveQueue
  try{await api('save',{})}catch(e){toast(e.message);return}
  persisting=false;aliases={};tests=[];snapshots=[];baseline=null;speed=null
  show('persist','Enable local history');show('storageStatus','Deleted.')
  show('speed','—');show('latency','No test yet');show('speedDetails','')
  archive();speedResults();render()
}
async function load(){
  try{
    const state=await api('load')
    if(!state.settings)return
    for(const k of settings)if(state.settings[k]!=null)$(k).value=state.settings[k]
    snapshots=state.snapshots||[];tests=state.tests||[];aliases=state.aliases||{}
    speed=tests.at(-1);persisting=true
    show('persist','Stop saving')
    if(num('autoScan') && !confirm('Resume periodic nearby Wi-Fi scans?'))$('autoScan').value='0'
    archive(true);speedResults();theme();schedule();traffic();render()
  }catch(e){toast('Local history could not be loaded.')}
}
function report(){
  const raw={exported:time(),current:live,history:historyData,baseline,events,points,scanned,networks,speed,
    tests,pings,dnsResults,lanResult,snapshots,track,floors:floors.map(({items,scale,ratio})=>({items,scale,ratio}))}
  const hide=new Set()
  if(checked('hideNames'))hide.add('name')
  if(checked('hideIDs'))for(const k of ['id','from','to'])hide.add(k)
  if(checked('hideLabels'))for(const k of ['label','title','notes'])hide.add(k)
  return JSON.parse(JSON.stringify(raw,(k,v)=>hide.has(k)?undefined:v))
}
function downloadFile(blob,ext){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(blob);a.download='wifi-'+Date.now()+'.'+ext
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
function summary(){
  const r=report(),d=r.current||{}
  const when=t=>new Date(t).toLocaleString()
  const radio=n=>[n.name,n.id,fmt(n.band,'GHz'),'Ch '+fmt(n.channel),fmt(n.width,'MHz'),fmt(n.signal,'dBm')].filter(Boolean).join(' · ')
  const rows=['WiFi Analysis',when(r.exported),'','Connection',
    'Wi-Fi health: '+$('sideScore').textContent,radio(d),
    'Noise '+fmt(d.noise,'dBm')+' · SNR '+fmt(snr(d),'dB')+' · Transmit '+fmt(d.rate,'Mbps'),
    'Signal mean '+fmt(mean(r.history.map(n=>n.signal).filter(Number.isFinite)),'dBm')+' · '+r.history.length+' readings',
    '','Diagnostics',...Array.from($('diagnostics').children,n=>Array.from(n.children,c=>c.textContent).join(' — ')),
    '','Channel analysis',val('planBand')+' GHz · '+val('width')+' MHz', $('channelNote').textContent,
    ...Array.from($('ranking').children,n=>Array.from(n.childNodes,c=>c.textContent).join(' — ')),$('planNote').textContent,
    '','Throughput & latency']
  for(const t of r.tests)rows.push(when(t.time)+' · Download '+fmt(t.mbps,'Mbps')+' · Upload '+fmt(t.up,'Mbps')+
    ' · Idle '+fmt(t.idle.ms,'ms')+' · Under test '+fmt(t.loaded.ms,'ms'))
  for(const t of r.pings)rows.push(when(t.time)+' · Gateway '+pingText(t.local)+' · Internet '+pingText(t.remote))
  for(const [key,value] of Object.entries(r.dnsResults))rows.push('DNS '+key+' · '+fmt(value,'ms'))
  rows.push('LAN '+fmt(r.lanResult,'Mbps'),'','Nearby networks',...r.networks.map(radio),
    '','Survey points',...r.points.map(n=>[n.label,'Floor '+(n.floor+1),radio(n),when(n.time)].filter(Boolean).join(' · ')),
    '','Snapshots',...r.snapshots.map(n=>[n.title,n.notes,n.category,radio(n),when(n.time)].filter(Boolean).join(' · ')))
  return rows.join('\n')
}
$('save').onclick=()=>downloadFile(new Blob([JSON.stringify(report(),null,2)],{type:'application/json'}),'json')
$('csv').onclick=()=>{
  const r=report(),rows=[]
  for(const group of ['history','networks','points','snapshots','track','tests','pings','events'])
    for(const item of r[group])rows.push({group,...item})
  const fields=Array.from(new Set(rows.flatMap(o=>Object.keys(o))))
  const quote=v=>{
    const s=typeof v==='object'&&v!==null?JSON.stringify(v):String(v??'')
    const prefix=typeof v==='string'&&/^[\s]*[=+@-]/.test(s)?"'":''
    return '"'+prefix+s.replaceAll('"','""')+'"'
  }
  const csv=[fields,...rows.map(row=>fields.map(k=>row[k]))].map(arr=>arr.map(quote).join(',')).join('\r\n')
  downloadFile(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'}),'csv')
}
$('copy').onclick=async()=>{
  try{await navigator.clipboard.writeText(summary());toast('Report copied')}
  catch{navigate('reports');$('textReport').hidden=false;show('textReport',summary());toast('Select the report and copy manually.')}
}
$('print').onclick=()=>{
  const pre=document.createElement('pre')
  const lines=summary().split('\n')
  lines.forEach((text,i)=>{
    const node=document.createElement(!i?'h1':lines[i-1]===''?'h2':'div')
    node.textContent=text;pre.append(node)
  })
  document.body.append(pre);window.print();pre.remove()
}
$('preview').onclick=()=>{show('textReport',summary());$('textReport').hidden=!$('textReport').hidden}
$('redact').onclick=()=>{
  for(const k of ['hideNames','hideIDs','hideLabels'])$(k).checked=true
  $('textReport').hidden=true
}
for(const k of ['hideNames','hideIDs','hideLabels'])$(k).onchange=()=>$('textReport').hidden=true
$('png').onclick=()=>{
  const c=document.createElement('canvas')
  c.width=1200;c.height=560
  const ctx=c.getContext('2d')
  ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height)
  ctx.fillStyle='#142744';ctx.font='bold 28px system-ui'
  ctx.fillText('WiFi Analysis · Signal history (dBm)',50,52)
  ctx.font='18px system-ui';ctx.fillText(new Date().toLocaleString()+' · '+historyData.length+' samples',50,86)
  for(let v=0;v>=-120;v-=20){
    ctx.fillStyle='#42526a';ctx.fillText(v,26,136-3*v)
    ctx.fillStyle='#d2dfec';ctx.fillRect(90,130-3*v,1060,1)
  }
  for(const [key,color] of [['signal','#1272e5'],['noise','#c47614']]){
    ctx.strokeStyle=ctx.fillStyle=color;ctx.lineWidth=3;ctx.beginPath()
    historyData.forEach((d,i)=>{
      if(d[key]==null)return
      const x=90+1050*i/Math.max(1,historyData.length-1),y=130-3*d[key]
      ctx.lineTo(x,y);ctx.fillRect(x-3,y-3,6,6)
    })
    ctx.stroke();ctx.fillText(key==='signal'?'RSSI':'Noise',key==='signal'?90:210,535)
  }
  c.toBlob(blob=>downloadFile(blob,'png'))
}
function setup(){
  options('floorSelect',[[0,'Floor 1']])
  widths(20);traffic();archive();networkInfo();load()
  for(const k of settings)$(k).addEventListener('change',()=>{
    if(k==='autoScan')schedule()
    traffic();speedResults();persist()
  })
  document.addEventListener('keydown',e=>{
    if(!(e.metaKey||e.ctrlKey))return
    if(e.shiftKey&&e.key.toLowerCase()==='c'){e.preventDefault();$('copy').click()}
    if(!e.shiftKey&&e.key.toLowerCase()==='r'){e.preventDefault();$('refresh').click()}
  })
}
document.querySelectorAll('article h3').forEach(title=>{
  const icons={'Wi-Fi health':'monitor','Current connection':'nearby','Channel overview':'spectrum',
    'Diagnostic alerts':'checks','Signal history':'monitor','Measured coverage':'coverage',
    'Access points per primary channel':'spectrum'}
  const key=icons[title.textContent] || title.closest('[data-pages]')?.dataset.pages.split(' ')[0] || 'overview'
  title.prepend(document.querySelector('[data-page="'+key+'"] svg').cloneNode(true))
})
setup()
theme()
navigate('overview')
plot()
refresh()
