(function registerApprovalsOperational(root){
  'use strict';

  const overtimeLabel='Korištenje prekovremenih';

  function metricStrip(items,label){
    return `<section class="approval-summary" aria-label="${label}">${items.map(([name,value])=>`<div><span>${name}</span><b>${value}</b></div>`).join('')}</section>`;
  }

  function requests(context){
    const {currentRole,isApprover,isWorker,scoped,requests,requestSearch,title,requestTabs,requestTable,escapeHtml,overtimeBank,formatMinutes}=context;
    const heading=isWorker?'Moji zahtjevi':currentRole==='manager'?'Zahtjevi mojeg tima':'Zahtjevi za odsutnost';
    const subtitle=isWorker?'Statusi i povijest mojih zahtjeva.':'Odluke o odsutnosti u dopuštenom opsegu.';
    const queueCopy=isApprover?'<div class="approval-context"><b>Red čekanja za odluku</b><span>Preklapanje je signal za provjeru, ne automatska zabrana.</span></div>':'';
    return `${title(heading,subtitle,isWorker?newRequestButton():'')}
      ${isWorker?'<div class="notice info" id="submittedLeaveRequest" tabindex="-1" hidden><strong>Zahtjev je poslan.</strong> <span></span></div>':''}
      ${isWorker&&overtimeBank?metricStrip([['Konto prekovremenih',formatMinutes(overtimeBank.balanceMinutes)],['Raspoloživo',formatMinutes(overtimeBank.availableMinutes)],['Na čekanju',formatMinutes(overtimeBank.reservedMinutes)]],'Stanje konta prekovremenih'):''}
      ${queueCopy}
      <section class="card request-control-card approval-control">
        ${requestTabs(scoped)}
        <div class="request-search"><input id="requestSearch" aria-label="Traži zahtjeve" placeholder="Ime, odjel, vrsta ili napomena" value="${escapeHtml(requestSearch)}"><button class="btn" data-bss-action="applyRequestSearch()">Traži</button><button class="btn secondary" data-bss-action="clearRequestFilters()">Očisti</button></div>
      </section>
      <section class="card table-card approval-table-card"><div class="table-card-heading"><div><h2>Zahtjevi</h2><p>${isApprover?'Najprije riješi stavke na čekanju.':'Povijest zahtjeva i odluka.'}</p></div></div>${requestTable(requests,isApprover)}</section>
      <div class="btns approval-links"><button class="btn secondary" data-bss-action="navigate('vacations')">${isWorker?'Moj godišnji':'Godišnji'}</button><button class="btn secondary" data-bss-action="navigate('sharedLeave')">Kalendar</button></div>`;
  }

  function newRequestButton(){
    return '<button class="btn" type="button" aria-haspopup="dialog" data-bss-action="openVacationRequest()">Novi zahtjev</button>';
  }

  function leaveRequestDialog({from,to,max,available,preview,overtimeBank}){
    const overtimeFields=overtimeBank?`<fieldset id="vacOvertime" class="form" hidden>
      <legend>Trajanje korištenja prekovremenih</legend>
      <label>Jedinica<select id="vacOvertimeUnit" data-bss-change="updateVacationRequestPreview()">
        <option value="days">Puni radni dani</option><option value="hours">Sati i minute</option>
      </select></label>
      <div id="vacOvertimeDuration" class="form-grid" hidden>
        <label>Sati<input id="vacOvertimeHours" type="number" min="0" max="24" step="1" value="1" data-bss-change="updateVacationRequestPreview()"></label>
        <label>Minute<input id="vacOvertimeMinutes" type="number" min="0" max="59" step="1" value="0" data-bss-change="updateVacationRequestPreview()"></label>
      </div>
    </fieldset>`:'';
    return `<div class="modal-card leave-form-card">
      <div class="modal-head"><div><h2>Novi zahtjev</h2><p class="small-muted">Raspoloživi godišnji odmor: ${available} dana.</p></div><button class="close-btn" type="button" aria-label="Zatvori novi zahtjev" data-bss-action="closeModal()">×</button></div>
      <div class="form form-grid">
        <label>Vrsta<select id="vacType" data-bss-change="updateVacationRequestPreview()"><option>Godišnji odmor</option><option>Slobodan dan</option>${overtimeBank?`<option>${overtimeLabel}</option>`:''}</select></label>
        <label>Od<input id="vacStart" type="date" min="${from}" max="${max}" value="${from}" data-bss-change="updateVacationRequestPreview()"></label>
        <label>Do<input id="vacEnd" type="date" min="${from}" max="${max}" value="${to}" data-bss-change="updateVacationRequestPreview()"></label>
        <label class="leave-form-note">Napomena za organizaciju rada<textarea id="vacNote" rows="3" placeholder="Bez privatnih ili zdravstvenih podataka"></textarea></label>
      </div>
      ${overtimeFields}
      <div id="vacRequestPreview" class="leave-request-preview" aria-live="polite">${preview}</div>
      <p id="vacRequestError" class="notice danger" role="alert" hidden></p>
      <div class="btns"><button class="btn" type="button" data-bss-action="submitVacationRequest()">Pošalji zahtjev</button><button class="btn secondary" type="button" data-bss-action="closeModal()">Odustani</button></div>
    </div>`;
  }

  function refreshLeaveRequestFields(today,enabled,preview,workerId,overtimeBank){
    const type=root.document.getElementById('vacType').value;
    const start=root.document.getElementById('vacStart');
    const end=root.document.getElementById('vacEnd');
    const max=root.BSSCore.useCases.leave.requestDateLimit(start.min,today,enabled&&type==='Godišnji odmor');
    start.max=end.max=max;
    const overtime=root.document.getElementById('vacOvertime');
    if(overtime){
      const selected=type===overtimeLabel;
      const hours=selected&&root.document.getElementById('vacOvertimeUnit').value==='hours';
      overtime.hidden=!selected;
      root.document.getElementById('vacOvertimeDuration').hidden=!hours;
      end.disabled=hours;
      end.closest('.date-field, label').hidden=hours;
      if((hours||selected&&overtime.dataset.selected!=='true')&&end.value!==start.value){
        end.value=start.value;
        end.dispatchEvent(new root.Event('change'));
      }
      overtime.dataset.selected=String(selected);
      if(selected){
        const format=root.BSSCore.time.formatMinutes;
        const {balanceMinutes,availableMinutes,reservedMinutes}=overtimeBank;
        return `Konto ${format(balanceMinutes)} · raspoloživo ${format(availableMinutes)} · na čekanju ${format(reservedMinutes)}. ${hours?'Sati se traže za jedan datum.':'Za pune dane BSS računa trajanje planiranih smjena.'}`;
      }
    }
    return preview(type,start.value,end.value,workerId);
  }

  function overtimeBankDialog({worker,bank,editable,escapeHtml,formatMinutes}){
    const form=editable?`<div class="form form-grid">
      <label>Referenca odobrenja<input id="overtimeReference" minlength="3" maxlength="100" required></label>
      <label>Odobrene minute<input id="overtimeCreditMinutes" type="number" min="1" max="525600" step="1" required></label>
      <label>Način obračuna<select id="overtimeDisposition"><option value="time_off">Za slobodno vrijeme</option><option value="paid">Već isplaćeno</option></select></label>
    </div><div class="btns"><button class="btn" type="button" data-bss-action="recordOvertimeSettlement(${worker.id})">Proknjiži</button></div>`:'';
    const history=bank.settlements.length?`<ul>${bank.settlements.map(item=>`<li>${escapeHtml(item.approvalReference)} · ${formatMinutes(item.minutes)} · ${item.disposition==='paid'?'Već isplaćeno':'Za slobodno vrijeme'}</li>`).join('')}</ul>`:'<p>Još nema odobrenih knjiženja.</p>';
    return `<div class="modal-card">
      <div class="modal-head"><div><h2>Konto prekovremenih</h2><p>${escapeHtml(worker.name)}</p></div><button class="close-btn" type="button" aria-label="Zatvori konto" data-bss-action="closeModal()">×</button></div>
      ${metricStrip([['Saldo',formatMinutes(bank.balanceMinutes)],['Raspoloživo',formatMinutes(bank.availableMinutes)],['Na čekanju',formatMinutes(bank.reservedMinutes)],['Iskorišteno',formatMinutes(bank.usedMinutes)]],'Stanje konta prekovremenih')}
      ${form}<p id="overtimeBankError" role="alert" class="notice danger" hidden></p>
      <h3>Zadnja knjiženja</h3>${history}
    </div>`;
  }

  function leaveRequestError(message){
    const error=root.document.querySelector('#modal.open #vacRequestError');
    if(!error)return false;
    error.hidden=false;
    error.textContent=message;
    error.scrollIntoView?.({block:'nearest'});
    return true;
  }

  function leaveCoverage({year,requestedDays,reservedDays}){
    return `${year}. · traženo ${requestedDays} · rezervirano ${reservedDays} · nepokriveno ${requestedDays-reservedDays}`;
  }

  function showSubmittedLeaveRequest({type,start,end,status},rangeLabel,years=[]){
    const confirmation=root.document.getElementById('submittedLeaveRequest');
    if(!confirmation)return;
    confirmation.querySelector('span').textContent=[type,rangeLabel(start,end),status,...years.map(leaveCoverage)].join(' · ');
    confirmation.hidden=false;
    const content=confirmation.closest('main');
    content?.scrollBy?.({
      top:confirmation.getBoundingClientRect().top-content.getBoundingClientRect().top-16,
      behavior:'instant'
    });
    confirmation.focus({preventScroll:true});
  }

  function coveredLeaveFrame(){
    return `<div class="modal-card covered-leave-card"><div class="modal-head"><h2>Pokriveni datumi godišnjeg</h2>
      <button type="button" class="close-btn" aria-label="Zatvori" data-bss-action="closeModal()">×</button></div>
      <div class="covered-leave-content"></div></div>`;
  }

  function coveredLeaveReload(id,message,escapeHtml){
    return `<p class="notice" role="alert">${escapeHtml(message)}</p>
      <button class="btn" data-bss-action="coveredLeaveAction('reload',${id})">Učitaj aktualni zahtjev</button>`;
  }

  function coveredLeaveDecision({decision,request,worker,workerName,isoLabel,rangeLabel,escapeHtml}){
    const pending=decision.status==='pending',confirmed=new Set(decision.dates.map(item=>item.date));
    const coverageItems=pending?decision.years.map(year=>`<li>${escapeHtml(leaveCoverage(year))}</li>`).join(''):'';
    const coverage=coverageItems?`<ul>${coverageItems}</ul>`:'';
    const dates=decision.dates.map(({date})=>`<li>${escapeHtml(isoLabel(date))}</li>`).join('');
    const dateList=dates?`<ul>${dates}</ul>`:'';
    const summary=`<p>${worker?'Tvoj zahtjev':escapeHtml(workerName||'Radnik')} · traženo razdoblje ${escapeHtml(rangeLabel(request.start,request.end))}</p>${coverage}`;
    if(!pending){
      const status=decision.status==='approved'?'Odobreni datumi':'Zahtjev je zatvoren';
      return `${summary}<h3>${status}</h3>${dateList}`;
    }
    const error='<p class="notice danger" data-covered-error role="alert" hidden></p>';
    if(worker){
      const choices=decision.eligibleDates.map(date=>`<label><input type="checkbox" value="${escapeHtml(date)}"${confirmed.has(date)?' checked':''}> ${escapeHtml(isoLabel(date))}</label>`).join('');
      if(!choices)return `${summary}<p>Zahtjev je na čekanju. Nema datuma raspoloživih za potvrdu.</p>`;
      return `${summary}<p>${confirmed.size?'Datumi su potvrđeni. Zahtjev čeka odluku.':'Odaberi radne dane unutar rezervacije za svaku godinu.'}</p>
        <fieldset class="form"><legend>Datumi za potvrdu</legend>${choices}</fieldset><p data-covered-count aria-live="polite"></p>${error}
        <button type="button" class="btn" data-covered-apply>Potvrdi datume</button>`;
    }
    const confirmation=dates?`<h3>Radnik je potvrdio</h3>${dateList}`:'<p>Čeka se potvrda radnika.</p>';
    return `${summary}${confirmation}
      <label>Razlog odbijanja<textarea rows="3"></textarea></label>${error}<div class="btns">
      ${dates?'<button type="button" class="btn green" data-covered-apply>Odobri potvrđene datume</button>':''}
      <button type="button" class="btn red" data-covered-reject>Odbij zahtjev</button></div>`;
  }

  function corrections(context){
    const {currentRole,isWorker,isApprover,corrections,workerById,correctionValues,escapeHtml,isoLabel,pill,correctionForm,title}=context;
    const pending=corrections.filter(item=>item.status==='Na čekanju').length;
    const approved=corrections.filter(item=>item.status==='Odobreno').length;
    const rejected=corrections.filter(item=>item.status==='Odbijeno').length;
    const summary=metricStrip([
      ['Na čekanju',pending],
      ['Odobreno',approved],
      ['Odbijeno',rejected],
      ['Ukupno',corrections.length]
    ],'Sažetak korekcija');
    const rows=corrections.map(correction=>{
      const worker=workerById(correction.workerId),values=correctionValues(correction);
      const decided=['Odobreno','Odbijeno'].includes(correction.status);
      const reply=decided?`<div class="correction-reply"><b>${escapeHtml(correction.decisionNote||'Odluka bez dodatne napomene.')}</b>${correction.decidedAt?`<small>${escapeHtml(correction.decidedAt)}</small>`:''}</div>`:correction.status==='Poništeno'?'<span class="small-muted">Zahtjev je poništen.</span>':'<span class="small-muted">Odgovor će se prikazati nakon odluke.</span>';
      const controls=isApprover&&correction.status==='Na čekanju'
        ?`<div class="table-actions"><button data-bss-action="openCorrectionDecision(${correction.id},'Odobreno')">Odobri</button><button class="danger" data-bss-action="openCorrectionDecision(${correction.id},'Odbijeno')">Odbij</button></div>`
        :isWorker&&correction.status==='Na čekanju'
          ?`<button class="table-detail-btn danger" data-bss-action="cancelCorrection(${correction.id})">Poništi</button>`
          :'—';
      return `<tr data-correction-id="${correction.id}"><td><b>${escapeHtml(worker?.name||'Nepoznat radnik')}</b><small>${escapeHtml(worker?.dept||'—')}</small></td><td>${escapeHtml(isoLabel(correction.date))}</td><td class="correction-before">${escapeHtml(values.oldValue)}</td><td class="correction-after"><b>${escapeHtml(values.newValue)}</b></td><td>${escapeHtml(correction.reason)}</td><td>${pill(correction.status)}</td><td>${reply}</td><td>${controls}</td></tr>`;
    }).join('');
    const heading=isWorker?'Moje korekcije':currentRole==='manager'?'Korekcije mojeg tima':'Korekcije vremena';
    const subtitle=isWorker?'Ovdje pratite status i odgovor na svoje zahtjeve za korekciju.':'Kontrolirane promjene s dokaznim tragom.';
    return `${title(heading,subtitle)}
      ${summary}
      <section class="card table-card approval-table-card corrections-operational-card"><div class="table-card-heading"><div><h2>Korekcije vremena</h2><p>Izvorno → predloženo → odluka. Osvježite prikaz za nove odluke.</p></div><button class="btn secondary" data-bss-action="reloadCorrections()">Osvježi</button></div><div class="table-wrap"><table class="compact-table corrections-table"><thead><tr><th>Radnik</th><th>Datum</th><th>Izvorno</th><th>Predloženo</th><th>Razlog</th><th>Status</th><th>Odgovor i datum odluke</th><th>Radnja</th></tr></thead><tbody>${rows||'<tr><td colspan="8"><div class="empty-state">Nema korekcija u tvojem opsegu.</div></td></tr>'}</tbody></table></div></section>
      ${isWorker?correctionForm():''}`;
  }

  const approvalsOperational=Object.freeze({metricStrip,requests,newRequestButton,leaveRequestDialog,refreshLeaveRequestFields,overtimeLabel,overtimeBankDialog,leaveRequestError,showSubmittedLeaveRequest,coveredLeaveFrame,coveredLeaveReload,coveredLeaveDecision,corrections});
  const views=Object.freeze({...root.BSSCore?.views,approvalsOperational});
  root.BSSCore=Object.freeze({...root.BSSCore,views});

  if(typeof module==='object'&&module.exports)module.exports=approvalsOperational;
})(typeof globalThis==='object'?globalThis:window);
