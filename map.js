/* US Flight Connection Network — buildless, static, client-side D3 atlas. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const fmt = new Intl.NumberFormat('en-US');
  const stateNames = {AL:'Alabama',AK:'Alaska',AZ:'Arizona',AR:'Arkansas',CA:'California',CO:'Colorado',CT:'Connecticut',DE:'Delaware',FL:'Florida',GA:'Georgia',HI:'Hawaii',ID:'Idaho',IL:'Illinois',IN:'Indiana',IA:'Iowa',KS:'Kansas',KY:'Kentucky',LA:'Louisiana',ME:'Maine',MD:'Maryland',MA:'Massachusetts',MI:'Michigan',MN:'Minnesota',MS:'Mississippi',MO:'Missouri',MT:'Montana',NE:'Nebraska',NV:'Nevada',NH:'New Hampshire',NJ:'New Jersey',NM:'New Mexico',NY:'New York',NC:'North Carolina',ND:'North Dakota',OH:'Ohio',OK:'Oklahoma',OR:'Oregon',PA:'Pennsylvania',RI:'Rhode Island',SC:'South Carolina',SD:'South Dakota',TN:'Tennessee',TX:'Texas',UT:'Utah',VT:'Vermont',VA:'Virginia',WA:'Washington',WV:'West Virginia',WI:'Wisconsin',WY:'Wyoming',DC:'District of Columbia'};
  const stateCodesByName = new Map(Object.entries(stateNames).map(([code,name])=>[name.toLocaleLowerCase(),code]));
  const preferredCarrierNames = {MQ:'American Airlines',AA:'American Airlines',DL:'Delta',WN:'Southwest',UA:'United',F9:'Frontier',SY:'Sun Country',OO:'SkyWest'};
  function carrierDisplayName(carrier){
    const preferred=preferredCarrierNames[carrier.code];
    if(preferred)return preferred;
    return carrier.name.replace(/\s+(?:d\/b\/a|dba|f\/k\/a)\b.*$/i,'').replace(/\s+(?:Inc\.?|Incorporated|LLC|Corp\.?|Corporation|Co\.?|Company)\s*$/i,'').trim();
  }
  const compact = n => n >= 1e9 ? `${(n/1e9).toFixed(2)}B` : n >= 1e6 ? `${(n/1e6).toFixed(n>=10e6?1:2)}M` : n >= 1e3 ? `${(n/1e3).toFixed(n>=100e3?0:1)}K` : fmt.format(n);
  const airTimeText = minutes => {
    if(!Number.isFinite(minutes)||minutes<=0)return 'Unavailable';
    const total=Math.round(minutes),hours=Math.floor(total/60),remaining=total%60;
    return `${hours?`${hours} hr${hours===1?'':'s'}${remaining?' ':''}`:''}${remaining?`${remaining} min`:hours?'':'0 min'}`;
  };
  function estimatedAirTimeMinutes(route){
    const reported=Number(route?.estimatedAirTimeMinutes);
    if(route?.estimatedAirTimeMinutes!==null&&Number.isFinite(reported)&&reported>0)return reported;
    const origin=byId?.get(String(route?.source)),destination=byId?.get(String(route?.target));
    if(!origin||!destination)return null;
    const radians=value=>value*Math.PI/180,lat1=radians(origin.latitude),lat2=radians(destination.latitude);
    const dlat=lat2-lat1,dlon=radians(destination.longitude-origin.longitude);
    const arc=Math.sin(dlat/2)**2+Math.cos(lat1)*Math.cos(lat2)*Math.sin(dlon/2)**2;
    const miles=3958.7613*2*Math.asin(Math.sqrt(Math.min(1,arc)));
    return 19.1+.1162*miles;
  }
  const svg = d3.select('#network-map');
  const tooltip = $('tooltip');
  let airports = [], routes = [], metadata, geometry, byId, adjacency, carrierRoutes = {};
  let selected = null, selectedRoute = null, hovered = null, pinnedRoute = null, pinnedAirport = null, airportTooltipFollowsMap = false, airportTooltipSide = null, tooltipManuallyPositioned = false, transform = d3.zoomIdentity, radius, lineWidth, labelFrame, tooltipTimer = null, hoverTooltipTarget = null, tooltipAirportId = null;
  let showAllAirports = false, showDailyFlights = true, overlaysEnabled = true, routeTooltipAnimating = false, routeTooltipAnimation = null;
  let routeZoomInProgress = false, routeZoomTarget = null, suppressHoverUntilPointerMove = false, mapZoomGeneration = 0;
  let routeLayer, airportLayer, labelLayer, zoom, visibleAirports = [], visibleRoutes = [], moreCount = 20;
  const initialMapTransform = d3.zoomIdentity.translate(-20, 0).scale(1.06);
  let lower48MapTransform = null;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const node = (tag, text, className) => { const el = document.createElement(tag); if(text !== undefined) el.textContent=text; if(className) el.className=className; return el; };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const notice = text => { $('data-notice').textContent=text; $('data-notice').hidden=false; };

  async function init() {
    try {
      tooltip.addEventListener('pointerleave',()=>{if(!pinnedAirport&&!pinnedRoute)hideTooltip();});
      let tooltipDrag=null;
      tooltip.addEventListener('pointerdown',event=>{
        if(event.button!==0||event.target.closest?.('.tooltip-close'))return;
        event.preventDefault();
        const rect=tooltip.getBoundingClientRect();
        tooltipManuallyPositioned=true;airportTooltipFollowsMap=false;airportTooltipSide=null;
        routeTooltipAnimation?.cancel();routeTooltipAnimation=null;routeTooltipAnimating=false;
        tooltipDrag={pointerId:event.pointerId,x:event.clientX,y:event.clientY,left:rect.left,top:rect.top};
        tooltip.setPointerCapture(event.pointerId);
      });
      tooltip.addEventListener('pointermove',event=>{
        if(!tooltipDrag||event.pointerId!==tooltipDrag.pointerId)return;
        const width=tooltip.offsetWidth,height=tooltip.offsetHeight;
        tooltip.style.left=`${Math.max(8,Math.min(innerWidth-width-8,tooltipDrag.left+event.clientX-tooltipDrag.x))}px`;
        tooltip.style.top=`${Math.max(8,Math.min(innerHeight-height-8,tooltipDrag.top+event.clientY-tooltipDrag.y))}px`;
      });
      const endTooltipDrag=event=>{if(tooltipDrag?.pointerId===event.pointerId)tooltipDrag=null;};
      tooltip.addEventListener('pointerup',endTooltipDrag);tooltip.addEventListener('pointercancel',endTooltipDrag);
      const base = 'data/';
      const [topology, a, r, m, carrierData] = await Promise.all([
        d3.json('data/states.json'), d3.json(`${base}airports.json?v=20261203-msp-airport-name`), d3.json(`${base}routes.json`), d3.json(`${base}metadata.json`), d3.json('data/route-carriers.json').catch(()=>null)
      ]);
      airports=a; routes=r; metadata=m; carrierRoutes=carrierData?.routes||{};
      geometry=FlightGeometry(d3, topojson, topology);
      byId=new Map(airports.map(a=>[String(a.id),a]));
      adjacency=new Map(airports.map(a=>[String(a.id),[]]));
      for(const a of airports) { a.id=String(a.id); a.xy=geometry.point(a); if(!a.xy.every(Number.isFinite)) throw new Error(`Invalid projection: ${a.iata}`); }
      for(const r of routes) { r.source=String(r.source); r.target=String(r.target); if(!byId.has(r.source)||!byId.has(r.target)) throw new Error('A route references a missing airport.'); adjacency.get(r.source).push(r); adjacency.get(r.target).push(r); }
      // Graduated passenger-volume classes make small and mid-size airports easier to distinguish.
      radius=p=>p<100_000?2.6:p<500_000?3.4:p<2_000_000?4.7:p<5_000_000?6.7:p<10_000_000?8.8:p<20_000_000?11.2:14;
      const maxRoute=d3.max(routes,r=>r.passengers)||1;
      lineWidth=p=>Math.max(.6,5.5*p/maxRoute);
      drawMap(); updateSummary(); renderSelection(); drawLegend(); setupControls(); updateCSVAvailability();
      $('export-button').disabled=false;
      if(metadata.status==='unavailable' || !airports.length) notice(metadata.message || 'BTS statistics are not available locally. The geographic atlas is ready; see the README for official download and update instructions. No sample statistics are displayed.');
      document.documentElement.dataset.ready='true';
    } catch(error) {
      notice(`The atlas could not load: ${error.message}. Serve this folder with python3 -m http.server 8000; opening index.html directly cannot load JSON files.`);
      $('airport-panel').replaceChildren(node('h2','Unable to load the atlas'),node('p','Check the local server and data files, then reload.','intro'));
      $('period').textContent='Data unavailable';
      console.error(error);
    }
  }

  function drawMap() {
    svg.append('desc').text('Domestic nonstop passenger connections. Alaska and Hawaii are repositioned. Search for an airport or activate a marker to explore its network.');
    svg.append('rect').attr('class','map-background').attr('width',1200).attr('height',630).attr('fill','#202426');
    const viewport=svg.append('g').attr('class','map-viewport');
    const states=viewport.append('g').attr('class','states').selectAll('path').data(geometry.features).join('path').attr('class','state').attr('data-state',f=>f.id).attr('d',geometry.statePath);
    const mainlandBounds=states.filter(f=>!['02','15'].includes(String(f.id))).nodes().map(path=>path.getBBox());
    const x0=d3.min(mainlandBounds,b=>b.x),y0=d3.min(mainlandBounds,b=>b.y),x1=d3.max(mainlandBounds,b=>b.x+b.width),y1=d3.max(mainlandBounds,b=>b.y+b.height);
    const pad=24,w=Math.max(1,x1-x0),h=Math.max(1,y1-y0),k=Math.min(8,Math.max(1,Math.min((1200-2*pad)/w,(630-2*pad)/h)));
    lower48MapTransform=d3.zoomIdentity.translate(600-k*(x0+x1)/2,315-k*(y0+y1)/2).scale(k);
    routeLayer=viewport.append('g').attr('class','routes');
    airportLayer=viewport.append('g').attr('class','airports');
    labelLayer=viewport.append('g').attr('class','airport-labels');
    zoom=d3.zoom().scaleExtent([1,8]).extent([[0,0],[1200,630]])
      .translateExtent([[-100,-80],[1300,710]])
      .filter(event=>!event.ctrlKey || event.type==='wheel')
      .on('zoom',event=>{transform=event.transform;viewport.attr('transform',transform);hideTooltip();scheduleLabels();if(!tooltipManuallyPositioned&&pinnedRoute&&!routeTooltipAnimating)positionRouteTooltip(pinnedRoute);if(!tooltipManuallyPositioned&&airportTooltipFollowsMap&&pinnedAirport)positionAirportTooltip(byId.get(pinnedAirport));});
    svg.call(zoom).on('dblclick.zoom',null).on('click.clear',event=>{
      cancelTooltipTimer();
      if(event.defaultPrevented || event.target.closest('.airport, .route-hit')) return;
      pinnedRoute=null;routeLayer.selectAll('.route').classed('active',false);tooltip.hidden=true;selectAirport(null);
    });
    document.addEventListener('pointermove',event=>{
      if(event.isTrusted&&suppressHoverUntilPointerMove&&!routeZoomInProgress){
        suppressHoverUntilPointerMove=false;
        const target=document.elementFromPoint(event.clientX,event.clientY)?.closest?.('.airport-label,.airport,.route-hit');
        if(target)target.dispatchEvent(new PointerEvent('pointerenter',{clientX:event.clientX,clientY:event.clientY,pointerType:event.pointerType||'mouse'}));
      }
      if(hoverTooltipTarget&&(!hoverTooltipTarget.isConnected||!hoverTooltipTarget.matches(':hover'))&&!tooltip.matches(':hover')){
        hoverTooltipTarget=null;cancelTooltipTimer();hovered=null;hideTooltip();updateLabels();
      }
    });
    svg.call(zoom.transform, initialMapTransform);
  }

  function updateSummary() {
    const ready=metadata.status==='ready'||metadata.status==='demo';
    $('period').textContent=metadata.status==='demo'?'Synthetic test fixture':metadata.period?.label || 'Awaiting official BTS data';
    $('airport-count').textContent=ready?fmt.format(airports.length):'—';
    $('route-count').textContent=ready?fmt.format(routes.length):'—';
    $('passenger-count').textContent=ready?compact(metadata.nationalPassengers ?? metadata.totalPassengers ?? d3.sum(airports,a=>a.passengers)):'—';
    const method=$('methodology');
    method.replaceChildren(node('p',metadata.status==='demo'?'This view uses invented passenger and flight counts solely to test interactions.':`Reporting period: ${metadata.period?.label || 'not yet available'}. Source: BTS T-100 Domestic Segment, all carriers.`));
    method.append(node('p','Only domestic nonstop flights are shown; international flights are not included.'));
    method.append(node('p','The map includes operated scheduled passenger flights on passenger-capable aircraft. Airlines and aircraft types are combined. Airport circles represent annual departing passengers, and route lines represent passenger totals in both directions. Airport totals count departing segment passengers; route totals sum reported passengers and flights in both directions once. Routes with fewer than 12 operated flights during the reporting period are omitted. Route flight frequency is averaged over the actual number of days in the period.'));
    method.append(node('p','Estimated airborne time is a flight-weighted annual average of BTS-reported airborne minutes across both directions. When reported time is missing, a great-circle-distance model calibrated to reported route times supplies the estimate. This is not a scheduled or guaranteed flight duration.'));
    method.append(node('p',`This view displays up to ${metadata.airportLimit || 500} airports that pass coordinate and IATA-code checks. Search covers the displayed airports; connections to airports outside this set are not drawn. National rankings and totals are calculated before the display limit.`));
    method.append(node('p','Selected routes list BTS reporting carriers only when an operator recorded at least 12 flights in at least three months. Frequencies are annual averages per direction; below one per day is shown weekly. Operator names can differ from consumer-facing ticketing brands.'));
    if(metadata.caveat) method.append(node('p',metadata.caveat));
  }

  function updateCSVAvailability() {
    const enabled=Boolean(selected||selectedRoute);
    document.querySelectorAll('[data-csv-export]').forEach(button=>{button.disabled=!enabled;});
  }

  function selectAirport(id) {
    cancelTooltipTimer();
    selected=id;showDailyFlights=true;selectedRoute=null;updateCSVAvailability(); moreCount=20; pinnedRoute=null;pinnedAirport=null;airportTooltipFollowsMap=false;airportTooltipSide=null;tooltipManuallyPositioned=false; if(routeLayer)routeLayer.selectAll('.route').classed('hovered',false).classed('active',false); tooltip.hidden=true;
    $('airport-search').value=''; $('search-results').hidden=true;
    renderSelection();
    if(id) return zoomToAirportNetwork(id);
  }

  function selectRoute(event,r) {
    cancelTooltipTimer();
    event.stopPropagation();
    selectedRoute=r;updateCSVAvailability();renderPanel();
    pinnedRoute=overlaysEnabled?r:null;
    routeLayer.selectAll('.route').classed('hovered',false).classed('active',d=>d===selectedRoute);
    routeLayer.selectAll('.route-hit').attr('aria-pressed',d=>selectedRoute===d?'true':'false');
    if(overlaysEnabled)showRouteTooltip(event,r);
    zoomToRoute(r);
  }

  function renderSelection() {
    visibleRoutes=selected?adjacency.get(selected)||[]:[];
    const ids=selected?new Set([selected,...visibleRoutes.map(r=>r.source===selected?r.target:r.source)]):null;
    visibleAirports=airports.filter(a=>!ids||ids.has(a.id));
    const paths=routeLayer.selectAll('g').data(visibleRoutes,r=>`${r.source}-${r.target}`).join(enter=>{
      const g=enter.append('g'); g.append('path').attr('class','route'); g.append('path').attr('class','route-hit'); return g;
    });
    paths.attr('data-source',r=>r.source).attr('data-target',r=>r.target);
    paths.select('.route').attr('d',r=>geometry.curve(byId.get(r.source).xy,byId.get(r.target).xy)).attr('stroke-width',r=>lineWidth(r.passengers));
    paths.select('.route-hit').attr('d',r=>geometry.curve(byId.get(r.source).xy,byId.get(r.target).xy))
      .attr('tabindex',0).attr('role','button').attr('aria-label',r=>`${byId.get(r.source).iata} to ${byId.get(r.target).iata}, ${fmt.format(r.passengers)} passengers, ${fmt.format(r.flights)} flights, both directions. Press Enter for details.`)
      .on('pointerenter',(event,r)=>{if(suppressHoverUntilPointerMove)return;routeLayer.selectAll('.route').classed('hovered',false);if(r!==selectedRoute)d3.select(event.currentTarget.parentNode).select('.route').classed('hovered',true);})
      .on('focus',()=>{})
      .on('pointerleave',()=>{cancelTooltipTimer();routeLayer.selectAll('.route').classed('hovered',false).classed('active',d=>d===selectedRoute);if(overlaysEnabled&&!pinnedRoute)hideTooltip();})
      .attr('aria-pressed',r=>selectedRoute===r?'true':'false')
      .on('click',(event,r)=>{selectRoute(event,r);event.currentTarget.blur?.();})
      .on('keydown',(event,r)=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();selectRoute(event,r);}});
    const groups=airportLayer.selectAll('g.airport').data(visibleAirports.slice().sort((a,b)=>b.passengers-a.passengers),a=>a.id).join(enter=>{
      const g=enter.append('g').attr('class','airport');
      g.append('circle').attr('class','hit').attr('fill','transparent');
      g.append('circle').attr('class','selection-ring');
      g.append('circle').attr('class','dot');
      return g;
    }).attr('transform',a=>`translate(${a.xy})`).attr('data-state',a=>a.state).attr('data-airport-id',a=>a.id).classed('selected',a=>a.id===selected)
      .attr('tabindex',0).attr('role','button').attr('focusable','true').attr('aria-pressed',a=>a.id===selected?'true':'false')
      .attr('aria-label',a=>`${a.iata}, ${a.name}, ${a.city}, ${a.state}. National rank ${a.rank}. ${fmt.format(a.passengers)} departing passengers. Select to show nonstop connections.`)
      .on('click',(event,a)=>{cancelTooltipTimer();event.stopPropagation();const zoomPlan=selectAirport(a.id);if(overlaysEnabled){pinnedAirport=a.id;airportTooltipFollowsMap=true;showAirportTooltip(event,a);positionAirportTooltip(a,zoomPlan?.targetTransform);}})
      .on('keydown',(event,a)=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();selectAirport(a.id);}})
      .on('pointerenter focus',(event,a)=>{if(suppressHoverUntilPointerMove)return;hovered=a.id;updateLabels();scheduleTooltip(showAirportTooltip,event,a);})
      .on('pointerleave blur',(event,a)=>{cancelTooltipTimer();if(event.relatedTarget?.closest?.('[data-airport-id]')?.getAttribute('data-airport-id')===a.id||event.relatedTarget===tooltip||tooltip.contains(event.relatedTarget))return;hovered=null;updateLabels();hideTooltip();});
    groups.select('.selection-ring').attr('display',a=>a.id===selected?null:'none');
    groups.filter(a=>a.id===selected).raise();
    updateLabels(); renderPanel();
    const a=selected?byId.get(selected):null;
    $('map-subtitle').textContent=a?`${a.name.split('/')[0].trim()} (${a.iata}) — ${a.city}, ${a.state} · ${visibleRoutes.length} domestic destinations`:'Select an airport to explore';
    $('visible-count').textContent=`${fmt.format(selected?visibleRoutes.length:routes.length)} connections`;
  }

  function scheduleLabels() { if(!labelFrame) labelFrame=requestAnimationFrame(()=>{labelFrame=null;updateLabels();}); }
  function updateLabels() {
    if(!airportLayer) return;
    const k=transform.k;
    const maxLabelRank=k>=4?Infinity:Math.min(airports.length,Math.round(20*k*k));
    const showAllLabels=!selected&&k>=4;
    const groups=airportLayer.selectAll('.airport');
    groups.select('.dot').attr('r',a=>radius(a.passengers)/k);
    groups.select('.hit').attr('r',a=>Math.max(matchMedia('(pointer: coarse)').matches?22:9,radius(a.passengers)+3)/k);
    groups.select('.selection-ring').attr('r',a=>(radius(a.passengers)+4)/k);
    const occupied=[];
    const labels=new Map();
    const priority=visibleAirports.slice().sort((a,b)=>(a.id===selected?-1:b.id===selected?1:a.id===hovered?-1:b.id===hovered?1:a.rank-b.rank));
    for(const a of priority) {
      const force=a.id===selected||a.id===hovered||showAllLabels;
      if(!force && !selected && !['ANC','HNL'].includes(a.iata) && a.rank > maxLabelRank) continue;
      const [x,y]=transform.apply(a.xy), r=radius(a.passengers), w=29, h=15;
      const candidates=[[r+1,1,'start'],[-r-1,1,'end'],[0,-r-1,'middle'],[0,r+16,'middle'],[r+1,-r-1,'start'],[-r-1,-r-1,'end'],[r+1,r+16,'start'],[-r-1,r+16,'end']];
      for(const [dx,dy,anchor] of candidates) {
        const left=x+dx-(anchor==='end'?w:anchor==='middle'?w/2:0), top=y+dy-h;
        const box={left,top,right:left+w,bottom:top+h};
        const overlapsLabel=occupied.some(b=>box.left<b.right+4&&box.right>b.left-4&&box.top<b.bottom+3&&box.bottom>b.top-3);
        if(force || !overlapsLabel) {labels.set(a.id,{dx,dy,anchor});occupied.push(box);break;}
      }
    }
    const placed=visibleAirports.filter(a=>labels.has(a.id));
    const labelSelection=labelLayer.selectAll('.airport-label').data(placed,a=>a.id).join('text')
      .attr('class','airport-label').classed('selected',a=>a.id===selected).attr('data-state',a=>a.state).attr('data-airport-id',a=>a.id).attr('transform',a=>`translate(${a.xy})`).text(a=>a.iata)
      .attr('x',a=>labels.get(a.id).dx/k).attr('y',a=>labels.get(a.id).dy/k)
      .attr('text-anchor',a=>labels.get(a.id).anchor).style('font-size',`${13/k}px`).style('stroke-width',`${3/k}px`)
      .attr('role','button').attr('aria-label',a=>`${a.iata}, ${a.name}. Select airport.`)
      .on('pointerenter',(event,a)=>{if(suppressHoverUntilPointerMove)return;hovered=a.id;updateLabels();scheduleTooltip(showAirportTooltip,event,a);})
      .on('pointerleave',(event,a)=>{cancelTooltipTimer();if(event.relatedTarget?.closest?.('[data-airport-id]')?.getAttribute('data-airport-id')===a.id||event.relatedTarget===tooltip||tooltip.contains(event.relatedTarget))return;hovered=null;updateLabels();hideTooltip();})
      .on('click',(event,a)=>{cancelTooltipTimer();event.stopPropagation();const zoomPlan=selectAirport(a.id);pinnedAirport=a.id;airportTooltipFollowsMap=true;showAirportTooltip(event,a);positionAirportTooltip(a,zoomPlan?.targetTransform);});
    labelSelection.raise();
  }

  function airportRow(a, stat, subtitle, showState=false, route=null) {
    const button=node('button',undefined,'airport-row');
    button.append(node('span',a.iata,'iata-tag'));
    const copy=node('span',undefined,'row-copy');
    if(showState){copy.append(node('span',subtitle||a.name,'row-city'),node('span',`${a.city}, ${stateNames[a.state]||a.state}`,'row-name'));}
    else {copy.append(node('span',a.city,'row-city'));if(subtitle)copy.append(node('span',subtitle,'row-name'));}
    button.append(copy); if(stat)button.append(node('span',stat,'row-stat'));
    button.setAttribute('aria-label',`${a.iata}, ${a.name}, ${a.city}, ${a.state}`);
    if(route)button.setAttribute('aria-label',`${byId.get(selected).iata} to ${a.iata}, ${a.name}, ${a.city}, ${a.state}. Open route details.`);
    button.addEventListener('click',event=>{
      if(route){selectRoute(event,route);return;}
      const zoomPlan=selectAirport(a.id);
      if(showState&&overlaysEnabled){pinnedAirport=a.id;airportTooltipFollowsMap=true;showAirportTooltip(event,a);positionAirportTooltip(a,zoomPlan?.targetTransform);}
    });
    return button;
  }

  function renderPanel() {
    const panel=$('airport-panel');panel.replaceChildren();panel.classList.toggle('route-panel',Boolean(selectedRoute));
    if(selectedRoute){
      const first=selected===selectedRoute.target?selectedRoute.target:selectedRoute.source;
      const second=first===selectedRoute.source?selectedRoute.target:selectedRoute.source;
      const from=byId.get(first),to=byId.get(second);
      panel.append(node('span','Selected route','eyebrow'),node('h2',`${from.iata} ↔ ${to.iata}`,'selected-route-code'));
      const endpoints=node('div',undefined,'route-endpoints');
      for(const airport of [from,to]){
        const endpoint=node('div',undefined,'route-endpoint');
        endpoint.append(node('div',airport.iata,'route-endpoint-code'),node('div',airport.name,'route-endpoint-name'),node('div',`${airport.city}, ${stateNames[airport.state]||airport.state}`,'route-endpoint-city'));
        endpoints.append(endpoint);
      }
      panel.append(endpoints,node('span','Annual totals\nBoth directions','eyebrow section-label route-annual-label'));
      const periodDays=metadata.period?.days||365,daily=selectedRoute.flights/periodDays;
      const frequencyLabel=daily<1?'Flights per week':'Flights per day';
      const frequency=daily<1?(daily*7).toFixed(1):daily.toFixed(1);
      const dl=node('dl',undefined,'airport-metrics route-metrics');
      [[fmt.format(selectedRoute.passengers),'Passengers'],[fmt.format(selectedRoute.flights),'Flights operated'],[frequency,frequencyLabel],[airTimeText(estimatedAirTimeMinutes(selectedRoute)),'Estimated airborne time']].forEach(([value,label])=>{const div=node('div');div.append(node('dd',value),node('dt',label));dl.append(div);});
      panel.append(dl);
      const routeKey=[String(selectedRoute.source),String(selectedRoute.target)].sort().join(':');
      const carriers=carrierRoutes[routeKey]||[];
      if(carriers.length){
        panel.append(node('span','Operating carriers','eyebrow section-label route-carrier-heading'));
        const list=node('ul',undefined,'route-carrier-list');
        for(const carrier of carriers){
          const bothDirectionsPerDay=(carrier.sourceToTargetFlights+carrier.targetToSourceFlights)/periodDays;
          const weekly=bothDirectionsPerDay<1;
          const frequency=(weekly?bothDirectionsPerDay*7:bothDirectionsPerDay).toFixed(1);
          const item=node('li',undefined,'route-carrier-row');
          const identity=node('div',undefined,'route-carrier-identity');
          const copy=node('span',undefined,'route-carrier-copy');
          copy.append(node('span',carrierDisplayName(carrier),'route-carrier-name'),document.createTextNode(' – '),node('span',frequency,'route-carrier-number'),document.createTextNode(' '),node('span',weekly?'weekly':'daily',weekly?'route-carrier-weekly':'route-carrier-period'));
          identity.append(copy);
          item.append(identity);
          list.append(item);
        }
        panel.append(list);
        panel.append(node('p','Historical BTS operated flights for '+(metadata.period?.label||'the reporting period')+'. Daily and weekly figures are averages across both directions. Display names use the ticketing airline brand when it has a clear match; otherwise they use a shortened BTS operator name.','hint route-carrier-note'));
      }
      const returnButton=node('button',`← Back to ${byId.get(selected).iata} connections`,'more-button route-return-button');
      returnButton.type='button';
      returnButton.setAttribute('aria-label',`Back to ${byId.get(selected).iata} airport connections`);
      returnButton.addEventListener('click',()=>selectAirport(selected));
      panel.append(returnButton);
      return;
    }
    if(!selected) {
      panel.append(node('span','Explore the network','eyebrow'));
      const h=node('h2');h.append('Every airport.',node('br'),'A new connection.');panel.append(h);
      panel.append(node('p','Select an airport to reveal its nonstop connections across the United States.','intro'));
      if(airports.length) {
        panel.append(node('div','Start with a major airport','eyebrow section-label'));
        const list=node('div',undefined,'airport-list');
        const ranked=airports.slice().sort((a,b)=>a.rank-b.rank);
        const shown=showAllAirports?ranked:ranked.slice(0,20);
        shown.forEach(a=>list.append(airportRow(a,compact(a.passengers))));panel.append(list);
        if(ranked.length>20){const toggle=node('button',showAllAirports?'Show top 20':`Show all ${ranked.length} airports`,'more-button');toggle.onclick=()=>{showAllAirports=!showAllAirports;renderPanel();};panel.append(toggle);}
        panel.append(node('p','Circle size reflects annual departing passengers. Select a connected airport to continue exploring.','hint'));
      } else panel.append(node('p','Awaiting the official BTS download. The basemap, controls and image export are ready. See the README for the exact data files required.','intro'));
      return;
    }
    const a=byId.get(selected), connections=adjacency.get(selected)||[];
    panel.append(node('span','Selected airport','eyebrow'),node('h2',a.iata,'selected-code'),node('h3',a.name,'selected-name'),node('p',`${a.city}, ${stateNames[a.state]||a.state}`,'selected-city'));
    const dl=node('dl',undefined,'airport-metrics airport-selection-metrics');
    const metrics=[[`#${a.rank}`,'National passenger rank'],[compact(a.passengers),'Departing passengers'],[String(connections.length),'Nonstop domestic destinations']];
    metrics.forEach(([value,label])=>{const div=node('div');div.append(node('dd',value),node('dt',label));dl.append(div);});
    const listHeading=node('div',undefined,'airport-list-heading eyebrow');
    listHeading.append(node('span','Destinations'));
    const passengerHeading=node('button',undefined,'passenger-heading');
    passengerHeading.type='button';
    passengerHeading.setAttribute('aria-pressed',String(showDailyFlights));
    passengerHeading.setAttribute('aria-label',showDailyFlights?'Sort by annual passengers':'Sort by average daily flights');
    passengerHeading.title=showDailyFlights?'Switch to annual passengers':'Switch to average daily flights';
    passengerHeading.append(node('span',showDailyFlights?'Daily':'Annual'),node('span',showDailyFlights?'Flights':'Passengers'));
    passengerHeading.onclick=()=>{showDailyFlights=!showDailyFlights;renderPanel();};
    listHeading.append(passengerHeading);
    panel.append(dl,listHeading);
    const list=node('div',undefined,'airport-list');
    const periodDays=metadata.period?.days||365;
    const sortedConnections=connections.slice().sort((a,b)=>showDailyFlights?b.flights-a.flights:b.passengers-a.passengers);
    sortedConnections.slice(0,moreCount).forEach(r=>{
      const dest=byId.get(r.source===selected?r.target:r.source);
      const value=showDailyFlights?(r.flights/periodDays).toFixed(1):compact(r.passengers);
      list.append(airportRow(dest,value,undefined,false,r));
    });panel.append(list);
    if(connections.length>moreCount){const more=node('button',`Show more (${connections.length-moreCount} remaining)`,'more-button');more.onclick=()=>{moreCount=connections.length;renderPanel();};panel.append(more);}
    panel.append(node('p','Route totals combine both directions. Click empty map space or press Escape to return to the full network.','hint'));
  }

  function cancelTooltipTimer(){if(tooltipTimer!==null){clearTimeout(tooltipTimer);tooltipTimer=null;}hoverTooltipTarget=null;}
  function scheduleTooltip(show,event,data){
    cancelTooltipTimer();
    const point={clientX:event.clientX,clientY:event.clientY},target=event.currentTarget;
    hoverTooltipTarget=target;
    tooltipTimer=setTimeout(()=>{
      tooltipTimer=null;
      if(hoverTooltipTarget===target&&target.isConnected&&target.matches(':hover'))show(point,data);
      else if(hoverTooltipTarget===target){hoverTooltipTarget=null;hideTooltip();}
    },100);
  }
  function showAirportTooltip(event,a) {
    if(!overlaysEnabled)return;
    if(pinnedRoute||(pinnedAirport&&pinnedAirport!==a.id))return;
    pinnedRoute=null;
    if(!(airportTooltipFollowsMap&&routeZoomInProgress&&selected===a.id))pinnedAirport=null;
    if(tooltipAirportId===a.id&&!tooltip.hidden)return;
    tooltipManuallyPositioned=false;
    tooltipAirportId=a.id;
    tooltip.classList.remove('route-tooltip');tooltip.classList.add('airport-tooltip');
    const airportName=a.name.split('/').map(part=>part.trim());
    tooltip.innerHTML=`<strong>${esc(a.iata)} · ${esc(airportName[0])}${airportName.slice(1).map(part=>`<br>${esc(part)}`).join('')}</strong><div class="tip-sub">${esc(a.city)}, ${esc(a.state)}</div><div class="tip-metrics">${tipRow('National rank',`#${a.rank}`)}${tipRow('Departing passengers',fmt.format(a.passengers))}${tipRow('Domestic nonstop destinations',fmt.format(adjacency.get(a.id).length))}</div>`;
    addTooltipCloseButton();
    addTooltipDragHint();
    revealTooltip(event,pinnedAirport===a.id);
  }
  function revealTooltip(event,forcePosition=false){
    tooltip.hidden=false;
    tooltip.classList.remove('tooltip-visible');
    moveTooltip(event,forcePosition);
    requestAnimationFrame(()=>{if(!tooltip.hidden)tooltip.classList.add('tooltip-visible');});
  }
  function addTooltipCloseButton(){
    const button=node('button','×','tooltip-close');
    button.type='button';button.setAttribute('aria-label','Close overlay');button.title='Close overlay';
    button.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();closeTooltip();});
    tooltip.append(button);
  }
  function addTooltipDragHint(){tooltip.append(node('span','Click and drag to move','tooltip-drag-hint'));}
  function closeTooltip(){
    cancelTooltipTimer();pinnedRoute=null;pinnedAirport=null;airportTooltipFollowsMap=false;airportTooltipSide=null;tooltipManuallyPositioned=false;hovered=null;tooltipAirportId=null;
    tooltip.classList.remove('tooltip-visible');tooltip.hidden=true;
    routeLayer?.selectAll('.route').classed('hovered',false).classed('active',d=>d===selectedRoute);
    suppressHoverUntilPointerMove=true;
    updateLabels();
  }
  const tipRow=(label,value)=>`<div class="tip-row"><span>${esc(label)}</span><b>${esc(value)}</b></div>`;
  function showRouteTooltip(event,r) {
    if(!overlaysEnabled)return;
    pinnedAirport=null;airportTooltipFollowsMap=false;airportTooltipSide=null;tooltipAirportId=null;
    tooltipManuallyPositioned=false;
    const first=selected===r.target?r.target:r.source,second=first===r.source?r.target:r.source;
    const a=byId.get(first),b=byId.get(second),days=metadata.period?.days;
    const daily=days?r.flights/days:null;
    const frequencyLabel=daily===null?'Average flight frequency':daily<1?'Flights per week':'Flights per day';
    const frequency=daily===null?'Unavailable':daily<1?(daily*7).toFixed(1):daily.toFixed(1);
    tooltip.classList.remove('airport-tooltip');tooltip.classList.add('route-tooltip');
    tooltip.innerHTML=`<strong>${esc(a.iata)} ↔ ${esc(b.iata)}</strong><div class="tip-sub"><div>(${esc(a.iata)}) ${esc(a.name)}</div><div>(${esc(b.iata)}) ${esc(b.name)}</div></div><section class="tip-section tip-section-annual"><div class="tip-section-title">Annual totals · both directions</div><div class="tip-metrics">${tipRow('Passengers',fmt.format(r.passengers))}${tipRow('Flights operated',fmt.format(r.flights))}</div><div class="tip-frequency-row"><div class="tip-metrics">${tipRow(frequencyLabel,frequency)}${tipRow('Estimated airborne time',airTimeText(estimatedAirTimeMinutes(r)))}</div></div></section>`;
    addTooltipCloseButton();
    addTooltipDragHint();
    revealTooltip(event);
    alignFrequencyMetric();
  }
  function alignFrequencyMetric(){
    const annual=tooltip.querySelector('.tip-section-annual > .tip-metrics');
    const frequency=tooltip.querySelector('.tip-frequency-row .tip-metrics');
    if(!annual||!frequency)return;
    const labels=[...annual.querySelectorAll('.tip-row span'),...frequency.querySelectorAll('.tip-row span')];
    const values=[...annual.querySelectorAll('.tip-row b'),...frequency.querySelectorAll('.tip-row b')];
    if(!labels.length||!values.length)return;
    const labelWidth=Math.max(...labels.map(el=>el.getBoundingClientRect().width));
    const left=annual.getBoundingClientRect().left;
    const valueWidth=Math.max(...values.map(el=>el.getBoundingClientRect().width));
    const right=Math.max(...[...annual.querySelectorAll('.tip-row b')].map(el=>el.getBoundingClientRect().right),left+labelWidth+24+valueWidth);
    frequency.style.width=`${right-left}px`;
    frequency.style.gridTemplateColumns=`${labelWidth}px minmax(0,1fr)`;
  }
  function tooltipCoordinates(x,y) {
    return {left:Math.max(8,Math.min(innerWidth-tooltip.offsetWidth-12,x+16)),top:Math.max(8,Math.min(innerHeight-tooltip.offsetHeight-12,y+16))};
  }
  function positionTooltipAt(x,y) {
    const position=tooltipCoordinates(x,y);
    tooltip.style.left=`${position.left}px`;
    tooltip.style.top=`${position.top}px`;
  }
  function airportScreenPoint(a,targetTransform=transform){
    const [x,y]=targetTransform.apply(a.xy),point=svg.node().createSVGPoint();
    point.x=x;point.y=y;
    return point.matrixTransform(svg.node().getScreenCTM());
  }
  function airportTooltipPosition(a,targetTransform=transform,side=airportTooltipSide){
    const point=airportScreenPoint(a,targetTransform),width=tooltip.offsetWidth,height=tooltip.offsetHeight,gap=20;
    const candidates={right:{left:point.x+gap,top:point.y-height/2},left:{left:point.x-width-gap,top:point.y-height/2},below:{left:point.x-width/2,top:point.y+gap},above:{left:point.x-width/2,top:point.y-height-gap}};
    const fit=position=>{
      const left=Math.max(8,Math.min(innerWidth-width-8,position.left));
      const top=Math.max(8,Math.min(innerHeight-height-8,position.top));
      return {left,top,adjustment:Math.abs(left-position.left)+Math.abs(top-position.top)};
    };
    if(!side){side=Object.entries(candidates).sort((a,b)=>fit(a[1]).adjustment-fit(b[1]).adjustment)[0][0];airportTooltipSide=side;}
    return fit(candidates[side]);
  }
  function positionAirportTooltip(a,targetTransform=transform){
    if(!a||tooltip.hidden||tooltipManuallyPositioned)return;
    const position=airportTooltipPosition(a,targetTransform);
    tooltip.style.left=`${position.left}px`;tooltip.style.top=`${position.top}px`;
  }
  function routePath(r) { return routeLayer.selectAll('g').filter(d=>d===r).select('.route').node(); }
  function routePointOnScreen(path,targetTransform=null) {
    const point=path.getPointAtLength(path.getTotalLength()/2);
    const svgPoint=svg.node().createSVGPoint();
    if(targetTransform){const [x,y]=targetTransform.apply([point.x,point.y]);svgPoint.x=x;svgPoint.y=y;return svgPoint.matrixTransform(svg.node().getScreenCTM());}
    svgPoint.x=point.x;svgPoint.y=point.y;
    return svgPoint.matrixTransform(path.getScreenCTM());
  }
  function positionRouteTooltip(r) {
    if(tooltip.hidden||pinnedRoute!==r||tooltipManuallyPositioned)return;
    const path=routePath(r);
    if(!path||!path.getScreenCTM())return;
    const clientPoint=routePointOnScreen(path);
    positionTooltipAt(clientPoint.x,clientPoint.y);
  }
  function animateRouteTooltipTo(r,targetTransform,duration) {
    const path=routePath(r);
    if(!path||tooltip.hidden)return;
    const clientPoint=routePointOnScreen(path,targetTransform),target=tooltipCoordinates(clientPoint.x,clientPoint.y);
    const current=tooltip.getBoundingClientRect();
    routeTooltipAnimation?.cancel();routeTooltipAnimation=null;routeTooltipAnimating=duration>0;
    if(duration<=0){tooltip.style.left=`${target.left}px`;tooltip.style.top=`${target.top}px`;return;}
    routeTooltipAnimation=tooltip.animate([{left:`${current.left}px`,top:`${current.top}px`},{left:`${target.left}px`,top:`${target.top}px`}],{duration,easing:'cubic-bezier(.42,0,.58,1)',fill:'forwards'});
  }
  function finishRouteTooltipAnimation(r,generation) {
    if(generation!==mapZoomGeneration||routeZoomTarget!==r)return;
    routeZoomTarget=null;routeZoomInProgress=false;
    routeTooltipAnimation?.cancel();routeTooltipAnimation=null;routeTooltipAnimating=false;
    if(pinnedRoute===r&&!tooltipManuallyPositioned)positionRouteTooltip(r);
  }
  function moveTooltip(event,forcePosition=false) {
    if(tooltip.hidden||(pinnedAirport&&!forcePosition))return;
    const bounds=event.currentTarget?.getBoundingClientRect?.();
    const x=event.clientX || (bounds?bounds.x+bounds.width/2:100),y=event.clientY || (bounds?bounds.y+bounds.height/2:100);
    positionTooltipAt(x,y);
  }
  function hideTooltip(){if(pinnedRoute||pinnedAirport)return;pinnedAirport=null;airportTooltipFollowsMap=false;airportTooltipSide=null;tooltipManuallyPositioned=false;hoverTooltipTarget=null;tooltipAirportId=null;tooltip.classList.remove('tooltip-visible');tooltip.hidden=true;}
  function dismissTooltipForMapControl(){
    cancelTooltipTimer();
    pinnedRoute=null;pinnedAirport=null;airportTooltipFollowsMap=false;airportTooltipSide=null;tooltipManuallyPositioned=false;hovered=null;tooltipAirportId=null;
    tooltip.classList.remove('tooltip-visible');tooltip.hidden=true;
    routeLayer?.selectAll('.route').classed('hovered',false).classed('active',d=>d===selectedRoute);
    routeTooltipAnimation?.cancel();routeTooltipAnimation=null;routeTooltipAnimating=false;
    routeZoomTarget=null;routeZoomInProgress=false;++mapZoomGeneration;
    suppressHoverUntilPointerMove=true;
  }
  function zoomToRoute(r){
    const [[x0,y0],[x1,y1]]=d3.extent([byId.get(r.source).xy,byId.get(r.target).xy],p=>p[0]) ? [[Math.min(byId.get(r.source).xy[0],byId.get(r.target).xy[0]),Math.min(byId.get(r.source).xy[1],byId.get(r.target).xy[1])],[Math.max(byId.get(r.source).xy[0],byId.get(r.target).xy[0]),Math.max(byId.get(r.source).xy[1],byId.get(r.target).xy[1])]] : [[0,0],[1200,630]];
    const pad=100,w=Math.max(1,x1-x0),h=Math.max(1,y1-y0),k=Math.min(8,Math.max(1,Math.min((1200-2*pad)/w,(630-2*pad)/h)));
    const duration=reducedMotion?0:350,targetTransform=d3.zoomIdentity.translate(600-k*(x0+x1)/2,315-k*(y0+y1)/2).scale(k);
    const generation=++mapZoomGeneration;
    routeZoomTarget=r;routeZoomInProgress=true;suppressHoverUntilPointerMove=true;
    animateRouteTooltipTo(r,targetTransform,duration);
    svg.transition().duration(duration).call(zoom.transform,targetTransform)
      .on('end.route-tooltip',()=>finishRouteTooltipAnimation(r,generation))
      .on('interrupt.route-tooltip',()=>finishRouteTooltipAnimation(r,generation));
  }
  function zoomToAirportNetwork(id){
    const airport=byId.get(id);
    if(!airport)return;
    const points=[airport.xy,...visibleRoutes.map(r=>byId.get(r.source===id?r.target:r.source).xy)];
    const x0=d3.min(points,p=>p[0]),x1=d3.max(points,p=>p[0]);
    const y0=d3.min(points,p=>p[1]),y1=d3.max(points,p=>p[1]);
    const pad=90,w=Math.max(1,x1-x0),h=Math.max(1,y1-y0);
    const k=Math.min(8,Math.max(1,Math.min((1200-2*pad)/w,(630-2*pad)/h)));
    const duration=reducedMotion?0:350;
    const targetTransform=d3.zoomIdentity.translate(600-k*(x0+x1)/2,315-k*(y0+y1)/2).scale(k);
    const generation=++mapZoomGeneration;
    routeTooltipAnimation?.cancel();routeTooltipAnimation=null;routeTooltipAnimating=false;
    routeZoomTarget=null;routeZoomInProgress=true;suppressHoverUntilPointerMove=true;
    svg.transition().duration(duration).call(zoom.transform,targetTransform)
      .on('end.airport-network',()=>finishAirportNetworkZoom(generation))
      .on('interrupt.airport-network',()=>finishAirportNetworkZoom(generation));
    return {targetTransform,duration};
  }
  function finishAirportNetworkZoom(generation){
    if(generation!==mapZoomGeneration)return;
    routeZoomInProgress=false;
    if(airportTooltipFollowsMap&&pinnedAirport)positionAirportTooltip(byId.get(pinnedAirport));
  }

  function drawLegend() {
    const airportLegend=d3.select('#airport-legend');
    const values=[100_000,1_000_000,5_000_000,40_000_000];
    const legendLabel=p=>p>=1_000_000?`${Math.round(p/1_000_000)}M`:`${Math.round(p/1_000)}K`;
    values.forEach((p,i)=>{airportLegend.append('circle').attr('cx',22+i*56).attr('cy',18).attr('r',radius(p)).attr('fill','#f0c84a').attr('fill-opacity',.8);airportLegend.append('text').attr('x',22+i*56).attr('y',49).attr('text-anchor','middle').attr('font-size',10).attr('fill','#667681').text(airports.length?legendLabel(p):'—');});

  }

  function setupControls() {
    const applyZoom=factor=>{dismissTooltipForMapControl();svg.transition().duration(reducedMotion?0:200).call(zoom.scaleBy,factor);};
    $('zoom-in').onclick=()=>applyZoom(1.5);$('zoom-out').onclick=()=>applyZoom(1/1.5);
    $('clear-selection').onclick=()=>{cancelTooltipTimer();pinnedRoute=null;routeLayer.selectAll('.route').classed('active',false);tooltip.classList.remove('tooltip-visible');tooltip.hidden=true;selectAirport(null);};
    $('zoom-reset').onclick=()=>{dismissTooltipForMapControl();svg.transition().duration(reducedMotion?0:250).call(zoom.transform,lower48MapTransform);};
    $('overlay-toggle').addEventListener('click',event=>{
      overlaysEnabled=!overlaysEnabled;
      event.currentTarget.textContent=`Overlay ${overlaysEnabled?'on':'off'}`;
      event.currentTarget.setAttribute('aria-pressed',String(overlaysEnabled));
      event.currentTarget.setAttribute('aria-label',`Turn overlays ${overlaysEnabled?'off':'on'}`);
      event.currentTarget.classList.toggle('is-off',!overlaysEnabled);
      if(!overlaysEnabled)closeTooltip();
      else if(selectedRoute){
        const anchor={clientX:innerWidth/2,clientY:innerHeight/2};
        pinnedRoute=selectedRoute;showRouteTooltip(anchor,selectedRoute);positionRouteTooltip(selectedRoute);
      } else if(selected){
        const airport=byId.get(selected),anchor={clientX:innerWidth/2,clientY:innerHeight/2};
        airportTooltipFollowsMap=true;showAirportTooltip(anchor,airport);pinnedAirport=selected;positionAirportTooltip(airport);
      }
    });
    setupMapContextMenu();
    const exportButton=$('export-button'),exportOptions=$('export-options');
    // Move the menu to the document layer so map clipping and stacking cannot cover it.
    document.body.append(exportOptions);
    exportOptions.classList.add('export-options-portal');
    const positionExportMenu=()=>{
      const rect=exportButton.getBoundingClientRect();
      const width=Math.min(Math.max(exportOptions.offsetWidth,170),window.innerWidth-16);
      const height=exportOptions.offsetHeight;
      const top=Math.max(8,Math.min(window.innerHeight-height-8,rect.bottom+8));
      let left=Math.max(8,Math.min(window.innerWidth-width-8,rect.right-width));
      const controls=document.querySelector('.map-controls')?.getBoundingClientRect();
      if(controls&&left<controls.right&&left+width>controls.left&&top<controls.bottom&&top+height>controls.top){
        left=Math.max(8,Math.min(left,controls.left-width-8));
      }
      exportOptions.style.left=`${left}px`;
      exportOptions.style.top=`${top}px`;
    };
    const closeExportMenu=()=>{exportOptions.hidden=true;exportButton.setAttribute('aria-expanded','false');};
    exportButton.onclick=()=>{
      exportOptions.hidden=!exportOptions.hidden;
      exportButton.setAttribute('aria-expanded',String(!exportOptions.hidden));
      if(!exportOptions.hidden)positionExportMenu();
    };
    window.addEventListener('resize',()=>{if(!exportOptions.hidden)positionExportMenu();});
    window.addEventListener('scroll',()=>{if(!exportOptions.hidden)positionExportMenu();},true);
    exportOptions.querySelectorAll('[data-export-format]').forEach(button=>button.onclick=()=>{const format=button.dataset.exportFormat;closeExportMenu();if(format==='csv'){exportSelectedCSV();return;}if(format==='xlsx'){exportSelectedXLSX();return;}let previewWindow=null;const isAppleTouch=/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);if(format==='png'&&isAppleTouch){previewWindow=window.open('about:blank','_blank');if(previewWindow){previewWindow.document.title='PNG preview';previewWindow.document.body.textContent='Preparing PNG preview…';}}exportRaster(format,previewWindow);});
    document.addEventListener('click',event=>{if(!event.target.closest?.('.export-menu'))closeExportMenu();});
    $('airport-search').addEventListener('input',()=>{
      const q=$('airport-search').value.trim().toLocaleLowerCase();const result=$('search-results');result.replaceChildren();result.classList.remove('search-results-scrollable');result.hidden=q.length<2;
      if(q.length<2)return;
      const statePrefixMatches=Object.entries(stateNames).filter(([,name])=>name.toLocaleLowerCase().startsWith(q));
      const stateCode=stateCodesByName.get(q)||(statePrefixMatches.length===1?statePrefixMatches[0][0]:null)||(stateNames[q.toUpperCase()]?q.toUpperCase():null);
      const matches=airports.filter(a=>stateCode?a.state===stateCode:`${a.iata} ${a.name} ${a.city} ${a.state} ${stateNames[a.state]||''}`.toLocaleLowerCase().includes(q))
        .sort((a,b)=>(a.iata.toLowerCase()===q?-1:b.iata.toLowerCase()===q?1:a.rank-b.rank));
      if(!matches.length)result.append(node('p','No airport found in this displayed network. Try a city or three-letter IATA code.','intro'));
      if(stateCode&&matches.length>8){result.classList.add('search-results-scrollable');result.append(node('p',`${matches.length} airports in ${stateNames[stateCode]}. Scroll to see all.`,'hint'));}
      const resultLimit=stateCode?matches.length:10;
      matches.slice(0,resultLimit).forEach(a=>result.append(airportRow(a,null,a.name,true)));
      if(!stateCode&&matches.length>10)result.append(node('p',`${matches.length-10} more matches. Keep typing to narrow your search.`,'hint'));
    });
    $('airport-search').addEventListener('keydown',event=>{if(event.key==='ArrowDown'){event.preventDefault();$('search-results').querySelector('button')?.focus();}if(event.key==='Enter')$('search-results').querySelector('button')?.click();});
    document.addEventListener('keydown',event=>{
      if(event.key==='Escape'){const contextMenu=$('map-context-menu');if(contextMenu&&!contextMenu.hidden){contextMenu.hidden=true;return;}if(!$('export-options').hidden){$('export-options').hidden=true;$('export-button').setAttribute('aria-expanded','false');$('export-button').focus();return;}selectAirport(null);hideTooltip();}
      if(event.key==='/'&&event.target.tagName!=='INPUT'){event.preventDefault();$('airport-search').focus();}
      if(event.target.tagName==='INPUT'||['about-dialog','footer-share-dialog','footer-embed-dialog','footer-export-dialog'].some(id=>$(id).open))return;
      if(event.key==='+'||event.key==='='){event.preventDefault();applyZoom(1.5);}
      if(event.key==='-'){event.preventDefault();applyZoom(1/1.5);}
    });
    new ResizeObserver(()=>{hideTooltip();scheduleLabels();}).observe($('network-map'));
  }

  function setupMapContextMenu(){
    const menu=node('div',undefined,'map-context-menu');
    menu.id='map-context-menu';menu.setAttribute('role','menu');menu.hidden=true;
    const clear=node('button','Clear selection');clear.type='button';clear.setAttribute('role','menuitem');
    const divider=node('div',undefined,'map-context-divider');divider.setAttribute('role','separator');
    const reset=node('button','Reset to lower 48');reset.type='button';reset.setAttribute('role','menuitem');
    menu.append(clear,divider,reset);document.body.append(menu);
    const close=()=>{menu.hidden=true;};
    const atLower48View=()=>Math.abs(transform.k-lower48MapTransform.k)<.001&&Math.abs(transform.x-lower48MapTransform.x)<.5&&Math.abs(transform.y-lower48MapTransform.y)<.5;
    svg.on('contextmenu.map-menu',event=>{
      event.preventDefault();event.stopPropagation();
      clear.disabled=!selected;reset.disabled=atLower48View();
      menu.hidden=false;
      const left=Math.max(8,Math.min(innerWidth-menu.offsetWidth-8,event.clientX));
      const top=Math.max(8,Math.min(innerHeight-menu.offsetHeight-8,event.clientY));
      menu.style.left=`${left}px`;menu.style.top=`${top}px`;
    });
    clear.addEventListener('click',()=>{close();$('clear-selection').click();});
    reset.addEventListener('click',()=>{close();$('zoom-reset').click();});
    menu.addEventListener('contextmenu',event=>{event.preventDefault();event.stopPropagation();});
    document.addEventListener('pointerdown',event=>{if(!menu.contains(event.target))close();});
  }

  function csvCell(value) {
    return `"${String(value??'').replace(/"/g,'""')}"`;
  }
  function saveCSV(rows,filename) {
    const csv='\ufeff'+rows.map(row=>row.map(csvCell).join(',')).join('\r\n');
    const blob=new Blob([csv],{type:'text/csv;charset=utf-8'});
    if(window.webkit?.messageHandlers?.saveExport){
      const reader=new FileReader();
      reader.onload=()=>window.webkit.messageHandlers.saveExport.postMessage({filename,dataURL:reader.result,openAfterSave:'true'});
      reader.readAsDataURL(blob);
      return;
    }
    const url=URL.createObjectURL(blob),link=node('a');
    link.href=url;link.download=filename;document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  function exportSelectedCSV() {
    if(!selected&&!selectedRoute)return;
    const days=Number(metadata.period?.days)||365;
    const periodTag=metadata.period?.start&&metadata.period?.end?metadata.period.start+'-to-'+metadata.period.end:'reporting-period';
    const average=(flights,divisor)=>Number(flights/divisor).toFixed(1);
    if(selectedRoute){
      const first=selected===selectedRoute.target?selectedRoute.target:selectedRoute.source;
      const second=first===selectedRoute.source?selectedRoute.target:selectedRoute.source;
      const a=byId.get(first),b=byId.get(second);
      const key=[String(selectedRoute.source),String(selectedRoute.target)].sort().join(':');
      const carriers=carrierRoutes[key]||[];
      const carrierCounts=carriers.map(carrier=>carrier.sourceToTargetFlights+carrier.targetToSourceFlights);
      const airports=[a.iata+' – '+b.iata,a.name,b.name].join('\n');
      const airport1CityState=a.city+',\n'+(stateNames[a.state]||a.state);
      const airport2CityState=b.city+',\n'+(stateNames[b.state]||b.state);
      const carrierNames=carriers.map(carrier=>carrierDisplayName(carrier)+' ('+carrier.code+')').join('\n');
      const carrierDaily=carrierCounts.map(count=>average(count,days)).join('\n');
      const carrierWeekly=carrierCounts.map(count=>average(count,days/7)).join('\n');
      const carrierPeriodTotals=carrierCounts.map(count=>fmt.format(count)).join('\n');
      const carrierNote=carriers.length
        ? 'BTS carrier rows require at least 12 flights\nacross at least 3 active months;\ndisplayed counts include both directions.'
        : 'No qualifying carrier-level records are available for this route.';
      const headers=[
        'Airports','Airport 1 city, state','Airport 2 city, state',
        'Annual passengers (both directions)','Flights operated in period (both directions)',
        'Average flights per day (both directions)','Average flights per week (both directions)',
        'Estimated airborne time','Operating carriers',
        'Carrier average flights per day (both directions)',
        'Carrier flights in period (both directions)',
        'Carrier average flights per week (both directions)','Carrier data note'
      ];
      const row=[
        airports,airport1CityState,airport2CityState,
        fmt.format(selectedRoute.passengers),fmt.format(selectedRoute.flights),average(selectedRoute.flights,days),average(selectedRoute.flights,days/7),
        airTimeText(estimatedAirTimeMinutes(selectedRoute)),carrierNames,carrierDaily,carrierPeriodTotals,carrierWeekly,carrierNote
      ];
      const filename=a.iata+'-'+b.iata+'-route-connections ('+periodTag+').csv';
      saveCSV([headers,row],filename);
      return;
    }
    const airport=byId.get(selected);
    const connections=(adjacency.get(selected)||[]).slice().sort((a,b)=>b.flights-a.flights);
    const airportDaily=connections.reduce((total,route)=>total+route.flights,0)/days;
    const headers=[
      'Destination IATA','Destination airport name','Destination city','Destination state',
      'Average flights per day (both directions)','Annual passengers (both directions)'
    ];
    const rows=[headers];
    for(const route of connections){
      const destination=byId.get(route.source===selected?route.target:route.source);
      rows.push([
        destination.iata,destination.name,destination.city,stateNames[destination.state]||destination.state,
        average(route.flights,days),route.passengers
      ]);
    }
    const title=airport.name+' ('+airport.iata+') — '+airport.city+', '+airport.state+' · ('+connections.length+' domestic destinations) ('+average(airportDaily,1)+' flights per day both directions)';
    const safeTitle=title.replace(/[\/:]/g,' ').replace(/\s+/g,' ').trim();
    saveCSV(rows,safeTitle+'.csv');
  }

  function exportSelectedXLSX() {
    if(!selected&&!selectedRoute)return;
    const days=Number(metadata.period?.days)||365;
    const periodTag=metadata.period?.start&&metadata.period?.end?metadata.period.start+'-to-'+metadata.period.end:'reporting-period';
    const average=(flights,divisor)=>Number(flights/divisor);
    let rows=[],filename='',routeExport=Boolean(selectedRoute);
    if(selectedRoute){
      const first=selected===selectedRoute.target?selectedRoute.target:selectedRoute.source;
      const second=first===selectedRoute.source?selectedRoute.target:selectedRoute.source;
      const a=byId.get(first),b=byId.get(second);
      const key=[String(selectedRoute.source),String(selectedRoute.target)].sort().join(':');
      const carriers=carrierRoutes[key]||[];
      const carrierCounts=carriers.map(carrier=>carrier.sourceToTargetFlights+carrier.targetToSourceFlights);
      const airports=[a.name,b.name,a.iata+' – '+b.iata].join('\n');
      const carrierNames=carriers.map(carrier=>carrierDisplayName(carrier)+' ('+carrier.code+')').join('\n');
      const carrierDaily=carrierCounts.map(count=>average(count,days).toFixed(1)).join('\n');
      const carrierWeekly=carrierCounts.map(count=>average(count,days/7).toFixed(1)).join('\n');
      const carrierPeriodTotals=carrierCounts.map(count=>fmt.format(count)).join('\n');
      const carrierNote=carriers.length
        ? 'BTS carrier rows require at least 12 flights across at least 3 active months;\ndisplayed counts include both directions.'
        : 'No qualifying carrier-level records are available for this route.';
      rows=[
        ['Airports','Airport 1 city, state','Airport 2 city, state','Annual passengers\n(both directions)','Flights operated in period (both directions)','Average flights per day (both directions)','Average flights per week (both directions)','Estimated airborne time','Operating carriers','Carrier average flights per day (both directions)','Carrier flights in period (both directions)','Carrier average flights per week (both directions)','Carrier data note'],
        [airports,a.city+',\n'+(stateNames[a.state]||a.state),b.city+',\n'+(stateNames[b.state]||b.state),selectedRoute.passengers,selectedRoute.flights,average(selectedRoute.flights,days),average(selectedRoute.flights,days/7),airTimeText(estimatedAirTimeMinutes(selectedRoute)),carrierNames,carrierDaily,carrierPeriodTotals,carrierWeekly,carrierNote]
      ];
      filename=a.iata+'-'+b.iata+'-route-connections ('+periodTag+').xlsx';
    } else {
      const airport=byId.get(selected),connections=(adjacency.get(selected)||[]).slice().sort((a,b)=>b.flights-a.flights);
      const totalDaily=connections.reduce((total,route)=>total+route.flights,0)/days;
      rows=[['Destination IATA','Destination airport name','Destination city','Destination state','Average flights per day (both directions)','Annual passengers (both directions)']];
      for(const route of connections){
        const destination=byId.get(route.source===selected?route.target:route.source);
        rows.push([destination.iata,destination.name,destination.city,stateNames[destination.state]||destination.state,average(route.flights,days),route.passengers]);
      }
      const title=airport.name+' ('+airport.iata+') — '+airport.city+', '+airport.state+' · ('+connections.length+' domestic destinations) ('+totalDaily.toFixed(1)+' flights per day both directions)';
      filename=title.replace(/[\/:]/g,' ').replace(/\s+/g,' ').trim()+'.xlsx';
    }
    if(routeExport){
      rows[0][3]='Annual passengers\n(both directions)';
      rows[0][4]='Flights operated in period\n(both directions)';
      rows[0][5]='Average flights per day\n(both directions)';
      rows[0][6]='Average flights per week\n(both directions)';
      rows[0][9]='Carrier average flights per day\n(both directions)';
      rows[0][10]='Carrier flights in period\n(both directions)';
      rows[0][11]='Carrier average flights per week\n(both directions)';
    }
    const xmlEscape=value=>String(value??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
    const colName=index=>{let name='';while(index){const rem=(index-1)%26;name=String.fromCharCode(65+rem)+name;index=Math.floor((index-1)/26);}return name;};
    const sheetRows=rows.map((row,rowIndex)=>{
      const cells=row.map((value,columnIndex)=>{
        const ref=colName(columnIndex+1)+(rowIndex+1),isHeader=rowIndex===0;
        let style=isHeader?1:0;
        if(!isHeader){
          if(routeExport){
            if([3,4].includes(columnIndex))style=4;
            else if([5,6].includes(columnIndex))style=5;
            else if([9,10,11].includes(columnIndex))style=3;
            else if(columnIndex===0)style=2;
            else if([1,2,8,12].includes(columnIndex))style=6;
            else if(columnIndex===7)style=3;
          } else if(columnIndex===4)style=5;
          else if(columnIndex===5)style=4;
          else if(columnIndex===0)style=2;
          else style=6;
        }
        if(typeof value==='number'&&Number.isFinite(value))return `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
        const text=xmlEscape(value).replace(/\r\n|\r|\n/g,'&#10;');
        return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`;
      }).join('');
      const height=isNaN(rowIndex)||rowIndex===0?42:(routeExport?Math.max(72,Math.max(...row.map(value=>String(value??'').split('\n').length))*18):24);
      return `<row r="${rowIndex+1}" ht="${height}" customHeight="1">${cells}</row>`;
    }).join('');
    const widthCaps=routeExport?[53,26,26,23,31,28,30,25,27,35,30,37,50]:[18,44,26,24,36,34];
    const widths=rows[0].map((_,columnIndex)=>{
      const longest=rows.reduce((max,row)=>Math.max(max,...String(row[columnIndex]??'').split(/\r?\n/).map(line=>line.length)),0);
      return Math.min(widthCaps[columnIndex],Math.max(12,Math.ceil(longest*1.1+2)));
    });
    const cols=widths.map((width,index)=>`<col min="${index+1}" max="${index+1}" width="${width}" customWidth="1"/>`).join('');
    const lastColumn=colName(rows[0].length),lastRow=rows.length;
    const sheet=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${lastColumn}${lastRow}"/><sheetViews><sheetView workbookViewId="0" showGridLines="0" zoomScale="85" zoomScaleNormal="85"/></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>${sheetRows}</sheetData><pageMargins left="0.25" right="0.25" top="0.5" bottom="0.5" header="0.2" footer="0.2"/></worksheet>`;
    const files={
      '[Content_Types].xml':'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
      '_rels/.rels':'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      'xl/workbook.xml':'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Connections" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels':'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
      'xl/styles.xml':'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0"/><numFmt numFmtId="165" formatCode="#,##0.0"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFBFC2C2"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFAAAAAA"/></left><right style="thin"><color rgb="FFAAAAAA"/></right><top style="thin"><color rgb="FFAAAAAA"/></top><bottom style="thin"><color rgb="FFAAAAAA"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="8"><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" applyAlignment="1" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="0" borderId="1" applyAlignment="1" xfId="0"><alignment horizontal="left" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyAlignment="1" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyAlignment="1" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="165" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyAlignment="1" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyAlignment="1" xfId="0"><alignment horizontal="left" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" applyAlignment="1" xfId="0"><alignment horizontal="center" vertical="center"/></xf></cellXfs></styleSheet>',
      'xl/worksheets/sheet1.xml':sheet
    };
    const encoder=new TextEncoder(),crcTable=Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=(c&1)?(0xedb88320^(c>>>1)):(c>>>1);return c>>>0;});
    const crc32=data=>{let crc=0xffffffff;for(const byte of data)crc=crcTable[(crc^byte)&255]^(crc>>>8);return (crc^0xffffffff)>>>0;};
    const joinBytes=parts=>{const output=new Uint8Array(parts.reduce((sum,part)=>sum+part.length,0));let offset=0;for(const part of parts){output.set(part,offset);offset+=part.length;}return output;};
    const header=(values,length)=>{const bytes=new Uint8Array(length),view=new DataView(bytes.buffer);values.forEach(([offset,value,size])=>size===2?view.setUint16(offset,value,true):view.setUint32(offset,value,true));return bytes;};
    const local=[],central=[];let offset=0;
    for(const [path,content] of Object.entries(files)){
      const name=encoder.encode(path),data=encoder.encode(content),crc=crc32(data);
      const localHeader=joinBytes([header([[0,0x04034b50,4],[4,20,2],[6,0,2],[8,0,2],[10,0,2],[12,0,2],[14,crc,4],[18,data.length,4],[22,data.length,4],[26,name.length,2],[28,0,2]],30),name,data]);
      const centralHeader=joinBytes([header([[0,0x02014b50,4],[4,20,2],[6,20,2],[8,0,2],[10,0,2],[12,0,2],[14,0,2],[16,crc,4],[20,data.length,4],[24,data.length,4],[28,name.length,2],[30,0,2],[32,0,2],[34,0,2],[36,0,2],[38,0,4],[42,offset,4]],46),name]);
      local.push(localHeader);central.push(centralHeader);offset+=localHeader.length;
    }
    const centralBytes=joinBytes(central),localBytes=joinBytes(local);
    const end=header([[0,0x06054b50,4],[4,0,2],[6,0,2],[8,central.length,2],[10,central.length,2],[12,centralBytes.length,4],[16,localBytes.length,4],[20,0,2]],22);
    const blob=new Blob([localBytes,centralBytes,end],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
    if(window.webkit?.messageHandlers?.saveExport){
      const reader=new FileReader();reader.onload=()=>window.webkit.messageHandlers.saveExport.postMessage({filename,dataURL:reader.result,openAfterSave:'true'});reader.readAsDataURL(blob);return;
    }
    const url=URL.createObjectURL(blob),link=node('a');link.href=url;link.download=filename;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
  }

  function exportRaster(format,previewWindow=null,onRendered=null) {
    const ns='http://www.w3.org/2000/svg',root=document.createElementNS(ns,'svg');
    const selectedAirport=selected?byId.get(selected):null;
    const dimensions={width:1200,height:1000,scale:2},mapY=selectedAirport?92:70;
    root.setAttribute('xmlns',ns);root.setAttribute('width',String(dimensions.width));root.setAttribute('height',String(dimensions.height));root.setAttribute('viewBox',`0 0 ${dimensions.width} ${dimensions.height}`);
    const add=(tag,attrs,text)=>{const el=document.createElementNS(ns,tag);for(const [k,v]of Object.entries(attrs))el.setAttribute(k,String(v));if(text!==undefined)el.textContent=text;root.append(el);return el;};
    add('title',{},`US Flight Connection Network${selectedAirport?' — '+selectedAirport.name+' ('+selectedAirport.iata+')':''}`);
    const lower48Ids=new Set(airports.filter(a=>!['AK','HI'].includes(a.state)).map(a=>a.id));
    const includeAlaska=visibleRoutes.some(r=>['AK'].includes(byId.get(r.source)?.state)||['AK'].includes(byId.get(r.target)?.state));
    const includeHawaii=visibleRoutes.some(r=>['HI'].includes(byId.get(r.source)?.state)||['HI'].includes(byId.get(r.target)?.state));
    const includedAirportIds=new Set([...lower48Ids,...(includeAlaska?airports.filter(a=>a.state==='AK').map(a=>a.id):[]),...(includeHawaii?airports.filter(a=>a.state==='HI').map(a=>a.id):[])]);
    const exportRoutes=visibleRoutes.filter(r=>includedAirportIds.has(r.source)&&includedAirportIds.has(r.target));
    const remoteStates=includeAlaska&&includeHawaii?'Alaska and Hawaii are shown because the displayed routes serve them.':includeAlaska?'Alaska is shown because the displayed routes serve it.':includeHawaii?'Hawaii is shown because the displayed routes serve it.':'Alaska and Hawaii are omitted when no displayed routes serve them.';
    add('desc',{},`Reporting period: ${metadata.period?.label||'Unavailable'}. ${metadata.status==='demo'?'SYNTHETIC TEST DATA. ':''}Sources: BTS T-100 Domestic Segment All Carriers; OurAirports; US Atlas. The map shows the contiguous 48 states. ${remoteStates} Curves are schematic. PNG and WebP use transparency; JPEG uses a dark background.`);
    add('style',{},`.state{fill:#3c4145;stroke:#596166;stroke-width:.8;vector-effect:non-scaling-stroke}.route{fill:none;stroke:#f0c84a;stroke-opacity:.2;vector-effect:non-scaling-stroke}.airport .dot{fill:#f0c84a;fill-opacity:.8;stroke:#ffe58a;stroke-opacity:.8;stroke-width:.8;vector-effect:non-scaling-stroke}.airport.selected .dot{fill:#db6c28;fill-opacity:1}.selection-ring{fill:none;stroke:#db6c28;stroke-width:1;vector-effect:non-scaling-stroke}.airport-label{font-family:Arial,sans-serif;font-weight:600;fill:#f4f7f9;paint-order:stroke;stroke:#202426;stroke-width:3;stroke-linejoin:round;opacity:.7}.airport-label.selected{fill:#ffb06e}.region-label{font:12px Arial,sans-serif;letter-spacing:2px;fill:#8c9ba5}`);
    add('text',{x:600,y:28,'text-anchor':'middle','font-family':'Arial,sans-serif','font-size':21,'font-weight':600,fill:'#77838a'},'US Flight Connection Network');
    if(selectedAirport)add('text',{x:600,y:57,'text-anchor':'middle','font-family':'Arial,sans-serif','font-size':24,'font-weight':600,fill:'#77838a'},`${selectedAirport.name} (${selectedAirport.iata})`);
    add('text',{x:600,y:selectedAirport?80:57,'text-anchor':'middle','font-family':'Arial,sans-serif','font-size':13,fill:'#667681'},`${metadata.status==='demo'?'SYNTHETIC TEST DATA — ':''}${metadata.period?.label||'Statistics unavailable'} · ${exportRoutes.length} domestic connections`);
    const map=$('network-map').cloneNode(true);map.setAttribute('x','0');map.setAttribute('y',String(mapY));map.setAttribute('width','1200');map.removeAttribute('height');map.removeAttribute('id');map.removeAttribute('tabindex');map.querySelectorAll('.route-hit,.hit,.map-background,.region-label').forEach(n=>n.remove());if(!includeAlaska)map.querySelectorAll('.state[data-state="02"],.airport[data-state="AK"],.airport-label[data-state="AK"]').forEach(n=>n.remove());if(!includeHawaii)map.querySelectorAll('.state[data-state="15"],.airport[data-state="HI"],.airport-label[data-state="HI"]').forEach(n=>n.remove());map.querySelectorAll('.routes > g').forEach(group=>{if(!includedAirportIds.has(group.dataset.source)||!includedAirportIds.has(group.dataset.target))group.remove();});map.querySelectorAll('[tabindex]').forEach(n=>n.removeAttribute('tabindex'));map.querySelectorAll('.airport-label').forEach(label=>{const fontSize=label.style.fontSize||'13px',strokeWidth=label.style.strokeWidth||'3px';label.removeAttribute('class');label.removeAttribute('style');label.setAttribute('font-family','Arial, sans-serif');label.setAttribute('font-weight','600');label.setAttribute('font-size',fontSize);label.setAttribute('fill','#f4f7f9');label.setAttribute('fill-opacity','0.7');label.setAttribute('stroke','#202426');label.setAttribute('stroke-opacity','0.7');label.setAttribute('stroke-width',strokeWidth);label.setAttribute('paint-order','stroke');label.setAttribute('stroke-linejoin','round')});root.append(map);
    root.style.cssText='position:fixed;left:-10000px;top:0;visibility:hidden;overflow:visible';document.body.append(root);
    const local=map.querySelector('.map-viewport').getBBox(),corners=[[local.x,local.y],[local.x+local.width,local.y],[local.x,local.y+local.height],[local.x+local.width,local.y+local.height]].map(point=>transform.apply(point));
    const xs=corners.map(point=>point[0]),ys=corners.map(point=>point[1]),padX=Math.max(12,(Math.max(...xs)-Math.min(...xs))*.015),padY=Math.max(12,(Math.max(...ys)-Math.min(...ys))*.015);
    const x=Math.min(...xs)-padX,y=Math.min(...ys)-padY,width=Math.max(...xs)-Math.min(...xs)+padX*2,exportBottomPadding=transform.k*36,height=Math.max(...ys)-Math.min(...ys)+padY*2+exportBottomPadding;
    const mapHeight=dimensions.width*height/width;
    map.setAttribute('height',String(mapHeight));map.setAttribute('viewBox',`${x} ${y} ${width} ${height}`);
    dimensions.height=Math.ceil(mapY+mapHeight+14);root.setAttribute('height',String(dimensions.height));root.setAttribute('viewBox',`0 0 ${dimensions.width} ${dimensions.height}`);root.removeAttribute('style');root.remove();
    const svgUrl=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(root)],{type:'image/svg+xml;charset=utf-8'}));
    const image=new Image();
    image.onerror=()=>{URL.revokeObjectURL(svgUrl);const message='The map preview could not be rendered. Please try again.';if(onRendered)onRendered(null,null,new Error(message));if(previewWindow&&!previewWindow.closed)previewWindow.document.body.textContent=message;notice('The image export could not be rendered. Please try again or choose another format.');};
    image.onload=()=>{
      const canvas=document.createElement('canvas');canvas.width=dimensions.width*dimensions.scale;canvas.height=dimensions.height*dimensions.scale;
      const context=canvas.getContext('2d');
      if(format==='jpeg'){context.fillStyle='#202426';context.fillRect(0,0,canvas.width,canvas.height);}
      context.drawImage(image,0,0,canvas.width,canvas.height);URL.revokeObjectURL(svgUrl);
      const settings={jpeg:{mime:'image/jpeg',extension:'jpg',quality:.94},png:{mime:'image/png',extension:'png'},webp:{mime:'image/webp',extension:'webp',quality:.94}}[format];
      canvas.toBlob(blob=>{
        if(!blob||blob.type!==settings.mime){const error=new Error(`${format.toUpperCase()} export is unavailable in this browser. Try another format.`);if(onRendered)onRendered(null,null,error);if(previewWindow&&!previewWindow.closed)previewWindow.document.body.textContent='PNG preview is unavailable in this browser.';notice(error.message);return;}
        const url=URL.createObjectURL(blob);
        if(onRendered){onRendered(url,dimensions);return;}
        if(format==='png'&&previewWindow&&!previewWindow.closed){previewWindow.location.replace(url);setTimeout(()=>URL.revokeObjectURL(url),60000);return;}
        const a=node('a');a.href=url;const airport=selected?byId.get(selected):null;
         const fileLabel=airport?`${airport.city} Airport Non-Stop Connections`:'US Flight Connections';
         const safeFileLabel=fileLabel.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^A-Za-z0-9 -]/g,' ').replace(/\s+/g,' ').trim();
         a.download=`${safeFileLabel}.${settings.extension}`;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
      },settings.mime,settings.quality);
    };
    image.src=svgUrl;
  }

  document.querySelector('.dialog-close').onclick=()=>$('about-dialog').close();
  $('about-dialog').addEventListener('click',event=>{if(event.target===$('about-dialog')){const r=event.target.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)event.target.close();}});

  function bindFooterDialog(dialog) {
    dialog.querySelector('[data-footer-close]').onclick=()=>dialog.close();
    dialog.addEventListener('click',event=>{if(event.target===dialog){const rect=dialog.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)dialog.close();}});
  }
  ['footer-share-dialog','footer-embed-dialog','footer-export-dialog'].forEach(id=>bindFooterDialog($(id)));
  const shareUrl=()=>location.href;
  const embedSnippet=()=>{const src=location.origin+location.pathname;return '<iframe src="'+src+'" title="US Flight Connection Network" loading="lazy" style="width:100%;height:640px;border:0"></iframe>';};
  const copyFooterText=async(value,status)=>{
    try{await navigator.clipboard.writeText(value);status.textContent='Copied to clipboard.';}
    catch{const field=document.createElement('textarea');field.value=value;field.setAttribute('readonly','');field.style.position='fixed';field.style.left='-9999px';document.body.append(field);field.select();const copied=document.execCommand('copy');field.remove();status.textContent=copied?'Copied to clipboard.':'Copy was unavailable. Select and copy the text manually.';}
  };
  $('footer-share-button').onclick=()=>{$('footer-share-url').value=shareUrl();$('footer-share-status').textContent='';$('footer-share-dialog').showModal();};
  $('footer-copy-share').onclick=()=>copyFooterText($('footer-share-url').value,$('footer-share-status'));
  $('footer-embed-button').onclick=()=>{$('footer-embed-code').value=embedSnippet();$('footer-embed-status').textContent='';$('footer-embed-dialog').showModal();};
  $('footer-copy-embed').onclick=()=>copyFooterText($('footer-embed-code').value,$('footer-embed-status'));
  $('footer-about-button').onclick=()=>$('about-dialog').showModal();
  const footerExportDialog=$('footer-export-dialog'),footerExportPreview=$('footer-export-preview'),footerExportStatus=$('footer-export-status');
  let footerPreviewUrl=null;
  footerExportDialog.addEventListener('close',()=>{if(footerPreviewUrl){URL.revokeObjectURL(footerPreviewUrl);footerPreviewUrl=null;}footerExportPreview.removeAttribute('src');});
  $('footer-export-button').onclick=()=>{
    footerExportDialog.showModal();footerExportStatus.textContent='Preparing an export preview…';footerExportPreview.removeAttribute('src');
    if(footerPreviewUrl){URL.revokeObjectURL(footerPreviewUrl);footerPreviewUrl=null;}
    exportRaster('png',null,(url,dimensions,error)=>{
      if(error){footerExportStatus.textContent=error.message;return;}
      if(!footerExportDialog.open){URL.revokeObjectURL(url);return;}
      footerPreviewUrl=url;footerExportPreview.src=url;footerExportPreview.dataset.width=dimensions.width;footerExportPreview.dataset.height=dimensions.height;footerExportStatus.textContent='Choose a format to download the map.';
    });
  };
  footerExportDialog.querySelectorAll('[data-footer-export-format]').forEach(button=>button.onclick=()=>{const format=button.dataset.footerExportFormat;footerExportDialog.close();if(format==='csv'){exportSelectedCSV();return;}if(format==='xlsx'){exportSelectedXLSX();return;}exportRaster(format);});
  init();
})();
