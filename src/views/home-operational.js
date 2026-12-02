(function registerHomeOperational(root){
  'use strict';

  function workspaceHead({eyebrow,heading,description,period,scope,roleLabel,escapeHtml}){
    return `<section class="card home-workspace-head">
      <div class="home-workspace-title">
        <div><span>${escapeHtml(eyebrow)}</span><h2>${escapeHtml(heading)}</h2><p>${escapeHtml(description)}</p></div>
        <div class="home-workspace-scope"><b>${escapeHtml(period)}</b><span>${escapeHtml(scope)}</span><small>${escapeHtml(roleLabel)}</small></div>
      </div>
    </section>`;
  }

  function summaryStrip(items,label,escapeHtml){
    return `<section class="home-summary-strip" aria-label="${escapeHtml(label)}">${items.map(item=>`<button class="home-summary-item" data-kpi="${item.key}" data-bss-action="${item.action}" aria-label="${escapeHtml(`${item.label}: ${item.value}`)}"><span>${escapeHtml(item.label)}</span><b>${escapeHtml(item.value)}</b><small>${escapeHtml(item.detail)}</small></button>`).join('')}</section>`;
  }

  function alertsList(alerts,escapeHtml){
    return `<div class="home-queue-list">${alerts.map(alert=>`<button class="home-queue-row ${alert.tone}" data-bss-action="${alert.action||`navigate('${alert.target}')`}"><span class="home-queue-mark" aria-hidden="true">${alert.icon}</span><div><b>${escapeHtml(alert.title)}</b><small>${escapeHtml(alert.text)}</small></div><i aria-hidden="true">›</i></button>`).join('')||'<div class="empty-state compact">Nema otvorenih stavki koje traže pažnju.</div>'}</div>`;
  }

  function pairedAttendance(context){
    const {attendanceRecords,workerById,escapeHtml,isoLabel,pill}=context;
    const records=[...attendanceRecords].sort((a,b)=>`${b.date} ${b.start||''}`.localeCompare(`${a.date} ${a.start||''}`)).slice(0,6);
    const rows=records.map(record=>{
      const worker=workerById(record.workerId);
      const overnight=record.start&&record.end&&record.end<record.start;
      return `<tr><td><b>${escapeHtml(worker?.name||'Nepoznat radnik')}</b><small>${escapeHtml(worker?.dept||'—')}</small></td><td>${escapeHtml(isoLabel(record.date))}</td><td>${escapeHtml(record.start||'—')}</td><td>${escapeHtml(record.end||'—')}${overnight?'<small>Sljedeći dan</small>':''}</td><td>${pill(record.status)}</td></tr>`;
    }).join('');
    return `<div class="table-wrap"><table class="compact-table home-attendance-pairs"><thead><tr><th>Radnik</th><th>Radni dan</th><th>Dolazak</th><th>Odlazak</th><th>Status</th></tr></thead><tbody>${rows||'<tr><td colspan="5"><div class="empty-state compact">Još nema evidentiranih dolazaka i odlazaka.</div></td></tr>'}</tbody></table></div>`;
  }

  function admin(context){
    const {metrics,weekly,alerts,state,title,weeklyAttendanceTable,escapeHtml,pill}=context;
    const absentToday=metrics.absent+metrics.vacation+metrics.sick;
    const dateLabel=new Date(`${context.today}T12:00:00`).toLocaleDateString('hr-HR',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
    const summary=summaryStrip([
      {key:'present',value:metrics.present,label:'Prisutni',detail:'Trenutačno evidentirani',action:"openWorkerStatus('Prisutni')"},
      {key:'review',value:metrics.review,label:'Za provjeru',detail:'Zapisi koji traže pažnju',action:'openAttendanceReview()'},
      {key:'absent',value:absentToday,label:'Odsutni danas',detail:'Odsutnosti u evidenciji',action:"openWorkerStatus('Odsutni danas')"},
      {key:'pending',value:metrics.pending,label:'Čeka odluku',detail:'Zahtjevi za odsutnost',action:'openPendingRequests()'}
    ],'Današnji operativni pokazatelji',escapeHtml);

    return `${title('Početna','Operativni pregled dana.')}
      ${workspaceHead({
        eyebrow:'Današnji operativni pregled',
        heading:'Stanje rada i evidencije',
        description:'Jedan pregled za prisutnost, iznimke, odluke i stanje terminala.',
        period:dateLabel,
        scope:'Cijela tvrtka',
        roleLabel:'Administrator',
        escapeHtml
      })}
      ${summary}
      <div class="dashboard-layout home-operational-layout">
        <div class="dashboard-primary">
          <section class="card table-card home-daily-module"><div class="table-card-heading"><div><h2>Dnevni pregled</h2><p>Prijave, odjave i otvorene smjene po radnom danu.</p></div><button class="link-btn" data-bss-action="navigate('attendance')">Otvori evidenciju →</button></div>${weeklyAttendanceTable(weekly)}</section>
          <section class="card table-card home-activity-card"><div class="table-card-heading"><div><h2>Dolasci i odlasci</h2><p>Posljednjih šest zapisa: dolazak i odlazak uz istog radnika i radni dan.</p></div></div>${pairedAttendance(context)}</section>
        </div>
        <aside class="dashboard-secondary">
          <section class="card home-actions-card"><div class="card-heading"><div><h2>Za riješiti</h2><p>Stavke koje traže odluku ili provjeru.</p></div><span class="alert-total">${alerts.length}</span></div>${alertsList(alerts,escapeHtml)}</section>
          <section class="card home-operations-card">
            <div class="home-panel-section"><div class="card-heading"><div><h2>Status sustava</h2></div>${pill(state.terminal.online?'Online':'Offline')}</div><div class="system-row"><span><i class="system-light ${state.terminal.online?'online':'offline'}"></i>BSS Terminal 01</span><b>${state.terminal.online?'Povezan':'Nije povezan'}</b></div><div class="system-row"><span>Zadnja sinkronizacija</span><b>${escapeHtml(state.terminal.lastSync)}</b></div><div class="system-row"><span>Neposlani zapisi</span><b>${state.terminal.unsynced}</b></div><button class="home-text-action" data-bss-action="navigate('terminal')">Detalji terminala →</button></div>
            <div class="home-panel-section home-audit-section"><div class="card-heading"><div><h2>Zadnje aktivnosti</h2></div></div><div class="home-audit-list">${state.audit.slice(0,3).map(item=>`<div class="home-audit-row"><div><b>${escapeHtml(item.action)}</b><span>${escapeHtml(item.time)} · ${escapeHtml(item.module)}</span></div></div>`).join('')||'<div class="empty-state compact">Još nema aktivnosti.</div>'}</div><button class="home-text-action" data-bss-action="navigate('audit')">Audit log →</button></div>
          </section>
        </aside>
      </div>`;
  }

  function manager(context){
    const {team,metrics,alerts,weekly,requestCount,departments,title,weeklyAttendanceTable,workerTable,escapeHtml}=context;
    const absentToday=metrics.absent+metrics.vacation+metrics.sick;
    const scope=departments.length?`Odjeli: ${departments.join(', ')}`:'Dodijeljeni odjeli';
    const summary=summaryStrip([
      {key:'present',value:metrics.present,label:'Prisutni',detail:'Trenutačno evidentirani',action:"openWorkerStatus('Prisutni')"},
      {key:'review',value:metrics.review,label:'Za provjeru',detail:'Zapisi mojeg tima',action:'openAttendanceReview()'},
      {key:'absent',value:absentToday,label:'Odsutni danas',detail:'Odsutnosti u opsegu',action:"openWorkerStatus('Odsutni danas')"},
      {key:'pending',value:requestCount,label:'Čeka odluku',detail:'Zahtjevi za odsutnost',action:'openPendingRequests()'}
    ],'Današnji pokazatelji tima',escapeHtml);

    return `${title('Radni pregled','Operativni pregled tima.')}
      ${workspaceHead({
        eyebrow:'Današnji operativni pregled',
        heading:'Stanje dodijeljenog tima',
        description:'Prisutnost, iznimke i odluke unutar voditeljeva opsega.',
        period:new Date(`${context.today}T12:00:00`).toLocaleDateString('hr-HR',{weekday:'long',day:'numeric',month:'long',year:'numeric'}),
        scope,
        roleLabel:'Voditelj',
        escapeHtml
      })}
      ${summary}
      <div class="dashboard-layout home-operational-layout">
        <div class="dashboard-primary">
          <section class="card table-card home-daily-module"><div class="table-card-heading"><div><h2>Dnevni pregled tima</h2><p>Prijave, odjave i otvorene smjene u dodijeljenom opsegu.</p></div><button class="link-btn" data-bss-action="navigate('attendance')">Evidencija tima →</button></div>${weeklyAttendanceTable(weekly)}</section>
          <section class="card table-card"><div class="table-card-heading"><div><h2>Radnici mojeg tima</h2><p>Operativni statusi radnika u dodijeljenim odjelima.</p></div></div>${workerTable(team)}</section>
        </div>
        <aside class="dashboard-secondary"><section class="card home-actions-card"><div class="card-heading"><div><h2>Za riješiti</h2><p>Stavke koje traže odluku ili provjeru.</p></div><span class="alert-total">${alerts.length}</span></div>${alertsList(alerts,escapeHtml)}</section></aside>
      </div>`;
  }

  function worker(context){
    const {shift,ownRequests,todayRecord,recentRecords,title,heading,todayLabel,pill,isoLabel,escapeHtml,formatMinutes,recordMinutes,vacationBalance}=context;
    const shiftStatus=todayRecord?.end?'Završena':todayRecord?.start?'U tijeku':'Nema zapisa';
    const shiftLabel=shift?`${shift.name} · ${shift.start} – ${shift.end}`:'Bez dodijeljene smjene';
    const pending=ownRequests.filter(request=>request.status==='Na čekanju').length;
    const facts=[
      ['Dolazak',todayRecord?.start||'—'],['Odlazak',todayRecord?.end||'—'],
      ['Evidentirano',todayRecord?.start?formatMinutes(recordMinutes(todayRecord,true)):'—']
    ];
    const links=[
      ['mytime','Moji sati','Mjesečna evidencija',''],
      ['vacations','Raspoloživi godišnji','Moj godišnji',vacationBalance?`${vacationBalance.available} dana`:'—'],
      ['requests','Moji zahtjevi','Na čekanju',pending],
      ['documents','Moji dokumenti','Osobni pretinac','']
    ];
    const webShift=root.BSSWebAttendance?.markup({shift,records:context.workerRecords,today:context.today,escapeHtml,formatMinutes});
    return `${title(heading,todayLabel,root.BSSCore.views.approvalsOperational.newRequestButton())}
      ${webShift||`<section class="card worker-today-card" aria-label="Moja smjena">
        <div class="worker-today-head"><div><p>Današnja smjena</p><h2>${todayRecord?.start?`Dolazak u ${escapeHtml(todayRecord.start)}`:'Moja smjena'}</h2><p>${escapeHtml(shiftLabel)}</p></div>${pill(shiftStatus)}</div>
        <dl class="worker-today-grid">${facts.map(([label,value])=>`<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>
        ${todayRecord?`<button type="button" class="btn worker-today-action" data-bss-action="openAttendanceRecord(${todayRecord.id})">Otvori današnji zapis</button>`:'<button type="button" class="btn secondary worker-today-action" data-bss-action="navigate(\'mytime\')">Otvori moje sate</button>'}
      </section>`}
      <div class="worker-home-workspace">
        <section class="card worker-summary-card" aria-labelledby="workerSummaryTitle">
          <h2 id="workerSummaryTitle">Moj pregled</h2>
          ${links.map(([target,label,detail,value])=>`<button type="button" class="worker-summary-row" data-bss-action="navigate('${target}')"><span><b>${label}</b><small>${detail}</small></span><span class="worker-summary-value"><strong>${escapeHtml(value)}</strong> <span aria-hidden="true">›</span></span></button>`).join('')}
        </section>
        <section class="card worker-recent-card" aria-labelledby="workerRecentTitle">
          <h2 id="workerRecentTitle">Zadnji radni dani</h2>
          ${recentRecords.map(record=>`<button type="button" class="worker-recent-row" data-bss-action="openAttendanceRecord(${record.id})">
            <time datetime="${escapeHtml(record.date)}">${escapeHtml(isoLabel(record.date))}</time>
            <span>${escapeHtml(record.start||'—')} – ${escapeHtml(record.end||'—')}</span>
            ${pill(record.status)}<span aria-hidden="true">›</span>
          </button>`).join('')||'<p class="empty-state">U ovom mjesecu još nema prethodnih radnih dana.</p>'}
        </section>
      </div>`;
  }

  function accountant(context){
    const {minutes,month,lastReport,title,pill,formatMinutes,escapeHtml}=context;
    const items=[
      {
        key:'hours',label:'Završeni sati u mjesecu',value:minutes===null?month:formatMinutes(minutes),
        action:'openMonthlyHoursReport()',destination:'Mjesečni izvještaj',hint:'Pregled evidentiranih sati za tekući mjesec.',
        icon:'<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>'
      },
      {
        key:'exports',label:'Posljednji izvoz',value:lastReport?`${lastReport.format} · ${lastReport.time}`:'Još nema izvoza',
        action:'openReportHistory()',destination:'Povijest izvoza',hint:'Datoteke, razdoblja i statusi zadnjih izvoza.',
        icon:'<path d="M7 3h7l4 4v14H7zM14 3v4h4M12.5 10v7m-2.5-2.5 2.5 2.5 2.5-2.5"/>'
      }
    ];
    return `${title('Pregled knjigovodstva',month,pill('Samo čitanje'))}
      <section class="card accountant-home-operational"><h2>Obračunski podaci</h2>
        <div class="accountant-actions">${items.map(({key,label,value,action,destination,hint,icon})=>`
          <div class="accountant-action">
            <button type="button" data-bss-action="${action}" aria-describedby="accountant-hint-${key}">
              <span class="accountant-action-icon" aria-hidden="true"><svg viewBox="0 0 24 24">${icon}</svg></span>
              <span class="accountant-action-copy"><span>${label}</span><strong>${escapeHtml(value)}</strong><span class="accountant-action-link">${destination} <span aria-hidden="true">→</span></span></span>
            </button>
            <span class="accountant-action-hint" id="accountant-hint-${key}">${hint}</span>
          </div>`).join('')}</div>
      </section>`;
  }

  const homeOperational=Object.freeze({admin,manager,worker,accountant});
  const views=Object.freeze({...root.BSSCore?.views,homeOperational});
  root.BSSCore=Object.freeze({...root.BSSCore,views});

  if(typeof module==='object'&&module.exports)module.exports=homeOperational;
})(typeof globalThis==='object'?globalThis:window);
