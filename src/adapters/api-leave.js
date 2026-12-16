/* global $, BSS_API, BSS_API_STATE, BSS_VIEWS, apiLoading: writable, currentRole, currentWorker,
          escapeHtml, formatMinutes, logged, rangeLabel, showModal, state, toast, workerById */
(function registerApiLeave(root){
  'use strict';

  const typeCodes={'Godišnji odmor':'annual_leave','Slobodan dan':'free_day','Korištenje prekovremenih':'overtime_time_off'};
  let hooks;

  function formError(message){
    return BSS_VIEWS.approvalsOperational.leaveRequestError(message);
  }

  async function submitVacationRequest(){
    const form=$('#modal.open .leave-form-card'),workerId=currentWorker().apiId;
    if(currentRole!=='worker'||!form||!workerId)return;
    const type=$('#vacType').value;
    const sameForm=()=>form===$('#modal.open .leave-form-card')&&currentWorker().apiId===workerId;
    const start=$('#vacStart'),end=$('#vacEnd');
    const body={typeCode:typeCodes[type]||'annual_leave',startDate:start.value,endDate:end.value,note:$('#vacNote')?.value.trim()||undefined};
    const overtime=body.typeCode==='overtime_time_off';
    if((state.coveredLeaveRequests||overtime)&&(!body.startDate||!body.endDate||!start.checkValidity()||!end.checkValidity())){
      return formError('Datumi su izvan dopuštenog razdoblja.');
    }
    if(overtime&&$('#vacOvertimeUnit').value==='hours'){
      const hours=$('#vacOvertimeHours'),minutes=$('#vacOvertimeMinutes');
      const total=Number(hours.value)*60+Number(minutes.value);
      if(!hours.checkValidity()||!minutes.checkValidity()||!Number.isInteger(total)||total<=0){
        return formError('Upiši valjane sate i minute.');
      }
      body.endDate=body.startDate;
      body.overtimeMinutes=total;
    }
    let saved,showConfirmation;
    await hooks.mutate(async()=>{
      saved=state.coveredLeaveRequests&&body.typeCode==='annual_leave'
        ?await root.BSSCoveredLeave.submit(body,workerId)
        :await BSS_API.post('/leave-requests',body);
      showConfirmation=sameForm();
      if(showConfirmation)hooks.submitted(saved.status);
    },undefined,message=>sameForm()&&formError(message));
    if(!saved||!showConfirmation||!$('#submittedLeaveRequest')||currentWorker().apiId!==workerId)return;
    const request=state.requests.find(item=>item.apiId===(saved.requestId||saved.id))||
      {type,start:body.startDate,end:body.endDate,status:BSS_API_STATE.requestLabels[saved.status]};
    BSS_VIEWS.approvalsOperational.showSubmittedLeaveRequest(request,rangeLabel,saved.status==='pending'?saved.years:undefined);
  }

  async function decideRequest(id,status,noteOverride=''){
    const request=state.requests.find(item=>item.id===Number(id));
    const decision={
      'Odobreno':['approve','Zahtjev je odobren.'],
      'Odbijeno':['reject','Zahtjev je odbijen.'],
      'Poništeno':['revoke-overtime','Odobreno korištenje je opozvano.']
    }[status];
    if(!request||!decision||!['admin','manager'].includes(currentRole))return;
    const [path,message]=decision;
    const note=noteOverride||$('#requestDecisionNote')?.value.trim()||'';
    if(path!=='approve'&&!note){toast('Upiši razlog odluke.');return;}
    await hooks.mutate(()=>BSS_API.post(`/leave-requests/${request.apiId}/${path}`,{note},hooks.revision(request.revision)),message);
  }

  async function cancelVacationRequest(id){
    const request=state.requests.find(item=>item.id===Number(id));
    if(!request||currentRole!=='worker')return;
    await hooks.mutate(()=>BSS_API.post(`/leave-requests/${request.apiId}/cancel`,undefined,hooks.revision(request.revision)),'Zahtjev je poništen.');
  }

  function openOvertimeRevoke(id){
    const request=state.requests.find(item=>item.id===Number(id));
    if(!['admin','manager'].includes(currentRole)||!request||request.status!=='Odobreno'||!request.overtimeMinutes)return;
    const modal=$('#modal');
    modal.innerHTML=`<div class="modal-card">
      <div class="modal-head"><h2>Opozovi korištenje prekovremenih</h2><button class="close-btn" type="button" aria-label="Zatvori" data-bss-action="closeModal()">×</button></div>
      <p>Na konto se vraća ${formatMinutes(request.overtimeMinutes)}.</p>
      <div class="form"><label>Razlog opoziva<textarea id="requestDecisionNote" rows="3" maxlength="1000"></textarea></label></div>
      <div class="btns"><button class="btn red" type="button" data-bss-action="decideRequest(${request.id},'Poništeno')">Opozovi</button><button class="btn secondary" type="button" data-bss-action="closeModal()">Odustani</button></div>
    </div>`;
    showModal(modal,$('#requestDecisionNote'));
  }

  async function openOvertimeBank(id){
    const worker=workerById(id);
    if(!worker?.apiId||!state.overtimeBankEnabled||!['admin','manager'].includes(currentRole))return;
    const epoch=hooks.authenticationEpoch();
    try{
      const bank=await BSS_API.get(`/workers/${worker.apiId}/overtime-bank`);
      if(epoch!==hooks.authenticationEpoch()||!logged||worker.apiId!==workerById(id)?.apiId)return;
      const modal=$('#modal');
      modal.innerHTML=BSS_VIEWS.approvalsOperational.overtimeBankDialog({
        worker,bank,editable:currentRole==='admin'&&worker.active,escapeHtml,formatMinutes
      });
      showModal(modal,$('#overtimeReference'));
    }catch(error){if(epoch===hooks.authenticationEpoch())toast(hooks.message(error));}
  }

  async function recordOvertimeSettlement(id){
    const worker=workerById(id),errorElement=$('#overtimeBankError');
    if(currentRole!=='admin'||!worker?.apiId||!errorElement||apiLoading)return;
    const reference=$('#overtimeReference'),minutes=$('#overtimeCreditMinutes'),disposition=$('#overtimeDisposition');
    const showError=message=>{errorElement.hidden=false;errorElement.textContent=message;};
    if(reference.value.trim().length<3||!minutes.checkValidity())return showError('Upiši referencu i odobrene minute.');
    apiLoading=true;
    try{
      await BSS_API.post(`/workers/${worker.apiId}/overtime-settlements`,{
        approvalReference:reference.value.trim(),minutes:Number(minutes.value),disposition:disposition.value
      });
      if(errorElement===$('#overtimeBankError'))await openOvertimeBank(id);
    }catch(error){showError(hooks.message(error));}
    finally{apiLoading=false;}
  }

  root.BSSApiLeave=Object.freeze({
    configure:dependencies=>{hooks=dependencies;},
    submitVacationRequest,decideRequest,cancelVacationRequest,openOvertimeRevoke,openOvertimeBank,recordOvertimeSettlement
  });
})(typeof globalThis==='object'?globalThis:window);
