(function registerAttendanceOperational(root){
  'use strict';

  let activeFilter='all';

  const sourceLabels=Object.freeze({
    web:'Web evidencija',
    terminal:'RFID terminal',
    approved_correction:'Odobrena korekcija'
  });

  function recordSourceLabel(record){
    if(Object.hasOwn(sourceLabels,record.source))return sourceLabels[record.source];
    if(record.apiId)return 'Izvor nije dostupan';
    return record.status==='Ispravljeno'?sourceLabels.approved_correction:'RFID / Terminal 01';
  }

  function dailyRows(context){
    const {visibleWorkers,attendanceFilters,records,today,shiftById,plannedShiftMinutes,recordMinutes,pendingCorrectionFor}=context;
    const search=attendanceFilters.search.toLocaleLowerCase('hr');
    return visibleWorkers.filter(worker=>worker.active).filter(worker=>
      (attendanceFilters.department==='Svi'||worker.dept===attendanceFilters.department)
      &&(!search||`${worker.name} ${worker.dept} ${worker.jobTitle}`.toLocaleLowerCase('hr').includes(search))
    ).map(worker=>{
      const record=records.find(item=>item.workerId===worker.id&&item.date===today);
      const shift=shiftById(worker.shiftId);
      const planned=plannedShiftMinutes(worker.id);
      const worked=record?(record.end?recordMinutes(record):recordMinutes(record,true)):0;
      const balance=record?.end?recordMinutes(record)-planned:null;
      let status='Bez dolaska';
      if(['Godišnji','Bolovanje','Odsutna'].includes(worker.status))status=worker.status==='Odsutna'?'Odsutan':worker.status;
      else if(record?.start&&!record?.end)status='Prisutan';
      else if(record?.start&&record?.end)status='Završen';
      else if(['Prisutan','Kasni'].includes(worker.status))status='Prisutan';
      const anomaly=record&&['Kašnjenje','Nepotpun zapis'].includes(record.status)
        ?record.status
        :pendingCorrectionFor(record||{workerId:worker.id,date:today})?'Korekcija čeka'
        :(!record&&status==='Bez dolaska'?'Nema prijave':'—');
      return {worker,record,shift,planned,worked,balance,status,anomaly};
    });
  }

  function metrics(rows){
    return {
      present:rows.filter(row=>['Prisutan','Završen'].includes(row.status)).length,
      missing:rows.filter(row=>row.status==='Bez dolaska').length,
      absent:rows.filter(row=>['Odsutan','Godišnji','Bolovanje'].includes(row.status)).length,
      anomaly:rows.filter(row=>row.anomaly!=='—').length,
      total:rows.length
    };
  }

  function filterRows(rows,filter){
    if(filter==='present')return rows.filter(row=>['Prisutan','Završen'].includes(row.status));
    if(filter==='missing')return rows.filter(row=>row.status==='Bez dolaska');
    if(filter==='absent')return rows.filter(row=>['Odsutan','Godišnji','Bolovanje'].includes(row.status));
    if(filter==='anomaly')return rows.filter(row=>row.anomaly!=='—');
    return rows;
  }

  function renderKpis(filter,rows){
    const data=metrics(rows);
    const cards=[
      ['present',data.present,'Prisutni','Evidentirani danas'],
      ['missing',data.missing,'Bez dolaska','Bez današnje prijave'],
      ['absent',data.absent,'Odsutni','Godišnji, bolovanje ili odsutnost'],
      ['anomaly',data.anomaly,'Anomalije','Redovi koji traže pažnju'],
      ['all',data.total,'Ukupno','Radnici u dopuštenom opsegu']
    ];
    return `<div class="attendance-operational-kpis" role="group" aria-label="Filtri dnevne evidencije">${cards.map(([key,value,label,detail])=>`<button class="attendance-op-kpi ${filter===key?'active':''}" data-bss-action="setAttendanceDailyFilter('${key}')" aria-pressed="${filter===key}"><span>${label}</span><b>${value}</b><small>${detail}</small></button>`).join('')}</div>`;
  }

  function statusHtml(status,pill){
    if(status==='Prisutan'||status==='Završen')return pill(status==='Završen'?'Uredno':'Prisutan');
    if(status==='Bez dolaska')return '<span class="pill gray">Bez dolaska</span>';
    if(status==='Godišnji')return pill('Godišnji');
    if(status==='Bolovanje')return pill('Bolovanje');
    return '<span class="pill gray">Odsutan</span>';
  }

  function anomalyHtml(anomaly,escapeHtml){
    if(anomaly==='—')return '<span class="attendance-anomaly-none">—</span>';
    const cls=anomaly==='Nepotpun zapis'||anomaly==='Nema prijave'?'red':'orange';
    return `<span class="pill ${cls}">${escapeHtml(anomaly)}</span>`;
  }

  function renderTable(filter,rows,context){
    const {escapeHtml,formatMinutes,formatSignedMinutes,pill,isoLabel,today}=context;
    const filtered=filterRows(rows,filter);
    const body=filtered.map(({worker,record,shift,worked,balance,status,anomaly})=>`<tr class="${anomaly!=='—'?'attendance-op-review':''}">
      <td class="attendance-code">${escapeHtml(worker.code||(worker.apiId?'—':'R-'+String(worker.id).padStart(3,'0')))}</td>
      <td><button class="attendance-person-link" data-bss-action="openWorker(${worker.id})"><b>${escapeHtml(worker.name)}</b><small>${escapeHtml(worker.jobTitle||'—')}</small></button></td>
      <td>${escapeHtml(worker.dept||'—')}</td>
      <td><b>${escapeHtml(shift?`${shift.start} – ${shift.end}`:'Bez plana')}</b><small>${escapeHtml(shift?.name||'')}</small></td>
      <td>${escapeHtml(record?.start||'—')}</td>
      <td>${escapeHtml(record?.end||'—')}</td>
      <td>${record?.start?formatMinutes(worked):'—'}</td>
      <td><span class="record-balance ${balance===null?'neutral':balance<0?'negative':'positive'}">${balance===null?'—':formatSignedMinutes(balance)}</span></td>
      <td>${statusHtml(status,pill)}</td>
      <td>${anomalyHtml(anomaly,escapeHtml)}</td>
      <td>${record?`<button class="table-detail-btn" data-bss-action="openAttendanceRecord(${record.id})" aria-label="Otvori evidenciju za ${escapeHtml(worker.name)}">Otvori</button>`:'<span class="small-muted">Bez zapisa</span>'}</td>
    </tr>`).join('');
    const data=metrics(filtered);
    return `<section class="card table-card attendance-operational-card" id="attendanceDaily" tabindex="-1">
      <header class="table-card-heading"><div><h2>Dnevna evidencija</h2><p>${escapeHtml(isoLabel(today))}</p></div></header>
      ${renderKpis(filter,rows)}
      <div class="table-wrap"><table class="attendance-operational-table"><thead><tr><th>Šifra</th><th>Ime i prezime</th><th>Odjel</th><th>Planirano</th><th>Dolazak</th><th>Odlazak</th><th>Odrađeno</th><th>Saldo</th><th>Status</th><th>Anomalija</th><th></th></tr></thead><tbody>${body||'<tr><td colspan="11"><div class="empty-state">Nema radnika za odabrani dnevni filtar.</div></td></tr>'}</tbody></table></div>
      <div class="table-summary"><span>${filtered.length} prikazano · ${data.anomaly} anomalija</span><span>Izvorni attendance zapisi ostaju nepromijenjeni.</span></div>
    </section>`;
  }

  function setFilter(next){
    if(!['all','present','missing','absent','anomaly'].includes(next))return false;
    activeFilter=next;
    return true;
  }

  function render(context){
    const rows=dailyRows(context);
    return renderTable(activeFilter,rows,context);
  }

  let historyScope=null;
  let selectedHistoryId=null;
  let dailyOpen=false;

  function historyDetail(record,context){
    const {escapeHtml,isoLabel,workerById,shiftById,pill,pendingCorrectionFor}=context;
    const worker=workerById(record.workerId);
    const shift=shiftById(worker?.shiftId);
    return `<button type="button" class="btn secondary attendance-history-back" data-bss-action="closeAttendanceHistoryDetail()">Natrag na zapise</button>
      <article class="card attendance-history-record">
        <header class="card-heading"><div><h3>${escapeHtml(worker?.name||'Radnik')}</h3>
          <p>${escapeHtml(isoLabel(record.date))} · ${escapeHtml(worker?.dept||'—')}</p></div>${pill(record.status)}</header>
        <table class="attendance-time-comparison" aria-label="Planirana i zabilježena vremena">
          <thead><tr><th scope="col">Vrijeme</th><th scope="col">Planirano</th><th scope="col">Zabilježeno</th></tr></thead>
          <tbody>
            <tr><th scope="row">Dolazak</th><td>${escapeHtml(shift?.start||'—')}</td><td>${escapeHtml(record.start||'—')}</td></tr>
            <tr><th scope="row">Odlazak</th><td>${escapeHtml(shift?.end||'—')}</td><td>${escapeHtml(record.end||'—')}</td></tr>
          </tbody>
        </table>
        ${pendingCorrectionFor(record)?'<p class="pending-note">Korekcija čeka odluku.</p>':''}
        <button type="button" class="btn" data-bss-action="openAttendanceRecord(${record.id})">Otvori cijeli zapis</button>
      </article>`;
  }

  function history(context){
    const {records,scope,workerById,isoLabel,pill,escapeHtml}=context;
    if(scope!==historyScope){
      historyScope=scope;
      selectedHistoryId=null;
    }
    const activeRecord=records.find(record=>record.id===selectedHistoryId);
    const detail=activeRecord||records[0];
    if(!detail)return '<p class="card empty-state">Nema zapisa za odabrane kriterije.</p>';
    return `<div class="attendance-history-workspace" data-detail-open="${Boolean(activeRecord)}">
      <ul class="attendance-history-list" aria-label="Zapisi radnog vremena">${records.map(record=>`<li>
        <button type="button" id="attendanceHistory-${record.id}" class="attendance-history-choice" aria-pressed="${record.id===detail.id}"
          data-bss-action="selectAttendanceHistory(${record.id})">
          <time datetime="${escapeHtml(record.date)}">${escapeHtml(isoLabel(record.date,false))}</time>
          <span><b>${escapeHtml(workerById(record.workerId)?.name||'Radnik')}</b><small>${escapeHtml(record.start||'—')} – ${escapeHtml(record.end||'—')}</small></span>
          ${pill(record.status)}
        </button>
      </li>`).join('')}</ul>
      <section id="attendanceHistoryDetail" class="attendance-history-detail" aria-label="Odabrani zapis" tabindex="-1">${historyDetail(detail,context)}</section>
    </div>`;
  }

  function moveHistorySelection(id,next){
    if(!root.document.getElementById(`attendanceHistory-${id}`))return;
    const list=root.document.querySelector('.attendance-history-list');
    const content=root.document.getElementById('content');
    const listTop=list.scrollTop;
    const contentTop=content.scrollTop;
    selectedHistoryId=next;
    root.render();
    root.document.getElementById('content').scrollTop=contentTop;
    const nextList=root.document.querySelector('.attendance-history-list');
    if(nextList)nextList.scrollTop=listTop;
    const panel=root.document.getElementById('attendanceHistoryDetail');
    const button=root.document.getElementById(`attendanceHistory-${id}`);
    const target=next!==null&&root.matchMedia?.('(max-width:760px)').matches?panel:button;
    target?.focus({preventScroll:true});
    target?.scrollIntoView?.({block:'nearest'});
  }

  function daily(context){
    return `<details class="attendance-daily-disclosure" ${dailyOpen?'open':''}>
      <summary>Današnji dolasci i odlasci</summary>${render(context)}
    </details>`;
  }

  function workspace(context){
    const {title,heading,monthLabel,attendanceView,attendanceFilters,escapeHtml,counts,departmentOptions,statusOptions,dailyContext,historyContext,tableHtml}=context;
    const dailyHtml=daily(dailyContext);
    const historyHtml=history(historyContext);
    const tabs=[['review','Za provjeru'],['active','Aktivni danas'],['all','Svi zapisi']];
    return `${title(heading,monthLabel)}
      <div class="attendance-filter-card"><div class="filter-bar">
        <label>Radnik<input id="attSearch" placeholder="Traži po imenu" value="${escapeHtml(attendanceFilters.search)}"></label>
        <label>Mjesec<input id="attMonth" type="month" value="${attendanceFilters.month}"></label>
        <label>Odjel<select id="attDept">${departmentOptions(attendanceFilters.department)}</select></label>
        <label>Status<select id="attStatus">${statusOptions(attendanceFilters.status)}</select></label>
        <div class="filter-actions"><button class="btn" data-bss-action="applyAttendanceFilters()">Primijeni</button><button class="btn secondary" data-bss-action="clearAttendanceFilters()">Očisti</button></div>
      </div></div>
      ${dailyHtml}
      <section id="attendanceRecords" class="attendance-history" tabindex="-1" aria-labelledby="attendanceHistoryTitle">
        <div class="attendance-history-heading"><h2 id="attendanceHistoryTitle">Povijest evidencije</h2></div>
        <div class="attendance-tabs" role="group" aria-label="Prikaz povijesti evidencije">
          ${tabs.map(([key,label])=>`<button class="${attendanceView===key?'active':''}" aria-pressed="${attendanceView===key}" data-bss-action="setAttendanceView('${key}')">${label} <span>${counts[key]}</span></button>`).join('')}
        </div>
        ${historyHtml}
        <details class="attendance-history-table"><summary>Tablični pregled</summary>
          ${tableHtml}
        </details>
      </section>`;
  }

  root.document?.addEventListener('toggle',event=>{
    if(event.target.isConnected&&event.target.matches?.('.attendance-daily-disclosure'))dailyOpen=event.target.open;
  },true);
  root.selectAttendanceHistory=id=>moveHistorySelection(id,id);
  root.closeAttendanceHistoryDetail=()=>{
    if(selectedHistoryId!==null)moveHistorySelection(selectedHistoryId,null);
  };
  const attendanceOperational=Object.freeze({dailyRows,metrics,filterRows,setFilter,render,workspace,recordSourceLabel});
  const views=Object.freeze({...root.BSSCore?.views,attendanceOperational});
  root.BSSCore=Object.freeze({...root.BSSCore,views});
  root.setAttendanceDailyFilter=next=>{
    if(!attendanceOperational.setFilter(next)||typeof root.render!=='function')return;
    dailyOpen=true;
    root.render();
    root.document.querySelector('.attendance-op-kpi[aria-pressed="true"]')?.focus({preventScroll:true});
  };

  if(typeof module==='object'&&module.exports)module.exports=attendanceOperational;
})(typeof globalThis==='object'?globalThis:window);
