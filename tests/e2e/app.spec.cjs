/* global state, correctionDraft */
const {test,expect}=require('@playwright/test');
const {AxeBuilder}=require('@axe-core/playwright');

test.beforeEach(async({page})=>{
  await page.addInitScript(()=>{
    const nativeFetch=globalThis.fetch.bind(globalThis);
    globalThis.fetch=(input,init)=>{
      const requestUrl=typeof input==='string'||input instanceof URL?String(input):input.url;
      const url=new URL(requestUrl,globalThis.location.href);
      const method=(init?.method||(typeof input==='object'&&input?.method)||'GET').toUpperCase();
      if(method==='GET'&&url.origin===globalThis.location.origin&&url.pathname==='/api/v1/me'){
        return Promise.resolve(new Response(JSON.stringify({
          code:'DEMO_MODE',
          message:'Frontend-only E2E nema backend sesiju.'
        }),{status:404,headers:{'Content-Type':'application/json'}}));
      }
      return nativeFetch(input,init);
    };
  });
});

function trackErrors(page){
  const errors=[];
  page.on('pageerror',error=>errors.push(`page: ${error.message}`));
  page.on('console',message=>{if(message.type()==='error')errors.push(`console: ${message.text()}`);});
  page.on('requestfailed',request=>errors.push(`request: ${request.url()} · ${request.failure()?.errorText||'failed'}`));
  return errors;
}

async function loginAs(page,role){
  await page.goto('/');
  await page.locator('#loginRole').selectOption(role);
  await page.locator('[data-bss-action="login()"]').click();
  await page.locator('#content .screen').waitFor({state:'visible'});
}

async function seriousAxeViolations(page){
  const result=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa']).analyze();
  return result.violations.filter(violation=>['serious','critical'].includes(violation.impact));
}

for(const role of ['admin','manager','worker','accountant']){
  test(`${role} otvara svaki dopušteni ekran bez greške i overflowa`,async({page},testInfo)=>{
    const mobile=testInfo.project.name==='mobile-chromium';
    const widths=mobile?[390,360]:[1366];
    await page.emulateMedia({colorScheme:'light'});
    const errors=trackErrors(page);
    await loginAs(page,role);
    const screens=await page.evaluate(()=>window.allowedScreens());
    expect(screens.length).toBeGreaterThanOrEqual(3);
    for(const width of widths){
      await page.setViewportSize({width,height:768});
      for(const screen of screens){
        await page.evaluate(value=>window.navigate(value),screen);
        await expect(page.locator('#content .screen')).toBeVisible();
        await expect(page.locator('#content')).toHaveCSS('background-color','rgb(240, 243, 246)');
        const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
        expect(overflow,`${role}/${screen} na ${width}px ima horizontalni overflow`).toBeLessThanOrEqual(1);
      }
    }
    const restricted=await page.evaluate(()=>({
      workers:window.allowedScreens().includes('workers'),
      settings:window.allowedScreens().includes('settings'),
      roles:window.allowedScreens().includes('roles')
    }));
    if(role==='worker'||role==='accountant')expect(restricted).toEqual({workers:false,settings:false,roles:false});
    expect(errors).toEqual([]);
  });
}

test('radna početna otvara točan današnji zapis i vraća fokus na radnju',async({page})=>{
  await page.emulateMedia({colorScheme:'light'});
  await loginAs(page,'worker');
  const shift=page.getByRole('region',{name:'Moja smjena'});
  await expect(shift.locator('dt')).toHaveText(['Dolazak','Odlazak','Evidentirano']);
  const open=shift.getByRole('button',{name:'Otvori današnji zapis'});
  await expect(open).toHaveCSS('background-color','rgb(21, 70, 165)');
  await expect(page.locator('.topbar .mini-logo')).toHaveCSS('background-color','rgb(23, 33, 43)');
  const attendance=await page.evaluate(()=>state.records.find(record=>record.workerId===window.currentWorker().id&&record.date==='2026-07-10'));
  expect(attendance).toBeDefined();
  await open.click();
  const dialog=page.getByRole('dialog',{name:'Ivan Horvat'});
  await expect(dialog).toContainText('10. 07. 2026.');
  await expect(dialog.locator('.record-detail-grid')).toContainText(attendance.start);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
});

