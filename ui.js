const $ = id => document.getElementById(id)
const show = (id, value) => $(id).textContent = value
const stamp = t => new Date(t).toLocaleTimeString()
const time = () => new Date().toISOString()
let live, networks = [], historyData = [], points = [], events = [], speed, scanned
let paused = false, timer, busy = false, closed = false

async function api(path) {
  const response = await fetch('/' + path, {method:'POST', headers:{
    'X-Session':document.querySelector('meta[name=session]').content
  }, signal:AbortSignal.timeout(45000)})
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
      events.push({time:time(), change:live.name && live.name === next.name ?
        'Access point changed on the same network' : 'Connection changed'})
      if (events.length > 100) events.shift()
    }
    live = {...next, time:time()}
    historyData.push(live)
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
    show('walkHeading',page==='coverage' ? 'Measured coverage' : 'Compare locations')
    $('walkHeading').prepend(document.querySelector('[data-page="'+page+'"] svg').cloneNode(true))
    $('map').classList.toggle('readonly',page==='coverage')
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
window.addEventListener('resize',draw)

function table() {
  $('rows').dataset.current=live?.id||''
  const query = $('search').value.toLowerCase(), filter = $('filter').value
  const matches = networks.filter(n => (!filter || filter === n.band) &&
    [n.name,n.id].some(s => (s || '').toLowerCase().includes(query)))
  const counts = new Map()
  $('rows').replaceChildren(...matches.map(n => {
    const tr = document.createElement('tr')
    for (const value of [n.name || 'Hidden or private',n.id,n.band && n.band+' GHz',n.channel,
      n.signal == null ? null : n.signal+' dBm']) {
      const td = tr.insertCell()
      td.textContent = value ?? '—'
    }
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
  if (scanned) show('scanInfo',stamp(scanned)+' · '+matches.length+' of '+networks.length+
    ' visible · Counts by primary channel, not airtime usage.')
}
$('filter').onchange = $('search').oninput = table
$('scan').onclick = async () => {
  $('scan').disabled = true
  networks = []
  scanned = null
  table()
  render()
  show('scanInfo','Scanning nearby networks…')
  try {
    networks = (await api('scan')).sort((a,b)=>(b.signal??-200)-(a.signal??-200))
    scanned = time()
    table()
    render()
  } catch (e) { show('scanInfo',e.message) }
  finally { $('scan').disabled = false }
}
$('run').onclick = async () => {
  $('run').disabled = true
  speed = null
  show('speed','Testing…')
  show('latency','Downloading 10 MB')
  try {
    speed = {...await api('download'),time:time()}
    metric('speed',speed.mbps,'Mbps')
    show('latency','Response headers in '+speed.delay+' ms · '+stamp(speed.time))
  } catch (e) { show('speed','—'); show('latency',e.message) }
  finally { $('run').disabled = false }
}

function plot() {
  $('map').replaceChildren()
  $('points').replaceChildren()
  points.forEach((p,i)=>{
    const dot = document.createElement(page==='coverage' ? 'button' : 'b')
    if (page==='coverage') {
      dot.setAttribute('aria-label',p.label+' '+p.signal+' dBm')
      dot.onclick = ()=>show('hint',p.label+' · '+p.signal+' dBm · Channel '+(p.channel ?? '—'))
    }
    dot.style.left = p.x+'%'
    dot.style.top = p.y+'%'
    dot.style.background = p.signal >= -67 ? '#5df1c5' : p.signal >= -75 ? '#ffd48c' : '#ff9696'
    dot.textContent = i+1
    $('map').append(dot)
    const row = document.createElement('div')
    row.textContent = (i+1)+'. '+p.label+' · '+p.signal+' dBm · '+stamp(p.time)
    $('points').append(row)
  })
  const levels=points.map(p=>p.signal)
  show('mapStats',points.length?'Strongest '+Math.max(...levels)+' dBm · Weakest '+Math.min(...levels)+' dBm':'Green ≥ −67 dBm · Amber ≥ −75 dBm · Red below −75 dBm')
  $('undo').disabled = !points.length
  show('hint',points.length ? '' : 'No locations saved yet.')
}
$('map').onclick = e => {
  if (page==='coverage') return
  if (paused || !live?.signal || Date.now()-Date.parse(live.time)>12000)
    return show('hint','A fresh live RSSI reading is required. Resume monitoring or reconnect.')
  const box = $('map').getBoundingClientRect()
  points.push({...live,label:$('room').value.trim() || 'Spot '+(points.length+1),
    x:100*(e.clientX-box.left)/box.width,y:100*(e.clientY-box.top)/box.height})
  $('room').value = ''
  plot()
}
$('undo').onclick = () => { points.pop(); plot() }
$('save').onclick = () => {
  const report = {exported:time(),history:historyData,baseline,events,points,scanned,networks,speed}
  const data = JSON.stringify(report,(key,value)=>['name','id'].includes(key) ? undefined : value,2)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([data],{type:'application/json'}))
  a.download = 'wifi-'+Date.now()+'.json'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
$('quit').onclick = async () => {
  if (!confirm('Stop monitoring and discard this session? Export first to keep your readings.')) return
  await api('quit')
  closed = true
  clearTimeout(timer)
  document.body.textContent = 'WiFi Analysis stopped. You can close this tab.'
}
document.querySelectorAll('article h3').forEach(title=>{
  const icons={'Wi-Fi health':'monitor','Current connection':'nearby','Channel overview':'spectrum',
    'Diagnostic alerts':'checks','Signal history':'monitor','Measured coverage':'coverage',
    'Access points per primary channel':'spectrum'}
  const key=icons[title.textContent] || title.closest('[data-pages]')?.dataset.pages.split(' ')[0] || 'overview'
  title.prepend(document.querySelector('[data-page="'+key+'"] svg').cloneNode(true))
})
theme()
navigate('overview')
plot()
refresh()
