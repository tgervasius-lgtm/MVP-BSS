(function registerWebAttendance(root){
  'use strict';

  const {api,apiState}=root.BSSCore;
  const path='/me/web-attendance';
  const attemptStorage='bss-web-attendance-attempt';
  const actions={
    check_in:{button:'Evidentiraj dolazak',label:'Dolazak',genitive:'dolaska',object:'dolazak'},
    check_out:{button:'Evidentiraj odlazak',label:'Odlazak',genitive:'odlaska',object:'odlazak'}
  };
  let viewHooks,cardContext,account=null,status=null,pending=null,proof=null,notice='',busy=null;

  function capability(session){
    return session?.user?.role==='worker'?session.organization?.webAttendanceBinding||null:null;
  }

  function storeAttempt(value){
    pending=value;
    // Keep only an opaque retry key in this tab across reloads. All evidence is read from the signed-in server.
    try{
      if(value)root.sessionStorage.setItem(attemptStorage,value.key);
      else root.sessionStorage.removeItem(attemptStorage);
    }catch{/* The current document still retains the key. */}
  }

  function restoreAttempt(){
    try{
      const key=root.sessionStorage.getItem(attemptStorage);
      if(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(key||''))pending={key,restored:true};
    }catch{/* Session storage is optional. */}
  }

  function bind(session){
    const key=capability(session);
    if(key!==account){
      if(account||!key)storeAttempt(null);
      else restoreAttempt();
      account=key;status=null;proof=null;notice='';busy=null;cardContext=null;
    }
    return key;
  }

  async function hydrate(session){
    const key=bind(session);
    if(!key)return;
    try{
      const restored=pending?.restored?pending:null;
      const latest=await api.get(path,restored?{requestKey:restored.key}:undefined);
      if(key!==account)return;
      if(latest.enabled&&latest.binding!==key){
        status=null;notice='Prijavljeni radnik se promijenio. Ponovno otvorite prikaz.';
      }else{
        status=latest;
        if(restored&&pending===restored)resolveReadback(latest);
      }
    }catch(error){
      if(key!==account)return;
      status=null;
      if(!notice)notice=error?.status===409?error.message:'Trenutno nije moguće provjeriti web evidenciju.';
    }
  }

  function history(records){
    return records.flatMap(record=>(record.provenance?.eventTimeInterpretations||[]).map(event=>({
      eventId:event.sourceEventId,eventType:event.eventType,instant:event.utcInstant,workDate:record.date,
      date:event.localTimestamp.slice(0,10),time:event.localTimestamp.slice(11,16)
    })));
  }

  function proofEvent(events,timezone){
    if(!proof)return null;
    const saved=proof.receipt;
    return events.find(event=>event.eventId===saved.eventId)||{
      eventType:saved.eventType,instant:saved.recordedAt,workDate:saved.workDate,
      date:apiState.localDate(saved.recordedAt,timezone),time:apiState.localTime(saved.recordedAt,timezone)
    };
  }

  function dateLabel(iso){
    return iso.split('-').reverse().map(Number).join('. ')+'.';
  }

  function eventLabel(event,today,full=false){
    const label=actions[event.eventType].label;
    const stamp=event.date===today&&event.date===event.workDate?`u ${event.time}`:`${dateLabel(event.date)} u ${event.time}`;
    return full?`${label} je evidentiran ${stamp}.`:`${label} · ${stamp}`;
  }

  function remainingTime(shift,workDate,timezone){
    if(!shift||!status?.checkIn||status.checkOut)return null;
    const endDate=shift.end<=shift.start
      ?new Date(Date.parse(`${workDate}T00:00:00Z`)+86_400_000).toISOString().slice(0,10):workDate;
    try{
      return Math.max(0,Math.ceil((Date.parse(apiState.zonedDateTimeToIso(endDate,shift.end,timezone))-Date.now())/60_000));
    }catch{return null;}
  }

  function offline(){return root.navigator.onLine===false;}

  function message(confirmed,today){
    const name=actions[pending?.eventType]?.genitive||'zapisa';
    if(busy==='send')return `Čeka se potvrda ${name}.`;
    if(busy==='verify')return pending?'Provjerava se isti pokušaj.':'Osvježava se status smjene.';
    if(pending)return `Potvrda ${name} još se čeka.${offline()?' Veza je prekinuta.':''}`;
    if(offline()&&status?.nextAction){
      return `Bez internetske veze. Poveži se s internetom da evidentiraš ${actions[status.nextAction].object}.`;
    }
    if(notice)return notice;
    if(confirmed)return `${proof.recovered?'Potvrđeno. ':''}${eventLabel(confirmed,today,true)}`;
    return status?.locked?'Mjesec je zaključan.':'';
  }

  function beforePlan(shift,workDate,timezone){
    if(!shift)return false;
    const now=new Date();
    const local=`${apiState.localDate(now,timezone)}T${apiState.localTime(now,timezone)}`;
    return local<`${workDate}T${shift.start}`;
  }

  function completedPreviousShift(shift,timezone){
    const ended=proof?.receipt;
    return ended?.eventType==='check_out'&&status?.enabled&&!status.checkIn&&!status.locked
      &&ended.workDate<status.workDate&&beforePlan(shift,status.workDate,timezone)?ended.workDate:null;
  }

  function shiftState(shift,workDate,timezone,completed){
    if(!status?.enabled)return 'Status smjene nije dostupan';
    if(status.locked)return 'Mjesec je zaključan';
    if(completed||status.checkOut)return 'Smjena završena';
    if(status.checkIn)return 'Smjena u tijeku';
    if(status.nextAction==='check_in')return beforePlan(shift,workDate,timezone)?'Prije smjene':'Čeka se dolazak';
    return 'Evidentiranje trenutačno nije dostupno';
  }

  function cardParts({shift,records,today,escapeHtml,formatMinutes}){
    const timezone=status?.timezone||viewHooks.session().organization.timezone;
    const completed=completedPreviousShift(shift,timezone);
    const workDate=completed||status?.workDate||today;
    const events=history(records);
    const confirmed=proofEvent(events,timezone);
    const latest=[...events,...(confirmed?[confirmed]:[])].reduce((last,event)=>!last||event.instant>last.instant?event:last,null);
    const record=records.find(item=>item.date===(confirmed?.workDate||workDate));
    const last=latest?eventLabel(latest,today):status?.enabled?'Još nema potvrđenih zapisa':'Zadnji zapis je trenutačno nedostupan';
    const remaining=remainingTime(shift,workDate,timezone);
    const summary=`<p class="worker-shift-state" data-web-shift-state>${shiftState(shift,workDate,timezone,completed)}</p>
      ${workDate!==today?`<p class="worker-shift-date">Radni dan ${escapeHtml(dateLabel(workDate))}</p>`:''}
      <dl class="worker-today-grid worker-shift-facts">
        <div><dt>Plan smjene</dt><dd>${shift?escapeHtml(`${shift.start} – ${shift.end}`):'Bez dodijeljene smjene'}</dd></div>
        ${remaining===null?'':`<div><dt>Do kraja po planu</dt><dd data-web-shift-remaining>${escapeHtml(formatMinutes(remaining))}</dd></div>`}
        <div class="worker-shift-last"><dt>Zadnji potvrđeni zapis</dt><dd>${escapeHtml(last)}</dd></div>
      </dl>`;
    const kind=pending||!status?'verify':completed?null:status.nextAction;
    const label=busy==='send'?'Čeka se potvrda…':busy==='verify'?'Provjera je u tijeku…':
      kind==='verify'?(pending?'Provjeri zapis':'Osvježi status'):actions[kind]?.button;
    const control=label?`<button type="button" class="btn worker-today-action worker-shift-primary" data-bss-action="webAttendanceAction('${kind}')" aria-describedby="web-attendance-status"${busy||offline()?' aria-disabled="true"':''}>${label}</button>`:'';
    const detail=record?`<button type="button" class="link-btn worker-shift-detail" data-bss-action="openAttendanceRecord(${record.id})">${record.date===today?'Otvori današnji zapis':'Otvori zapis smjene'}</button>`:'';
    return {summary,actions:`${control}${detail}`,message:message(confirmed,today)};
  }

  function markup(context){
    if(!account||capability(viewHooks?.session())!==account||status?.enabled===false)return '';
    cardContext=context;
    const parts=cardParts(context);
    return `<section class="card worker-today-card worker-web-attendance" aria-labelledby="web-shift-title">
      <h2 id="web-shift-title">Današnja smjena</h2>
      <div data-web-shift-summary>${parts.summary}</div>
      <p role="status" aria-live="polite" aria-atomic="true" id="web-attendance-status" tabindex="-1">${context.escapeHtml(parts.message)}</p>
      <div class="worker-shift-actions" data-web-shift-actions>${parts.actions}</div>
    </section>`;
  }

  function panel(){return root.document.querySelector('.worker-web-attendance');}

  function updateCard(moveToStatus=false){
    const card=panel();
    if(!card||!cardContext||!account||capability(viewHooks.session())!==account)return;
    const active=root.document.activeElement;
    const actionsNode=card.querySelector('[data-web-shift-actions]');
    const actionId=actionsNode.contains(active)?active.dataset.bssAction:null;
    const parts=cardParts(cardContext);
    const live=card.querySelector('#web-attendance-status');
    card.querySelector('[data-web-shift-summary]').innerHTML=parts.summary;
    const actionsChanged=actionsNode.innerHTML!==parts.actions;
    if(actionsChanged)actionsNode.innerHTML=parts.actions;
    if(live.textContent!==parts.message)live.textContent=parts.message;
    if(actionId&&(moveToStatus||actionsChanged)){
      const current=Array.from(actionsNode.children).find(button=>button.dataset.bssAction===actionId);
      (moveToStatus?live:current||live).focus({preventScroll:true});
    }
  }

  function tick(){
    const card=panel();
    if(!card||!cardContext||!status?.enabled||root.document.hidden)return;
    const {workDate,timezone}=status;
    const {shift,formatMinutes}=cardContext;
    const state=card.querySelector('[data-web-shift-state]');
    const stateText=shiftState(shift,workDate,timezone,completedPreviousShift(shift,timezone));
    if(state&&state.textContent!==stateText)updateCard();
    const remaining=card.querySelector('[data-web-shift-remaining]');
    if(remaining){
      const label=formatMinutes(remainingTime(shift,workDate,timezone)??0);
      if(remaining.textContent!==label)remaining.textContent=label;
    }
  }

  async function refreshCard(){
    const key=account;
    const focused=panel()?.contains(root.document.activeElement);
    const refreshed=await viewHooks.refresh();
    if(key!==account)return;
    if(focused&&root.document.activeElement===root.document.body){
      panel()?.querySelector('#web-attendance-status')?.focus({preventScroll:true});
    }
    if(!refreshed){
      status=null;
      if(!proof)notice='Trenutno nije moguće provjeriti web evidenciju.';
    }
  }

  function resolveReadback(latest){
    storeAttempt(null);
    if(latest.receipt)proof={receipt:latest.receipt,recovered:true};
    else notice='BSS još nema potvrdu za prethodni zahtjev. Provjerite status smjene prije novog upisa.';
  }

  async function action(kind){
    const key=account;
    const session=viewHooks?.session();
    if(!key||key!==capability(session)||busy||offline())return;
    if(kind!=='verify'&&(!status?.enabled||pending||kind!==status.nextAction||completedPreviousShift(cardContext?.shift,status.timezone)))return;

    const verifying=kind==='verify';
    const body=verifying?null:{eventType:kind,expectedWorkDate:status.workDate,expectedBinding:key};
    if(body)storeAttempt({key:root.crypto.randomUUID(),eventType:kind});
    const attempt=pending;
    const active=()=>key===account&&key===capability(viewHooks.session());
    busy=verifying?'verify':'send';notice='';
    updateCard(true);
    try{
      if(verifying){
        const latest=await api.get(path,attempt?{requestKey:attempt.key}:undefined);
        if(!active())return;
        if(latest.enabled&&latest.binding!==key){await refreshCard();return;}
        if(attempt)resolveReadback(latest);
        status=latest;
        if(latest.receipt)await refreshCard();
      }else{
        const saved=await api.request(path,{method:'POST',body,headers:{'Idempotency-Key':attempt.key},retrySession:false});
        if(!active())return;
        storeAttempt(null);
        proof={receipt:saved,recovered:false};
        await refreshCard();
      }
    }catch(error){
      if(!active())return;
      if(!verifying&&error?.status&&error.status<500){
        storeAttempt(null);notice=error.message;
        await refreshCard();
        if(!active())return;
        const recorded=history(cardContext?.records||[]).find(event=>event.workDate===body.expectedWorkDate&&event.eventType===kind);
        if(error.status===409&&recorded){
          const today=cardContext.today;
          notice=eventLabel(recorded,today,true).replace(' je evidentiran',' je već evidentiran');
        }
      }else if(!attempt){
        notice=error?.status===409?error.message:'Status nije dostupan. Provjerite vezu i pokušajte ponovno.';
      }
    }finally{
      if(key===account){
        busy=null;
        if(active())updateCard();
      }
    }
  }

  root.addEventListener?.('online',()=>updateCard());
  root.addEventListener?.('offline',()=>updateCard());
  root.document.addEventListener('visibilitychange',tick);
  root.setInterval(tick,60_000);
  root.webAttendanceAction=action;
  root.BSSWebAttendance=Object.freeze({
    configure:hooks=>{viewHooks=hooks;},hydrate,markup,
    clear:()=>{bind(null);storeAttempt(null);}
  });
})(typeof globalThis==='object'?globalThis:window);