test('povijest evidencije prikazuje odabrani zapis i na mobitelu vraća fokus na isti red',async({page},testInfo)=>{
  const mobile=testInfo.project.name==='mobile-chromium';
  await page.setViewportSize({width:mobile?360:1366,height:768});
  await loginAs(page,'admin');
  await page.evaluate(()=>window.navigate('attendance'));
  const list=page.getByRole('list',{name:'Zapisi radnog vremena'});
  const record=list.getByRole('button',{name:/Marko Marić/}).first();
  const detail=page.getByRole('region',{name:'Odabrani zapis'});
  await record.click();
  await expect(detail.getByRole('heading',{name:'Marko Marić'})).toBeVisible();
  await expect(detail.getByRole('table',{name:'Planirana i zabilježena vremena'})).toBeVisible();
  await detail.getByRole('button',{name:'Otvori cijeli zapis'}).click();
  await expect(page.getByRole('dialog',{name:'Marko Marić'})).toBeVisible();
  await page.keyboard.press('Escape');
  if(mobile){
    await expect(list).toBeHidden();
    await detail.getByRole('button',{name:'Natrag na zapise'}).click();
    await expect(detail).toBeHidden();
  }else{
    await expect(list).toBeVisible();
    await expect(record).toHaveAttribute('aria-pressed','true');
  }
  if(mobile)await expect(record).toBeFocused();
});

test('admin vidi cijelu firmu, a radnik samo svoj godišnji kalendar',async({page})=>{
  await loginAs(page,'admin');
  await page.evaluate(()=>window.navigate('vacations'));
  await expect(page.locator('.section-title h1')).toHaveText('Godišnji');
  await expect(page.locator('.department-capacity-table')).toBeVisible();
  await expect(page.locator('.vacation-balance-table')).toContainText('Marko Marić');
  await page.evaluate(()=>window.logout());
  await page.locator('#loginRole').selectOption('worker');
  await page.locator('[data-bss-action="login()"]').click();
  await page.evaluate(()=>window.navigate('vacations'));
  await expect(page.locator('.section-title h1')).toHaveText('Moj godišnji');
  await expect(page.locator('.department-capacity-table,.vacation-balance-table,.calendar-filter')).toHaveCount(0);
  await expect(page.locator('#content')).not.toContainText('Marko Marić');
  await expect(page.locator('#content')).not.toContainText('Petra Novak');
  await expect(page.locator('.personal-requests-table thead')).not.toContainText('Radnik');
});

test('operativni pregled koristi četiri pokazatelja, tablice i XLSX kao glavni izvoz',async({page})=>{
  await loginAs(page,'admin');
  await expect(page.locator('.home-summary-strip .home-summary-item')).toHaveCount(4);
  await expect(page.locator('.weekly-chart')).toHaveCount(0);
  await expect(page.locator('.weekly-attendance-table tbody tr')).toHaveCount(5);
  for(const [screen,selector] of [
    ['workers','.workers-table'],
    ['shifts','.shifts-table'],
    ['requests','.requests-table'],
    ['corrections','.corrections-table'],
    ['audit','.audit-table']
  ]){
    await page.evaluate(value=>window.navigate(value),screen);
    await expect(page.locator(selector)).toBeVisible();
  }
  await page.evaluate(()=>window.navigate('vacations'));
  await expect(page.locator('.year-calendar .month-card')).toHaveCount(12);
  await expect(page.locator('.vacation-summary-card')).toHaveCount(0);
  await expect(page.locator('.department-capacity-table')).toBeVisible();
  await page.evaluate(()=>window.navigate('reports'));
  const exportButtons=page.locator('.report-export .btns button');
  await expect(exportButtons.nth(0)).toContainText('XLSX');
  await expect(exportButtons.nth(1)).toContainText('PDF');
  await expect(exportButtons.nth(2)).toContainText('Tehnički CSV');
});

