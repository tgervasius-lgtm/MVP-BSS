(function registerWebAttendance(root){
  'use strict';

  const api=root.BSSCore.api;
  const path='/me/web-attendance';
  const actions={check_in:'Evidentiraj dolazak',check_out:'Evidentiraj odlazak'};
  let viewHooks,account=null,status=null,unconfirmed=null,notice='',busy=false;

  function capability(session){
    return session?.user?.role==='worker'?session.organization?.webAttendanceBinding||null:null;
  }

  function bind(session){
    const key=capability(session);
    if(key!==account){
      account=key;status=null;unconfirmed=null;notice='';busy=false;
    }
    return key;
  }

  function timeLabel(instant,timezone){
    return new Intl.DateTimeFormat('hr-HR',{timeZone:timezone,hour:'2-digit',minute:'2-digit'}).format(new Date(instant));
  }

  function confirmation(receipt,timezone){
    const action=receipt.eventType==='check_in'?'Dolazak':'Odlazak';
    return `${action} je evidentiran u ${timeLabel(receipt.recordedAt,timezone)}.`;
  }

  async function hydrate(session){
    const key=bind(session);
    if(!key)return;
    try{
      const latest=await api.get(path);
      if(key!==account)return;
      if(latest.enabled&&latest.binding!==key){
        status=null;notice='Prijavljeni radnik se promijenio. Ponovno otvorite prikaz.';
      }else status=latest;
    }catch(error){
      if(key!==account)return;
      status=null;
      if(!notice)notice=error?.status===409?error.message:'Trenutno nije moguće provjeriti web evidenciju.';
    }
  }

  function markup(escapeHtml){
    if(!account||capability(viewHooks?.session())!==account||status?.enabled===false)return '';
    const action=!unconfirmed&&status?.enabled?status.nextAction:null;
    const state=status?.locked?'Mjesec je zaključan.':status?.checkOut?'Smjena je završena.':
      status?.checkIn?'Smjena je u tijeku.':status?.enabled?'Dolazak još nije evidentiran.':'';
    const details=status?.enabled?
      `<p>Radni dan ${escapeHtml(status.workDate.split('-').reverse().join('.'))}.${status.checkIn?
        ` Dolazak ${escapeHtml(timeLabel(status.checkIn,status.timezone))}.`:''}${status.checkOut?
        ` Odlazak ${escapeHtml(timeLabel(status.checkOut,status.timezone))}.`:''}</p>`:'';
    const button=action?
      `<button type="button" class="btn worker-today-action" data-bss-action="webAttendanceAction('${action}')" ${busy?'disabled':''}>${actions[action]}</button>`:
      (unconfirmed||!status)?
        `<button type="button" class="btn secondary worker-today-action" data-bss-action="webAttendanceAction('verify')" ${busy?'disabled':''}>${unconfirmed?'Provjeri upis':'Osvježi status'}</button>`:'';
    return `<div class="worker-web-attendance">
      <h3>Web evidencija</h3>
      ${details}
      <p role="status" id="web-attendance-status" tabindex="-1">${escapeHtml(busy?'Provjera je u tijeku…':notice||state)}</p>
      ${button}
    </div>`;
  }

  async function action(kind){
    const key=account;
    const session=viewHooks?.session();
    if(!key||key!==capability(session)||busy)return;
    if(kind!=='verify'&&(!status?.enabled||unconfirmed||kind!==status.nextAction))return;

    busy=true;notice='';viewHooks.changed();
    const timezone=status?.timezone||session.organization.timezone;
    try{
      if(kind==='verify'){
        const latest=await api.get(path,unconfirmed?{requestKey:unconfirmed}:undefined);
        if(key!==capability(viewHooks.session()))return;
        if(latest.enabled&&latest.binding!==key){
          await viewHooks.refresh();
          return;
        }
        if(unconfirmed){
          notice=latest.receipt?confirmation(latest.receipt,timezone):
            'BSS još nema potvrdu za prethodni zahtjev. Provjerite status smjene prije novog upisa.';
        }
        unconfirmed=null;status=latest;
        if(latest.receipt)await viewHooks.refresh();
      }else{
        const requestKey=root.crypto.randomUUID();
        const body={eventType:kind,expectedWorkDate:status.workDate,expectedBinding:key};
        unconfirmed=requestKey;
        const saved=await api.request(path,{method:'POST',body,headers:{'Idempotency-Key':requestKey},retrySession:false});
        if(key!==capability(viewHooks.session()))return;
        unconfirmed=null;notice=confirmation(saved,timezone);
        await viewHooks.refresh();
      }
    }catch(error){
      if(key!==capability(viewHooks.session()))return;
      if(kind!=='verify'&&error?.status&&error.status<500){
        unconfirmed=null;notice=error.message;
        await viewHooks.refresh();
      }else{
        notice=unconfirmed?'Upis nije potvrđen. Provjerite ga čim se veza vrati.':
          (error?.status===409?error.message:'Status nije dostupan. Provjerite vezu i pokušajte ponovno.');
      }
    }finally{
      if(key===account){
        busy=false;
        if(key===capability(viewHooks.session())){
          viewHooks.changed();
          root.document.getElementById('web-attendance-status')?.focus({preventScroll:true});
        }
      }
    }
  }

  root.webAttendanceAction=action;
  root.BSSWebAttendance=Object.freeze({configure:hooks=>{viewHooks=hooks;},hydrate,markup});
})(typeof globalThis==='object'?globalThis:window);
