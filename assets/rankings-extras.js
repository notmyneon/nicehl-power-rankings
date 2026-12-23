const NiceHLExtras = (function extras(){
  const $=id=>document.getElementById(id);
  const colors=['#ffd166','#65dbef','#ff83a3','#a8e890','#c7a2ff','#ffae73','#6fe2c1','#7db4ff','#f4f0a0','#f38eff','#d3d7df','#f88271','#b6e1ff','#dde68a','#e1b69d','#94b7a0'];
  let seasonKey="",contextKey="",analysisNow=null,choiceState=new Map(),chartSelections={elo:new Set(),prob:new Set()},mode="elo",selectedScenarioWeek=null,probCache=new Map(),historyRun=0;
  function teamList(){return (fantraxSeasonData?.teams||[]).map(t=>String(t.name)).sort((a,b)=>a.localeCompare(b))}
  function completedThrough(period){return getSortedSeasonWeeks().filter(w=>Number(w.scoringPeriod)<=period && fantraxWeekHasCompleteScores(w))}
  function empty(message){return `<div class="analysis-empty">${escapeHtml(message)}</div>`}
  function lastFive(period){
    const gamesByTeam=new Map(teamList().map(name=>[name,[]]));
    completedThrough(period).forEach(w=>{
      const entries=getWeeklyScoreEntries(w), ranks=calculateScoreRanks(entries), n=entries.length;
      w.matchups.forEach(m=>{
        const a=m.away.name,b=m.home.name,as=Number(m.away.score),bs=Number(m.home.score),ar=ranks.get(a),br=ranks.get(b);
        if(!gamesByTeam.has(a)||!gamesByTeam.has(b)||!Number.isFinite(ar)||!Number.isFinite(br))return;
        let ac=n-ar,bc=n-br;
        if(as>bs){ac+=n+1-br;bc-=ar}else if(bs>as){bc+=n+1-ar;ac-=br}
        gamesByTeam.get(a).push({change:ac,result:as>bs?'W':as<bs?'L':'T',period:Number(w.scoringPeriod)});
        gamesByTeam.get(b).push({change:bc,result:bs>as?'W':bs<as?'L':'T',period:Number(w.scoringPeriod)});
      });
    });
    return [...gamesByTeam].map(([name,all])=>{
      const games=all.slice(-5), wins=games.filter(g=>g.result==='W').length,losses=games.filter(g=>g.result==='L').length,ties=games.length-wins-losses;
      return {name,games:games.length,wins,losses,ties,elo:1000+games.reduce((sum,g)=>sum+g.change,0),first:games[0]?.period,last:games.at(-1)?.period};
    }).sort((a,b)=>b.elo-a.elo||a.name.localeCompare(b.name));
  }
  function snapshot(period){
    const names=teamList();
    const stats=new Map(names.map(name=>[name,{name,wins:0,losses:0,ties:0}]));
    completedThrough(period).forEach(w=>w.matchups.forEach(m=>{
      const a=stats.get(m.away?.name),b=stats.get(m.home?.name),as=Number(m.away?.score),bs=Number(m.home?.score);
      if(!a||!b||!Number.isFinite(as)||!Number.isFinite(bs))return;
      if(as>bs){a.wins++;b.losses++}else if(bs>as){b.wins++;a.losses++}else{a.ties++;b.ties++}
    }));
    const index=state.weeks.findIndex(label=>fullWeekLabel(label)===`Week ${period}`);
    const stateMap=new Map(state.teams.map(t=>[t.name,t]));
    const ratings=new Map(names.map(name=>[name,index<0?1000:getValueForWeek(stateMap.get(name)||{elo:[1000]},index)]));
    return {stats,ratings,remaining:getSortedSeasonWeeks().filter(w=>Number(w.scoringPeriod)>period)};
  }
  function pickKey(w,m){return JSON.stringify([Number(w.scoringPeriod),String(m.away?.name),String(m.home?.name)])}
  function scenario(period,picks,baseline){
    if(!picks.size && baseline)return baseline;
    const {stats,ratings,remaining}=snapshot(period);
    const unpicked=remaining.map(w=>({...w,matchups:w.matchups.filter(m=>{
      const picked=picks.get(pickKey(w,m)),a=stats.get(m.away?.name),b=stats.get(m.home?.name);
      if(!a||!b||(picked!=='away'&&picked!=='home'))return true;
      if(picked==='away'){a.wins++;b.losses++}else{b.wins++;a.losses++}
      return false;
    })}));
    return calculatePlayoffProbabilities(stats,unpicked,ratings,period);
  }
  function renderLastFive(period){
    const data=lastFive(period), played=Math.max(0,...data.map(t=>t.games));
    $('lastFiveCaption').textContent=played?`Through Week ${period} · ${played===5?'Last 5 completed games':'First '+played+' completed games'} · Starting ELO 1000`:`Week ${period} · No completed games`;
    $('lastFiveRows').innerHTML=played?renderAnalysisRows(data.map((t,i)=>({...t,rank:i+1})),t=>`<div class="analysis-row ${t.rank===1?'playoff-position':''}"><div class="analysis-position">${t.rank}</div><div class="analysis-team"><strong title="${escapeAttribute(t.name)}">${escapeHtml(t.name)}</strong><small>${recordText(t)} · ${t.games} GP</small></div><div class="analysis-value"><span>5-GAME ELO</span><strong>${formatRating(t.elo)}</strong></div></div>`):empty('Complete a game to calculate recent form.');
  }
  function renderGame(analysis){
    const list=(analysis.gameLeverage||[]).filter(g=>Number.isFinite(g.impact));
    const best=list.slice().sort((a,b)=>b.impact-a.impact||Math.abs(a.awayProbability-.5)-Math.abs(b.awayProbability-.5)||a.awayName.localeCompare(b.awayName))[0];
    $('gameWeekCaption').textContent=analysis.nextWeekPeriod===null?'Regular season complete':`Week ${analysis.nextWeekPeriod} · ${String(analysis.nextWeekDateRange||'').replace(/[()]/g,'')}`;
    if(!best){$('gameWeekBody').innerHTML=empty('No upcoming regular-season matchup.');return}
    const matchup=analysis.nextWeekMatchups.find(m=>m.awayName===best.awayName&&m.homeName===best.homeName);
    const side=(name,record,elo,win,lose,p)=>`<div class="pr-feature-team"><strong>${escapeHtml(name)}</strong><span>${escapeHtml(record||'0-0')} · ELO ${formatRating(elo)}</span><b>${formatPercent(p)}</b><small>Win probability</small><div class="pr-leverage"><span>Playoff odds if win <strong>${formatPercent(win)}</strong></span><span>Playoff odds if loss <strong>${formatPercent(lose)}</strong></span></div></div>`;
    $('gameWeekBody').innerHTML=`<div class="pr-game-feature">${side(best.awayName,matchup?.awayRecord,matchup?.awayElo,best.awayIfWin,best.awayIfLoss,best.awayProbability)}<div class="pr-game-vs">VS</div>${side(best.homeName,matchup?.homeRecord,matchup?.homeElo,best.homeIfWin,best.homeIfLoss,1-best.awayProbability)}</div><div class="pr-extra-note">Combined playoff-odds swing: <strong>${(best.impact*100).toFixed(1)} percentage points</strong>. Selected from the next week's matchups using the existing playoff model (20,000 simulations).</div>`;
  }
  function colorFor(name){const i=teamList().indexOf(name);return colors[(i<0?0:i)%colors.length]}
  function chartSeries(kind,period){
    const names=[...chartSelections[kind]].filter(n=>teamList().includes(n));
    const points=state.weeks.map((label,i)=>({period:Number(String(label).match(/\d+/)?.[0]||0),i})).filter(p=>p.period<=period);
    return names.map(name=>{
      const t=state.teams.find(x=>x.name===name);
      return {name,color:colorFor(name),points:points.map(p=>{
        let value=null;
        if(kind==='prob')value=probCache.get(p.period)?.find(x=>x.name===name)?.playoffProbability;
        else if(t)value=mode==='rank'?buildRankData(p.i).find(x=>x.name===name)?.rank:getValueForWeek(t,p.i);
        return {period:p.period,value};
      }).filter(p=>Number.isFinite(p.value))};
    });
  }
  function chartSvg(series,period,kind,rankMode=false){
    const all=series.flatMap(s=>s.points.map(p=>p.value));
    if(!all.length)return empty(series.length?'Calculating history…':'Select one or more teams.');
    const isProb=kind==='prob',isRank=!isProb&&rankMode;
    const W=960,H=350,left=60,right=24,top=22,bottom=45;
    const pw=W-left-right,ph=H-top-bottom;
    const lo=isProb?0:isRank?1:Math.floor((Math.min(...all)-10)/25)*25;
    const hi=isProb?1:isRank?Math.max(2,teamList().length):Math.max(lo+50,Math.ceil((Math.max(...all)+10)/25)*25);
    const x=p=>left+pw*p/Math.max(1,period);
    const y=v=>top+ph*(isRank?(v-lo)/(hi-lo):(hi-v)/(hi-lo));
    const ticks=isProb?[0,.25,.5,.75,1]:isRank?[1,4,8,12,hi].filter((v,i,a)=>v<=hi&&a.indexOf(v)===i):Array.from({length:5},(_,i)=>lo+(hi-lo)*i/4);
    const label=v=>isProb?`${Math.round(v*100)}%`:isRank?`#${Math.round(v)}`:String(Math.round(v));
    const axis=ticks.map(v=>`<line x1="${left}" y1="${y(v)}" x2="${W-right}" y2="${y(v)}" stroke="#46434a" stroke-width="1"/><text x="${left-10}" y="${y(v)+4}" text-anchor="end" fill="#d5d5da" font-size="13">${label(v)}</text>`).join('');
    const step=period>16?2:1, xs=Array.from({length:period+1},(_,i)=>i).filter(i=>i%step===0||i===period);
    const labels=xs.map(i=>`<text x="${x(i)}" y="${H-18}" fill="#c7c6cc" font-size="13" text-anchor="middle">W${i}</text>`).join('');
    const paths=series.map(s=>{
      const line=s.points.map((p,i)=>`${i?'L':'M'}${x(p.period).toFixed(2)},${y(p.value).toFixed(2)}`).join(' ');
      const dots=s.points.map(p=>`<circle cx="${x(p.period)}" cy="${y(p.value)}" r="3.2" fill="${s.color}" stroke="#151218" stroke-width="1"><title>${escapeHtml(s.name)} · Week ${p.period}: ${isProb?formatPercent(p.value):isRank?'#'+p.value:formatRating(p.value)}</title></circle>`).join('');
      return `<path d="${line}" fill="none" stroke="${s.color}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>${dots}`;
    }).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" class="pr-history-svg" role="img" aria-label="${isProb?'Weekly playoff probability':isRank?'Weekly ranking':'Weekly ELO'} history"><rect x="${left}" y="${top}" width="${pw}" height="${ph}" rx="5" fill="#17141a"/>${axis}${labels}${paths}</svg>`;
  }
  function renderGraph(kind,period){
    const series=chartSeries(kind,period);
    $('prChart-'+kind).innerHTML=chartSvg(series,period,kind,mode==='rank');
    $('prLegend-'+kind).innerHTML=series.map(s=>{
      const last=s.points.at(-1); const value=last?(kind==='prob'?formatPercent(last.value):mode==='rank'?'#'+last.value:formatRating(last.value)):'—';
      return `<span class="pr-legend-item"><i style="background:${s.color}"></i>${escapeHtml(s.name)} <b>${value}</b></span>`;
    }).join('');
  }
  function renderTeamChoices(kind){
    const root=$('prTeams-'+kind), selected=chartSelections[kind];
    root.innerHTML=teamList().map(n=>`<label class="pr-team-choice"><input type="checkbox" value="${escapeAttribute(n)}" ${selected.has(n)?'checked':''}><i style="background:${colorFor(n)}"></i>${escapeHtml(n)}</label>`).join('');
    root.onchange=e=>{
      if(e.target.type!=='checkbox')return;
      if(e.target.checked)selected.add(e.target.value);else selected.delete(e.target.value);
      renderGraph(kind,analysisNow.currentPeriod);
    };
  }
  function selectChartTeams(kind,all){
    chartSelections[kind]=new Set(all?teamList():[]);
    renderTeamChoices(kind);renderGraph(kind,analysisNow.currentPeriod);
  }
  function computeHistory(period,final){
    const run=++historyRun;
    probCache.set(period,final);
    const periods=state.weeks.map(label=>Number(String(label).match(/\d+/)?.[0]||0)).filter(p=>p<=period);
    const pending=periods.filter(p=>!probCache.has(p));
    const status=$('prProbStatus'),copy=$('prProbCopy');
    function step(){
      if(run!==historyRun)return;
      const next=pending.shift();
      if(next===undefined){
        status.textContent=`Week 0–${period} · 20,000 simulations per week · historical ELO and results only`;
        copy.disabled=false;renderGraph('prob',period);return;
      }
      const {stats,ratings,remaining}=snapshot(next);
      probCache.set(next,calculatePlayoffProbabilities(stats,remaining,ratings,next));
      status.textContent=`Calculating history · ${periods.filter(p=>probCache.has(p)).length} of ${periods.length} weeks`;
      renderGraph('prob',period);
      setTimeout(step,0);
    }
    copy.disabled=!!pending.length; renderGraph('prob',period);
    if(pending.length){status.textContent='Calculating historical probabilities…';setTimeout(step,0)}else step();
  }
  function renderScenarioGames(){
    const root=$('prScenarioGames'),period=analysisNow.currentPeriod;
    const w=getSortedSeasonWeeks().find(w=>Number(w.scoringPeriod)===Number(selectedScenarioWeek)&&Number(w.scoringPeriod)>period);
    root.innerHTML=w?w.matchups.map((m,i)=>{
      const key=pickKey(w,m),value=choiceState.get(key)||'';
      const option=(v,label)=>`<option value="${v}" ${value===v?'selected':''}>${escapeHtml(label)}</option>`;
      return `<label class="pr-scenario-game"><span>${escapeHtml(m.away.name)} vs ${escapeHtml(m.home.name)}</span><select data-pick-index="${i}" aria-label="Winner: ${escapeAttribute(m.away.name)} vs ${escapeAttribute(m.home.name)}">${option('','Unpicked · use ELO')}${option('away',m.away.name+' wins')}${option('home',m.home.name+' wins')}</select></label>`;
    }).join(''):empty('No remaining regular-season games.');
    root.onchange=e=>{
      const index=Number(e.target.dataset.pickIndex);if(!w||!Number.isInteger(index)||!w.matchups[index])return;
      const key=pickKey(w,w.matchups[index]);if(e.target.value)choiceState.set(key,e.target.value);else choiceState.delete(key);
      $('prScenarioStatus').textContent=`${choiceState.size} outcome${choiceState.size===1?'':'s'} selected · Run scenario to update projections.`;
    };
  }
  function renderScenarioResults(result,baseline,n){
    const base=new Map(baseline.map(t=>[t.name,t]));
    const rows=result.slice().sort((a,b)=>b.averageFinalWins-a.averageFinalWins||a.averageFinish-b.averageFinish||a.name.localeCompare(b.name));
    $('prScenarioCaption').textContent=`Through Week ${analysisNow.currentPeriod} · ${n} forced outcome${n===1?'':'s'} · 20,000 simulations`;
    const pickSummary=n?[...choiceState.entries()].map(([key,pick])=>{const [week,away,home]=JSON.parse(key);return `W${week}: ${escapeHtml(pick==='away'?away:home)} wins`}).join(' · '):'';
    $('prScenarioResults').innerHTML=`${pickSummary?`<p class="pr-extra-note"><strong>Scenario:</strong> ${pickSummary}</p>`:''}<div class="pr-scenario-table-wrap"><table class="pr-scenario-table"><thead><tr><th>Team</th><th>Projected wins*</th><th>Playoff odds</th><th>Change</th></tr></thead><tbody>${rows.map((t,i)=>{
      const change=(t.playoffProbability-(base.get(t.name)?.playoffProbability??0))*100;
      const signed=(Math.abs(change)<.05?'0.0':(change>0?'+':'')+change.toFixed(1))+' pp';
      return `<tr><td>${i+1}. ${escapeHtml(t.name)}</td><td>${t.averageFinalWins.toFixed(1)}</td><td>${formatPercent(t.playoffProbability)}</td><td class="${change>.05?'positive':change<-.05?'negative':''}">${signed}</td></tr>`;
    }).join('')}</tbody></table></div><p class="pr-extra-note">*Win equivalents include half a win per completed tie. Unpicked games use current ELO; ratings stay fixed and standings ties use the site's existing ELO tiebreak model. Hypothetical only.</p>`;
  }
  function runScenario(){
    if(!analysisNow)return;
    const n=choiceState.size;
    const outcome=scenario(analysisNow.currentPeriod,choiceState,analysisNow.playoffProbabilities);
    renderScenarioResults(outcome,analysisNow.playoffProbabilities,n);
    $('prScenarioStatus').textContent=n?`${n} hypothetical outcome${n===1?'':'s'} applied.`:'Showing unmodified baseline.';
  }
  function setupScenario(analysis,reset){
    const remaining=getSortedSeasonWeeks().filter(w=>Number(w.scoringPeriod)>analysis.currentPeriod);
    if(reset||!remaining.some(w=>Number(w.scoringPeriod)===Number(selectedScenarioWeek)))selectedScenarioWeek=remaining[0]?.scoringPeriod??null;
    const week=$('prScenarioWeek');week.innerHTML=remaining.map(w=>`<option value="${Number(w.scoringPeriod)}" ${Number(w.scoringPeriod)===Number(selectedScenarioWeek)?'selected':''}>Week ${Number(w.scoringPeriod)}</option>`).join('');
    week.disabled=!remaining.length; $('prScenarioRun').disabled=!remaining.length;$('prScenarioReset').disabled=!remaining.length;
    week.onchange=()=>{selectedScenarioWeek=Number(week.value);renderScenarioGames()};
    $('prScenarioRun').onclick=runScenario;
    $('prScenarioReset').onclick=()=>{choiceState.clear();renderScenarioGames();runScenario()};
    renderScenarioGames();if(reset)runScenario();
  }
  function render(analysis){
    if(!$('lastFiveRows'))return;
    if(!analysis||!fantraxSeasonData){
      historyRun++;analysisNow=null;contextKey="";seasonKey="";probCache.clear();
      ['lastFiveRows','gameWeekBody','prChart-elo','prChart-prob','prScenarioGames','prScenarioResults'].forEach(id=>$(id).innerHTML=empty('Loading Fantrax season data…'));
      ['lastFiveCaption','gameWeekCaption','prProbStatus','prEloStatus','prScenarioCaption','prScenarioStatus','prLegend-elo','prLegend-prob','prTeams-elo','prTeams-prob'].forEach(id=>$(id).innerHTML='');
      return;
    }
    const period=analysis.currentPeriod, names=teamList(), scheduleKey=JSON.stringify(getSortedSeasonWeeks().map(w=>[w.scoringPeriod,w.matchups.map(m=>[m.away?.name,m.home?.name,fantraxWeekHasCompleteScores(w)?m.away?.score:null,fantraxWeekHasCompleteScores(w)?m.home?.score:null])]));
    const dataKey=JSON.stringify([selectedSeasonId,scheduleKey,state.teams.map(t=>[t.name,t.elo])]);
    const currentKey=dataKey+'|'+period;
    const changed=currentKey!==contextKey;
    if(seasonKey!==dataKey){probCache.clear();seasonKey=dataKey}
    const newSelectionSeason=chartSelections.elo.size===0&&chartSelections.prob.size===0&&contextKey==="";
    if(newSelectionSeason||!contextKey||!contextKey.startsWith(JSON.stringify([selectedSeasonId]).slice(0,-1))){
      const defaultNames=buildRankData(state.currentWeek).slice(0,4).map(t=>t.name);
      chartSelections={elo:new Set(defaultNames),prob:new Set(defaultNames)};
    }else for(const key of ['elo','prob']) chartSelections[key]=new Set([...chartSelections[key]].filter(n=>names.includes(n)));
    if(changed){choiceState.clear();contextKey=currentKey}
    analysisNow=analysis;
    renderLastFive(period);renderGame(analysis);
    $('prEloStatus').textContent=`Week 0–${period} · ${mode==='rank'?'League rank':'Season ELO'} after each completed week`;
    $('prEloMode').value=mode;
    $('prEloMode').onchange=()=>{mode=$('prEloMode').value;$('prEloStatus').textContent=`Week 0–${analysisNow.currentPeriod} · ${mode==='rank'?'League rank':'Season ELO'} after each completed week`;renderGraph('elo',analysisNow.currentPeriod)};
    for(const kind of ['elo','prob']){
      renderTeamChoices(kind);
      $('prAll-'+kind).onclick=()=>selectChartTeams(kind,true);
      $('prNone-'+kind).onclick=()=>selectChartTeams(kind,false);
    }
    renderGraph('elo',period);
    computeHistory(period,analysis.playoffProbabilities);
    setupScenario(analysis,changed);
  }
  return {render,lastFive,snapshot,scenario,chartSvg};
})();
