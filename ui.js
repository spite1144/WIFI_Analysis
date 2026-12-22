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
  show('noise', noise ? 'Noise '+noise+' dBm' : 'Noise unavailable')
  const knownBand = band || (id && networks.find(n => n.id === id && n.channel === channel)?.band)
  show('band', knownBand ? knownBand+' GHz' : 'Band unavailable')
  show('grade', signal == null ? (quality == null ? 'Unavailable' : 'Adapter quality') :
    signal >= -55 ? 'Excellent' : signal >= -67 ? 'Good' : signal >= -75 ? 'Fair' : 'Weak · try moving closer')
  show('details', live ? 'BSSID  '+(id || 'Unavailable') +
    (!name || !id ? ' · Check Location permissions if network identifiers are hidden.' : '') :
    'No active connection data.')
  $('events').replaceChildren(...events.slice(-5).reverse().map(e => {
    const line = document.createElement('div')
    line.textContent = stamp(e.time)+' · '+e.change
    return line
  }))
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

function draw() {
  const canvas = $('chart'), w = canvas.clientWidth, h = canvas.clientHeight
  if (!w) return
  const scale = window.devicePixelRatio || 1
  canvas.width = w*scale
  canvas.height = h*scale
  const ctx = canvas.getContext('2d')
  ctx.scale(scale,scale)
  ctx.font = '12px system-ui'
  const y = v => 15 + (h-46)*Math.min(1,Math.max(0,(-v-10)/90))
  for (const v of [-10,-40,-70,-100]) {
    ctx.fillStyle = '#a0b3c5'
    ctx.fillText(v,0,y(v)+4)
    ctx.fillStyle = '#263949'
    ctx.fillRect(38,y(v),w-40,1)
  }
  const data = historyData.filter(d => d.signal != null)
  show('range',data.length+' samples · dBm')
  show('average',data.length ? 'Average '+(data.reduce((s,d)=>s+d.signal,0)/data.length).toFixed(1)+' dBm' : 'No RSSI samples yet')
  if (!data.length) return
  const first = Date.parse(data[0].time), last = Date.parse(data.at(-1).time)
  const x = d => 40+(w-48)*(Date.parse(d.time)-first)/Math.max(1,last-first)
  ctx.fillStyle = '#a0b3c5'
  ctx.fillText(stamp(first),38,h-3)
  if (last > first) ctx.fillText(stamp(last),w-87,h-3)
  ctx.beginPath()
  for (const d of data) ctx.lineTo(x(d),y(d.signal))
  ctx.strokeStyle = '#5df1c5'
  ctx.lineWidth = 2.5
  ctx.stroke()
  const end = data.at(-1)
  ctx.lineTo(x(end),h-30)
  ctx.lineTo(40,h-30)
  const gradient = ctx.createLinearGradient(0,0,0,h)
  gradient.addColorStop(0,'#5df1c560')
  gradient.addColorStop(1,'#5df1c500')
  ctx.fillStyle = gradient
  ctx.fill()
  ctx.beginPath()
  ctx.arc(x(end),y(end.signal),4,0,Math.PI*2)
  ctx.fillStyle = '#5df1c5'
  ctx.fill()
}

for (const tab of document.querySelectorAll('nav button')) tab.onclick = () => {
  for (const page of document.querySelectorAll('section')) page.hidden = page.id !== tab.dataset.page
  document.querySelector('.active').classList.remove('active')
  tab.classList.add('active')
  draw()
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
  if (scanned) show('scanInfo',stamp(scanned)+' · '+matches.length+' of '+networks.length+
    ' visible · Counts by primary channel, not airtime usage.')
}
$('filter').onchange = $('search').oninput = table
$('scan').onclick = async () => {
  $('scan').disabled = true
  networks = []
  scanned = null
  table()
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
    const dot = document.createElement('b')
    dot.style.left = p.x+'%'
    dot.style.top = p.y+'%'
    dot.style.background = p.signal >= -67 ? '#5df1c5' : p.signal >= -75 ? '#ffd48c' : '#ff9696'
    dot.textContent = i+1
    $('map').append(dot)
    const row = document.createElement('div')
    row.textContent = (i+1)+'. '+p.label+' · '+p.signal+' dBm · '+stamp(p.time)
    $('points').append(row)
  })
  $('undo').disabled = !points.length
  show('hint',points.length ? '' : 'No locations saved yet.')
}
$('map').onclick = e => {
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
  const report = {exported:time(),history:historyData,events,points,scanned,networks,speed}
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
plot()
refresh()
