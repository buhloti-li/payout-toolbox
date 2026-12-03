'use strict';

(() => {
  const { products, labels, analyze, describeColumns, reportCsv, maxBytes } = Toolbox;
  const byId = (id) => document.getElementById(id);
  const ui = Object.fromEntries(['categories','cards','tool','detail','source','run','upload','reset','status','result','download','offline'].map(id=>[id,byId(id)]));
  const drafts = new Map();
  let product;
  let report = null;
  let readGeneration = 0;
  let mappingKey = '';
  let mapping = {};

  function element(tag, value, className) {
    const item = document.createElement(tag);
    if (value !== undefined) item.textContent = value;
    if (className) item.className = className;
    return item;
  }
  const sample = (item) => [item.columns.join(','),...item.sample].join('\n');
  const deepLink = (item) => '?tool='+encodeURIComponent(item.id)+'#workbench';

  function renderCards(category) {
    ui.cards.replaceChildren(...products.filter(item=>category==='全部'||item.category===category).map(item=>{
      const card=element('article',undefined,'card');
      const link=element('a','查看详情并试用');
      link.href=deepLink(item);
      link.setAttribute('aria-label','查看并试用'+item.name);
      link.addEventListener('click',event=>{
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        choose(item,{push:true,jump:true});
      });
      card.append(element('p',item.category,'category'),element('h3',item.name),element('p',item.summary),link);
      return card;
    }));
  }

  function renderDetails(item) {
    const details = element('dl');
    for (const [key,label] of Object.entries(labels)) {
      const block=element('div');
      block.append(element('dt',label),element('dd',item[key]));
      details.append(block);
    }
    ui.detail.replaceChildren(element('h3',item.name),element('p',item.summary),details);
  }

  function setStatus(message,error=false) {
    ui.status.textContent=message;
    ui.status.classList.toggle('error',error);
  }
  function clearResult(message, error=false) {
    report=null;
    ui.result.replaceChildren();
    ui.download.disabled=true;
    setStatus(message,error);
  }
  function updateMapping() {
    const panel=byId('mapping-panel');
    panel.hidden=true;
    if (!product.fields) return;
    const {columns,defaults}=describeColumns(product,ui.source.value);
    if (!columns.length) return;
    panel.hidden=false;
    const key=JSON.stringify(columns);
    if (key===mappingKey) return;
    mappingKey=key;
    mapping=defaults;
    const controls=product.fields.map(field=>{
      const name=field.name, label=element('label',name);
      const select=element('select');
      const blank=element('option',field.required?'选择来源列':'未指定');
      blank.value='';
      select.append(blank,...columns.map(column=>element('option',column)));
      select.value=mapping[name];
      select.addEventListener('change',()=>{
        mapping={...mapping,[name]:select.value};
        run();
      });
      label.append(select);
      return label;
    });
    byId('mapping-fields').replaceChildren(...controls);
    panel.open=product.fields.some(field=>field.required&&!defaults[field.name]);
  }
  function run() {
    try {
      updateMapping();
      const rows=analyze(product,ui.source.value,product.fields?mapping:undefined);
      const table=element('table'), head=element('thead'), body=element('tbody'), heading=element('tr');
      for (const label of product.headers) {
        const th=element('th',label);
        th.scope='col';
        heading.append(th);
      }
      head.append(heading);
      for (const values of rows) {
        const line=element('tr');
        for (const cell of values) line.append(element('td',cell));
        body.append(line);
      }
      table.append(head,body);
      ui.result.replaceChildren(table);
      report=reportCsv(product.headers,rows);
      ui.download.disabled=false;
      setStatus(`已生成 ${rows.length} 条结果。可下载本次报告。`);
    } catch (error) {
      clearResult(error.message,true);
    }
  }

  function choose(item, {push=false,jump=false}={}) {
    if (product) drafts.set(product.id,ui.source.value);
    product=item;
    readGeneration++;
    mappingKey='';
    mapping={};
    ui.upload.value='';
    ui.tool.value=item.id;
    renderDetails(item);
    ui.source.value=drafts.get(item.id) ?? sample(item);
    if (push) {
      const url=new URL(location.href);
      url.searchParams.set('tool',item.id);
      if (jump) url.hash='workbench';
      if (url.href!==location.href) history.pushState(null,'',url.href);
    }
    run();
    if (jump) {
      byId('workbench').scrollIntoView();
      ui.tool.focus({preventScroll:true});
    }
  }

  function restoreUrl() {
    const id=new URLSearchParams(location.search).get('tool');
    choose(products.find(item=>item.id===id)||products[0]);
  }

  for (const category of ['全部',...new Set(products.map(item=>item.category))]) {
    const control=element('button',category);
    control.type='button';
    control.setAttribute('aria-pressed',category==='全部');
    control.addEventListener('click',()=>{
      for (const button of ui.categories.children) button.setAttribute('aria-pressed',button===control);
      renderCards(category);
    });
    ui.categories.append(control);
  }
  ui.tool.replaceChildren(...products.map(item=>{
    const option=element('option',item.name);
    option.value=item.id;
    return option;
  }));
  ui.tool.addEventListener('change',()=>choose(products.find(item=>item.id===ui.tool.value),{push:true}));
  ui.run.addEventListener('click',run);
  ui.source.addEventListener('input',()=>{
    readGeneration++;
    byId('mapping-panel').hidden=true;
    clearResult('数据已修改，点击生成核查报告。');
  });
  ui.reset.addEventListener('click',()=>{
    readGeneration++;
    mappingKey='';
    ui.upload.value='';
    ui.source.value=sample(product);
    run();
  });
  ui.upload.addEventListener('change',async()=>{
    const file=ui.upload.files[0];
    if (!file) return;
    ui.upload.value='';
    const generation=++readGeneration;
    if (file.size>maxBytes) { clearResult('文件超过 512 KB，请缩小后重试。',true);return; }
    clearResult('正在读取本地文件。');
    try {
      const bytes=await file.arrayBuffer();
      if (generation!==readGeneration) return;
      ui.source.value=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
      run();
    } catch {
      if (generation===readGeneration) clearResult('无法读取 CSV。请以 UTF-8 编码导出。',true);
    }
  });
  ui.download.addEventListener('click',()=>{
    if (!report) return;
    const url=URL.createObjectURL(new Blob([report],{type:'text/csv;charset=utf-8'}));
    const link=element('a');
    link.href=url;
    link.download=`${product.id}-report.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  if (byId('offline-mode')) ui.offline.hidden=true;
  addEventListener('popstate',restoreUrl);
  renderCards('全部');
  restoreUrl();
})();