test('radnik ima osobni mjesečni pregled i stanje godišnjeg s pripadajućim akcijama',async({page})=>{
  await loginAs(page,'worker');
  await page.evaluate(()=>window.navigate('mytime'));
  await expect(page.locator('.mytime-summary-card')).toBeVisible();
  await expect(page.getByRole('combobox',{name:'Mjesec — mjesec',exact:true})).toBeVisible();
  await expect(page.getByRole('spinbutton',{name:'Mjesec — godina',exact:true})).toBeVisible();
  await expect(page.locator('.mytime-summary-grid>button>span')).toHaveText(['Odrađeno','Planirano','Saldo','Za provjeru']);
  await page.locator('.mytime-summary-grid').getByRole('button',{name:/Odrađeno/}).click();
  await expect(page.locator('#myTimeRecords')).toBeFocused();
  await expect(page.locator('.attendance-kpis')).toHaveCount(0);
  await expect(page.getByRole('combobox',{name:'Datum — mjesec',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Pošalji zahtjev',exact:true})).toBeVisible();
  expect(await seriousAxeViolations(page)).toEqual([]);

  await page.evaluate(()=>window.navigate('vacations'));
  await expect(page.locator('.vacation-balance-visual')).toHaveAttribute('aria-label',/iskorišteno.*planirano.*raspoloživo/);
  await expect(page.locator('.vacation-balance-grid>button>span')).toHaveText(['Iskorišteno','Planirano','Preostalo','Raspoloživo']);
  await expect(page.locator('.vacation-summary-card,.vacation-balance-table')).toHaveCount(0);
  expect(await seriousAxeViolations(page)).toEqual([]);
  await page.locator('.vacation-balance-grid').getByRole('button',{name:/Planirano/}).click();
  await expect(page.locator('.request-tabs button.active')).toContainText('Na čekanju');
  await expect(page.locator('#content')).not.toContainText('Marko Marić');
});

test('Moji sati zadržavaju odabran dan pri suženju sadržaja i otvaraju korekciju tog datuma',async({page},testInfo)=>{
  const errors=trackErrors(page);
  await loginAs(page,'worker');
  await page.evaluate(()=>window.navigate('mytime'));
  const workspace=page.locator('#myTimeRecords');
  const picker=page.getByRole('combobox',{name:'Odaberi dan',exact:true});
  const detail=page.locator('.mytime-day-detail');
  const width=await workspace.evaluate(element=>element.clientWidth);
  if(width>535){
    await expect(picker).toBeHidden();
    await workspace.locator('#myTimeDay-5').click();
    await expect(workspace.locator('#myTimeDay-5')).toBeFocused();
    await page.addStyleTag({content:'#myTimeRecords{max-inline-size:480px}'});
    await expect(picker).toBeVisible();
    await expect(picker).toHaveValue('5');
  }else{
    await expect(picker).toBeVisible();
  }
  const target=await picker.locator('option').evaluateAll(options=>options.find(option=>option.value!=='5').value);
  await picker.selectOption(target);
  await expect(picker).toBeFocused();
  await picker.selectOption('5');
  await expect(workspace.locator('.mytime-day-button:visible')).toHaveCount(0);
  await expect(detail.locator('h3')).toContainText(/10[.] 07[.] 2026/);
  await expect(detail).not.toContainText(/Marko Marić|Petra Novak/);
  expect(await seriousAxeViolations(page)).toEqual([]);
  await page.screenshot({path:testInfo.outputPath('moji-sati-uzi-prikaz.png')});
  await detail.getByRole('button',{name:'Zatraži korekciju',exact:true}).click();
  await expect(page.locator('#corrDate')).toHaveValue('2026-07-10');
  await expect(page.locator('#corrStart')).toHaveValue('07:42');
  await expect(page.locator('#corrReason')).toBeFocused();
  expect(errors).toEqual([]);
});

test('četiri dashboard KPI-ja otvaraju točne filtrirane preglede',async({page})=>{
  await loginAs(page,'admin');
  await page.locator('[data-kpi="present"]').click();
  await expect(page.locator('.tabs .active')).toContainText('Prisutni');
  await page.evaluate(()=>window.navigate('home'));
  await page.locator('[data-kpi="review"]').click();
  await expect(page.locator('.attendance-tabs button.active')).toContainText('Za provjeru');
  await page.evaluate(()=>window.navigate('home'));
  await page.locator('[data-kpi="absent"]').click();
  await expect(page.locator('.tabs .active')).toContainText('Odsutni danas');
  await page.evaluate(()=>window.navigate('home'));
  await page.locator('[data-kpi="pending"]').click();
  await expect(page.locator('.request-tabs button.active')).toContainText('Na čekanju');
});

test('zajednički godišnji prikazuje samo odobrena razdoblja bez privatnih podataka',async({page})=>{
  await loginAs(page,'admin');
  await page.evaluate(()=>window.navigate('sharedLeave'));
  await expect(page.locator('.section-title h1')).toHaveText('Kalendar');
  await expect(page.locator('.scope-switch button')).toHaveCount(3);
  await page.getByRole('button',{name:'Organizacija',exact:true}).click();
  await expect(page.locator('.shared-leave-table tbody tr')).toHaveCount(5);
  await expect(page.locator('.shared-leave-table th')).toHaveCount(3);
  const content=await page.locator('#content').innerText();
  expect(content).not.toMatch(/Obiteljski odmor|Privatne obveze|Glavni godišnji|Bolovanje/);
  expect(await seriousAxeViolations(page)).toEqual([]);
});

test('tema i svih sedam CSS slojeva rade nakon ponovnog učitavanja',async({page})=>{
  await loginAs(page,'admin');
  await page.evaluate(()=>window.toggleTheme());
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  const css=await page.evaluate(()=>{
    const imported=[];
    for(const sheet of document.styleSheets){
      for(const rule of [...sheet.cssRules]){
        if(rule.styleSheet?.href)imported.push(new URL(rule.styleSheet.href).pathname);
      }
    }
    return {
      imported,
      accent:getComputedStyle(document.documentElement).getPropertyValue('--bss-color-accent-text').trim(),
      legacy:getComputedStyle(document.documentElement).getPropertyValue('--teal').trim()
    };
  });
  for(const layer of ['base','layouts','components','screens','navigation','themes','responsive']){
    expect(css.imported).toContain(`/styles/${layer}.css`);
  }
  expect(css.accent).not.toBe('');
  expect(css.legacy).toBe('');
});

for(const theme of ['light','dark']){
  test(`statusi dnevne evidencije imaju čitljiv kontrast (${theme})`,async({page})=>{
    await page.addInitScript(value=>localStorage.setItem('bss-theme-v1',value),theme);
    await loginAs(page,'admin');
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
    await page.evaluate(()=>window.navigate('attendance'));
    await page.getByText('Današnji dolasci i odlasci',{exact:true}).click();
    await expect(page.getByRole('heading',{name:'Dnevna evidencija',exact:true})).toBeVisible();
    const selector='#attendanceDaily td:nth-child(9) .pill.gray';
    const statuses=page.locator(selector);
    for(const text of ['Bez dolaska','Odsutan']){
      const status=statuses.and(page.getByText(text,{exact:true})).first();
      await status.scrollIntoViewIfNeeded();
      await expect(status).toBeInViewport();
    }
    const result=await new AxeBuilder({page}).include(selector).withRules(['color-contrast']).analyze();
    expect(result.violations).toEqual([]);
    expect(result.passes.flatMap(rule=>rule.nodes)).toHaveLength(await statuses.count());
  });
}

for(const theme of ['light','dark']){
test(`ključne aplikacijske stranice nemaju ozbiljne axe povrede (${theme})`,async({page})=>{
  await page.addInitScript(value=>localStorage.setItem('bss-theme-v1',value),theme);
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
  expect(await seriousAxeViolations(page)).toEqual([]);
  await page.locator('#loginRole').selectOption('admin');
  await page.locator('[data-bss-action="login()"]').click();
  await page.locator('#content .screen').waitFor({state:'visible'});
  expect(await seriousAxeViolations(page)).toEqual([]);
});

test(`Design System i Brand Book učitavaju se bez ozbiljnih axe povreda (${theme})`,async({page})=>{
  await page.addInitScript(value=>localStorage.setItem('bss-theme-v1',value),theme);
  await page.goto('/design-system/');
  await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
  await expect(page.locator('h1')).toHaveText('BSS Design System v1.0');
  expect(await seriousAxeViolations(page)).toEqual([]);
  await page.goto('/brand-book/');
  await expect(page.locator('h1')).toHaveText('Jasan sustav za stvaran rad.');
  expect(await seriousAxeViolations(page)).toEqual([]);
});
}

test('pomoć se skriva, pamti, ponovno otvara i vraća uz tipkovnicu',async({page})=>{
  const errors=trackErrors(page);
  await loginAs(page,'worker');
  await expect(page.locator('.screen-help p')).toBeVisible();
  await page.getByRole('button',{name:'Sakrij kratku uputu za ovaj ekran'}).click();
  await expect(page.locator('.screen-help p')).toHaveCount(0);
  await page.reload();
  await page.locator('#loginRole').selectOption('worker');
  await page.locator('[data-bss-action="login()"]').click();
  await expect(page.locator('.screen-help p')).toHaveCount(0);
  const opener=page.getByRole('button',{name:'Pomoć za ovaj ekran'});
  await opener.click();
  await expect(page.locator('#modal')).toHaveAttribute('aria-hidden','false');
  expect(await seriousAxeViolations(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
  await opener.click();
  await page.getByRole('button',{name:'Prikaži kratku uputu'}).click();
  await expect(page.locator('.screen-help p')).toBeVisible();
  await expect(opener).toBeFocused();
  expect(await seriousAxeViolations(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test('radnik nakon slanja odmah vidi potvrdu i status zahtjeva za odsutnost',async({page},testInfo)=>{
  if(testInfo.project.use.isMobile)await page.setViewportSize({width:454,height:312});
  await loginAs(page,'worker');
  const open=page.getByRole('button',{name:'Novi zahtjev',exact:true});
  await expect(open).toBeInViewport();
  await open.click();
  const dialog=page.getByRole('dialog',{name:'Novi zahtjev',exact:true});
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('#vacType')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
  await open.click();
  await page.locator('#vacType').selectOption('Slobodan dan');
  await page.locator('#vacNote').fill('Ogledni zahtjev');
  await page.getByRole('button',{name:'Pošalji zahtjev',exact:true}).click();
  await expect(dialog).toBeHidden();
  const confirmation=page.locator('#submittedLeaveRequest');
  await expect(confirmation).toBeFocused();
  await expect(confirmation).toBeInViewport({ratio:1});
  const confirmationIsUnobstructed=await confirmation.evaluate(element=>{
    const details=element.querySelector('span');
    return [...details.getClientRects()].every(({left,top,width,height})=>
      details.contains(document.elementFromPoint(left+width/2,top+height/2)));
  });
  expect(confirmationIsUnobstructed).toBe(true);
  await expect(confirmation).toContainText(/Zahtjev je poslan.*Slobodan dan.*Na čekanju/);
  await expect(page.locator('tr.leave-request-row').filter({hasText:'Ogledni zahtjev'})).toHaveAttribute('data-status','Na čekanju');
});

test('knjigovođa vidi kamo vode sati i zadnji izvoz',async({page},testInfo)=>{
  await loginAs(page,'accountant');
  const hours=page.getByRole('button',{name:/Završeni sati u mjesecu/});
  await expect(hours).toContainText(/\d+:\d\d h/);
  await expect(hours).toContainText('Mjesečni izvještaj');
  if(!testInfo.project.use.isMobile){
    await hours.hover();
    await expect(page.locator('#accountant-hint-hours')).toBeVisible();
  }
  await hours.focus();
  await expect(page.locator('#accountant-hint-hours')).toBeVisible();
  await hours.press('Enter');
  await expect(page.locator('.section-title h1')).toHaveText('Izvještaji');
  await expect(page.locator('#reportMonth')).toHaveValue('2026-07');
  await page.evaluate(()=>window.navigate('home'));
  await page.getByRole('button',{name:/Posljednji izvoz/}).click();
  await expect(page.locator('.report-history')).toBeFocused();
});

test('korekcija traži obrazloženje i prikazuje odgovor radniku',async({page})=>{
  await loginAs(page,'admin');
  // This synthetic fixture belongs to the worker used in the second half.
  await page.evaluate(()=>{state.corrections.find(item=>item.id===1).workerId=1;window.render();});
  await page.evaluate(()=>window.navigate('corrections'));
  await page.locator('[data-bss-action="openCorrectionDecision(1,\'Odbijeno\')"]').click();
  await page.getByRole('button',{name:'Potvrdi odbijanje'}).click();
  await expect(page.locator('#correctionDecisionNote')).toBeFocused();
  await page.locator('#correctionDecisionNote').fill('Vrijeme odjave treba potvrditi s voditeljem.');
  expect(await seriousAxeViolations(page)).toEqual([]);
  await page.getByRole('button',{name:'Potvrdi odbijanje'}).click();
  await page.evaluate(()=>{window.switchRole('worker');window.navigate('corrections');});
  await expect(page.locator('[data-correction-id="1"]')).toContainText('Vrijeme odjave treba potvrditi s voditeljem.');
  await expect(page.locator('[data-correction-id="1"]')).toContainText('Odbijeno');
  expect(await seriousAxeViolations(page)).toEqual([]);
});

test('osobni sandučić ima filtre, čitljiv prikaz i pristup samo dopuštenim ulogama',async({page})=>{
  const errors=trackErrors(page);await loginAs(page,'worker');await page.evaluate(()=>window.navigate('documents'));
  await expect(page.locator('.section-title h1')).toHaveText('Moji dokumenti');
  await expect(page.locator('.document-row')).toHaveCount(2);
  await expect(page.getByRole('button',{name:'Novi dokument'})).toHaveCount(0);
  await page.getByLabel('Vrsta dokumenta').selectOption('contract');await page.getByRole('button',{name:'Primijeni',exact:true}).click();
  await expect(page.locator('.document-row')).toHaveCount(1);await expect(page.locator('.document-row')).toContainText('Ugovor o radu');
  expect(await seriousAxeViolations(page)).toEqual([]);
  await page.evaluate(()=>{window.switchRole('manager');window.navigate('documents');});
  await expect(page.locator('.section-title h1')).not.toHaveText('Moji dokumenti');expect(errors).toEqual([]);
});

test.describe('document API UI fixture',()=>{
// Browser routing cannot intercept requests made by the service worker.
// Keep normal service-worker coverage in the separate application tests.
test.use({serviceWorkers:'block'});
test('dokument API sučelje: primatelj, nacrt, potvrda objave i preuzimanje PDF-a',async({page})=>{
  const errors=trackErrors(page);const docs=[];const id='00000000-0000-4000-8000-000000000010';const worker='00000000-0000-4000-8000-000000000005';
  await page.route(/\/api\/v1\/documents(?:[/?].*)?$/,async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;let data;
    if(path.endsWith('/config'))data={enabled:true,maxBytes:5242880};
    else if(path.endsWith('/recipients'))data={items:[{id:worker,name:'Synthetic Worker',code:'W-1'}]};
    else if(path.endsWith('/publish')){expect(req.headers()['if-match']).toBe('"1"');expect(req.postDataJSON()).toEqual({confirmed:true});docs[0].state='published';docs[0].revision='2';data=docs[0];}
    else if(path.endsWith('/download')){await route.fulfill({status:200,contentType:'application/pdf',headers:{'content-disposition':'attachment; filename="BSS-fixture.pdf"'},body:'%PDF-1.4\nfixture\n%%EOF'});return;}
    else if(req.method()==='POST'){const body=req.postDataJSON();expect(body.workerId).toBe(worker);expect(body.period).toBe('2026-10');docs.push({...body,id,workerName:'Synthetic Worker',workerCode:'W-1',state:'draft',revision:'1',bytes:25,createdAt:'2026-10-06T10:00:00Z',publishedAt:null});data=docs[0];}
    else data={items:docs,nextCursor:null};
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
  });
  await loginAs(page,'accountant');
  await page.evaluate(()=>{state.demoMode=false;window.navigate('documents');});
  await page.getByRole('button',{name:'Novi dokument'}).click();
  await page.getByLabel('Traži primatelja po imenu ili šifri').fill('Synthetic');await page.getByRole('button',{name:'Pronađi radnika'}).click();
  await page.getByRole('combobox',{name:'Primatelj',exact:true}).selectOption(worker);await page.getByLabel('Naziv dokumenta').fill('Platna lista 10/2026');
  await page.getByRole('combobox',{name:'Mjesec (obvezno za platnu listu) — mjesec',exact:true}).selectOption('10');
  await page.getByRole('spinbutton',{name:'Mjesec (obvezno za platnu listu) — godina',exact:true}).fill('2026');
  await page.getByLabel('PDF datoteka').setInputFiles({name:'fixture.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nfixture\n%%EOF')});
  expect(await seriousAxeViolations(page)).toEqual([]);await page.getByRole('button',{name:'Spremi nacrt'}).click();
  await expect(page.locator('.document-row')).toContainText('Nacrt');
  await page.getByRole('button',{name:'Pregledaj i objavi'}).click();await expect(page.locator('#modal')).toContainText('Synthetic Worker · W-1');
  expect(await seriousAxeViolations(page)).toEqual([]);await page.getByRole('button',{name:'Potvrdi objavu'}).click();
  await expect(page.locator('.document-row')).toContainText('Objavljeno');
  const downloadPromise=page.waitForEvent('download');await page.getByRole('button',{name:/Preuzmi PDF/}).click();const download=await downloadPromise;expect(download.suggestedFilename()).toBe('BSS-fixture.pdf');
  expect(errors).toEqual([]);
});
});

test('design audit: localized month, visible decisions and readable terminal in both themes',async({page},testInfo)=>{
  await loginAs(page,'worker');
  await expect(page.locator('.worker-summary-card')).toContainText('11 dana');
  await expect(page.locator('.topbar-meta')).toContainText('Demo datum: 10. 07. 2026.');
  await page.evaluate(()=>window.navigate('mytime'));
  await expect(page.getByRole('combobox',{name:'Mjesec — mjesec',exact:true})).toHaveValue('07');
  await page.getByRole('combobox',{name:'Mjesec — mjesec',exact:true}).selectOption({label:'lipanj'});
  await expect(page.locator('.mytime-summary-head h2')).toContainText('lipanj 2026.');
  await expect(page.locator('#myTimeMonth')).toHaveValue('2026-06');
  expect(await seriousAxeViolations(page)).toEqual([]);
  await page.screenshot({path:testInfo.outputPath('worker-localized.png')});
  await page.evaluate(()=>{window.switchRole('admin');window.navigate('requests');});
  const action=page.locator('.requests-table [data-bss-action^="openRequestDecision"]').first();
  const box=await action.boundingBox();expect(box).not.toBeNull();
  expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(page.viewportSize().width);
  await action.click();await expect(page.locator('.request-decision-modal')).toBeVisible();
  await page.getByRole('button',{name:'Odustani',exact:true}).click();
  await page.screenshot({path:testInfo.outputPath('requests-actions.png')});
  await page.evaluate(()=>window.navigate('terminal'));
  for(const theme of ['light','dark']){
    await page.evaluate(value=>{if(document.documentElement.dataset.theme!==value)window.toggleTheme();},theme);
    // Audit settled theme colors, not intermediate CSS-transition frames.
    await expect.poll(()=>page.evaluate(()=>document.getAnimations().filter(animation=>animation.constructor.name==='CSSTransition'&&animation.playState==='running').length)).toBe(0);
    const colors=await page.locator('.terminal-summary-card h2').evaluate(el=>({text:getComputedStyle(el).color,background:getComputedStyle(el.closest('.card')).backgroundColor}));
    expect(colors.text).not.toBe(colors.background);
    expect(await seriousAxeViolations(page)).toEqual([]);
    await page.screenshot({path:testInfo.outputPath(`terminal-${theme}.png`)});
  }
});

test('24-satni birači ne prikazuju AM/PM i čuvaju korekcije i noćne smjene',async({page},testInfo)=>{
  const errors=trackErrors(page);await loginAs(page,'worker');
  await page.evaluate(()=>window.navigate('corrections'));
  const hours=page.getByRole('combobox',{name:'Ispravan odlazak — sati',exact:true});
  const minutes=page.getByRole('combobox',{name:'Ispravan odlazak — minute',exact:true});
  await hours.selectOption('16');await minutes.selectOption('00');
  await expect(page.locator('#corrEnd')).toHaveValue('16:00');
  expect(await page.evaluate(()=>correctionDraft.end)).toBe('16:00');
  expect(await page.locator('.time-picker').allTextContents()).not.toEqual(expect.arrayContaining([expect.stringMatching(/AM|PM/)]));
  for(const theme of ['light','dark']){
    await page.evaluate(value=>{if(document.documentElement.dataset.theme!==value)window.toggleTheme();},theme);
    // Allow theme transitions to start before auditing settled colors.
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await expect.poll(()=>page.evaluate(()=>document.getAnimations().filter(animation=>animation.constructor.name==='CSSTransition'&&animation.playState==='running').length)).toBe(0);
    expect(await seriousAxeViolations(page)).toEqual([]);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  }
  await page.locator('.correction-form-card').screenshot({path:testInfo.outputPath('time-correction.png')});
  await page.evaluate(()=>{window.switchRole('admin');window.openShiftModal();});
  await page.getByLabel('Naziv',{exact:true}).fill('Ogledna noćna');
  await page.getByRole('combobox',{name:'Početak — sati',exact:true}).selectOption('18');
  await page.getByRole('combobox',{name:'Završetak — sati',exact:true}).selectOption('06');
  await expect(page.locator('#shiftStart')).toHaveValue('18:00');await expect(page.locator('#shiftEnd')).toHaveValue('06:00');
  expect(await seriousAxeViolations(page)).toEqual([]);
  await page.locator('#modal').screenshot({path:testInfo.outputPath('time-shift.png')});
  await page.getByRole('button',{name:'Spremi',exact:true}).click();
  expect(await page.evaluate(()=>state.shifts.find(item=>item.name==='Ogledna noćna').end)).toBe('06:00');
  expect(errors).toEqual([]);
});

test('hrvatski birači datuma čuvaju ISO i mobilnu čitljivost',async({page},testInfo)=>{
  const errors=trackErrors(page);await loginAs(page,'worker');
  await page.evaluate(()=>window.navigate('corrections'));
  const month=page.getByRole('combobox',{name:'Datum — mjesec',exact:true});
  await expect(month.locator('option').filter({hasText:/^srpanj$/})).toHaveCount(1);
  await page.getByRole('combobox',{name:'Datum — dan',exact:true}).selectOption('01');
  await expect(page.locator('#corrDate')).toHaveValue(/-01$/);
  await page.locator('.date-field').scrollIntoViewIfNeeded();
  await expect(page.locator('.date-field')).toBeInViewport();
  expect(await seriousAxeViolations(page)).toEqual([]);
  await page.evaluate(()=>window.navigate('requests'));
  await page.getByRole('button',{name:'Novi zahtjev',exact:true}).click();
  await expect(page.locator('.date-picker')).toHaveCount(2);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(await seriousAxeViolations(page)).toEqual([]);
  await page.locator(".leave-form-card").screenshot({path:`docs/ux/DATE_PICKER_${testInfo.project.name}.png`});
  expect(errors).toEqual([]);
});

test('dnevni birač briše zastarjelu validaciju i prati vanjsko pražnjenje',async({page})=>{
  const errors=trackErrors(page);await loginAs(page,'worker');
  await page.evaluate(()=>window.navigate('corrections'));
  const day=page.getByRole('combobox',{name:'Datum — dan',exact:true});
  const month=page.getByRole('combobox',{name:'Datum — mjesec',exact:true});
  const year=page.getByRole('spinbutton',{name:'Datum — godina',exact:true});
  await year.fill('2027');await year.press('Tab');
  await expect(page.locator('.date-error')).toContainText('valjan datum');
  await expect(day).toHaveAttribute('aria-invalid','true');
  await page.evaluate(()=>{const input=document.querySelector('#corrDate');input.value='2026-07-01';input.dispatchEvent(new Event('change',{bubbles:true}));});
  await expect(day).toHaveValue('01');await expect(month).toHaveValue('07');await expect(year).toHaveValue('2026');
  await expect(page.locator('.date-error')).toBeEmpty();await expect(day).toHaveAttribute('aria-invalid','false');
  await page.evaluate(()=>{const input=document.querySelector('#corrDate');input.value='';input.dispatchEvent(new Event('change',{bubbles:true}));});
  await expect(day).toHaveValue('');await expect(month).toHaveValue('');await expect(year).toHaveValue('');
  await day.selectOption('01');await month.selectOption('07');await year.fill('2026');await year.press('Tab');
  await expect(page.locator('#corrDate')).toHaveValue('2026-07-01');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(await seriousAxeViolations(page)).toEqual([]);expect(errors).toEqual([]);
});

async function mapImportPreview(page,scenario='valid'){
  await page.goto('/design-system/import-onboarding.html');
  await page.getByLabel('Ogledni scenarij',{exact:true}).selectOption(scenario);
  await page.getByRole('button',{name:'Pregledaj ogledni CSV',exact:true}).click();
  await page.getByRole('button',{name:'Prikaži ogledni rezultat obrade',exact:true}).click();
  for(const [index,field] of ['code','name','email','department','shift','annualLeaveAllowance'].entries()){
    await page.locator(`#map-${field}`).selectOption(String(index+1));
  }
  await page.locator('#map-department-value').selectOption('demo-department');
  await page.locator('#map-shift-value').selectOption('demo-shift');
  await page.getByRole('button',{name:'Provjeri cijeli popis',exact:true}).click();
}

test('UX uvoza: potvrda, nepoznat rezultat i onboarding bez automatskog odobrenja',async({page})=>{
  const errors=trackErrors(page);
  await mapImportPreview(page,'uncertain');
  await page.getByRole('button',{name:'Nastavi na potvrdu',exact:true}).click();
  const commit=page.getByRole('button',{name:'Prikaži ogledni rezultat uvoza',exact:true});
  await expect(commit).toBeDisabled();
  await page.locator('#approve-import').check();
  await commit.click();
  await expect(page.getByRole('heading',{name:'Rezultat još nije potvrđen',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Počni novi ogledni pregled'})).toHaveCount(0);
  expect(await seriousAxeViolations(page)).toEqual([]);
  await page.getByRole('button',{name:'Provjeri ogledni rezultat',exact:true}).click();
  await page.getByRole('button',{name:'Pregledaj pripremu tvrtke',exact:true}).click();
  await expect(page.locator('#preview-content')).toContainText('Nije odobreno');
  await expect(page.locator('#preview-content')).toContainText('Ogledni rezultat uvoza');
  expect(await seriousAxeViolations(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test('UX uvoza: sve faze su pristupačne u obje teme i na uskom ekranu',async({page})=>{
  const errors=trackErrors(page);
  await mapImportPreview(page,'invalid');
  await expect(page.getByRole('button',{name:'Nastavi na potvrdu',exact:true})).toBeDisabled();
  await expect(page.locator('#preview-content')).toContainText('duplikat u datoteci');
  for(const theme of ['light','dark']){
    if(theme==='dark'){
      await page.getByRole('button',{name:'Tamna tema',exact:true}).click();
      await expect(page.locator('#preview-theme')).toHaveCSS('background-color','rgb(13, 39, 33)');
    }
    expect(await seriousAxeViolations(page)).toEqual([]);
    if(page.viewportSize().width<=760){
      expect(await page.locator('.preview-table-wrap').first().evaluate(table=>table.scrollWidth-table.clientWidth)).toBeLessThanOrEqual(1);
    }
    await page.getByRole('button',{name:'Promijeni povezivanje',exact:true}).click();
    expect(await seriousAxeViolations(page)).toEqual([]);
    await page.getByRole('button',{name:'Provjeri cijeli popis',exact:true}).click();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  }
  await page.getByRole('button',{name:'Otkaži pripremu',exact:true}).click();
  await page.getByRole('button',{name:'Da, otkaži oglednu pripremu',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Priprema je otkazana',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Počni novi ogledni pregled',exact:true}).click();
  expect(await seriousAxeViolations(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test('report-version UX keeps explicit source and accessible responsive states',async({page})=>{
  const errors=trackErrors(page);
  await page.goto('/design-system/report-versions.html');
  await page.locator('input[value="locked"]').check();
  await expect(page.locator('#prepare')).toBeDisabled();
  await page.locator('#version').selectOption('sample-v1');
  await page.locator('#prepare').click();
  await expect(page.locator('#confirmation-copy')).toContainText('Verzija 1');
  await page.locator('#format').selectOption('PDF');
  await expect(page.locator('#confirmation')).toBeHidden();
  for(const value of ['empty','error','gone']){
    await page.locator('#scenario').selectOption(value);
    await expect(page.locator('#prepare')).toBeDisabled();
    await expect(page.locator('input[value="locked"]')).toBeChecked();
  }
  await page.locator('#scenario').selectOption('ready');
  await expect(page.locator('#prepare')).toBeDisabled();
  await page.locator('#version').selectOption('sample-v2');
  for(const theme of ['light','dark']){
    if(theme==='dark')await page.locator('#theme').click();
    expect(await seriousAxeViolations(page)).toEqual([]);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  }
  expect(errors).toEqual([]);
});
