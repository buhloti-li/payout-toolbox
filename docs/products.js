'use strict';

const Toolbox = (() => {
  const maxRows = 1000;
  const maxBytes = 512 * 1024;
  const money = (n) => n.toFixed(2);
  const labels = {
    title: '适合谁', inputs: '输入', outputs: '可交付结果', limit: '当前范围', next: '正在完善'
  };

  function parseCsv(raw) {
    if (new TextEncoder().encode(raw).length > maxBytes) throw new Error('CSV 超过 512 KB，请缩小后重试。');
    const data = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const rows = [];
    let row = [], value = '', state = 'start';
    function commit() {
      row.push(value);
      value = '';
      state = 'start';
    }
    for (let i = 0; i < data.length; i++) {
      const char = data[i];
      if (state === 'quoted') {
        if (char !== '"') value += char;
        else if (data[i + 1] === '"') { value += '"'; i++; }
        else state = 'closed';
        continue;
      }
      if (char === ',' || char === '\n') {
        commit();
        if (char === '\n') {
          if (row.some(cell => cell.trim())) rows.push(row);
          row = [];
        }
      } else if (char === '"' && state === 'start') {
        state = 'quoted';
      } else {
        if (char === '"' || state === 'closed') throw new Error('CSV 引号格式有误，请检查双引号及字段分隔符。');
        value += char;
        state = 'plain';
      }
    }
    if (state === 'quoted') throw new Error('CSV 中有未闭合的双引号。');
    commit();
    if (row.some(cell => cell.trim())) rows.push(row);
    if (rows.length > maxRows + 1) throw new Error('最多处理 1,000 条数据。');
    return rows;
  }

  function text(row, cell) {
    const value = row.values[cell].trim();
    if (!value) throw new Error(`第 ${row.number} 条数据的「${cell}」不能为空。`);
    return value;
  }
  function amount(row, cell, options = {}) {
    const value = text(row, cell);
    const parsed = Number(value);
    if (!/^-?\d{1,9}(?:\.\d{1,4})?$/.test(value) || (options.nonnegative && parsed < 0)
      || (options.integer && !Number.isInteger(parsed))) {
      throw new Error(`第 ${row.number} 条数据的「${cell}」不是有效数字。`);
    }
    return parsed;
  }
  const positive = (row, cell) => amount(row, cell, { nonnegative: true });
  const units = (row, cell) => amount(row, cell, { nonnegative: true, integer: true });
  const cents = (row, cell) => {
    const value = text(row, cell);
    if (!/^-?\d{1,9}(?:\.\d{1,2})?$/.test(value)) throw new Error(`第 ${row.number} 条数据的「${cell}」最多保留两位小数。`);
    return Math.round(Number(value) * 100);
  };
  function day(row, cell) {
    const value = text(row, cell);
    const parsed = Date.parse(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(parsed)
      || new Date(parsed).toISOString().slice(0, 10) !== value) {
      throw new Error(`第 ${row.number} 条数据的「${cell}」请使用有效日期 YYYY-MM-DD。`);
    }
    return parsed / 86400000;
  }
  const products = [
    {
      id: 'payout', category: '财务', name: '平台回款核查',
      summary: '按打款参考号核对应收和银行实收，快速定位差额与缺失记录。',
      title: '跨境卖家、财务和电商代账团队。',
      inputs: '同币种的结算及银行流水。在线版使用已按参考号配对的明细。',
      outputs: '参考号、币种、差额和状态，供对照平台及银行原始凭证。',
      limit: '试用处理同一参考号的多行汇总，空银行金额代表缺失。正式原型另有分文件取数，跨币种及跨期单独核查。',
      next: 'Stripe 与 PayPal 同账户的月末跨期、附件版本与更正复核。',
      columns: ['参考号','币种','应收','实收'],
      sample: ['DEMO-001,USD,80,80','DEMO-002,USD,84,82.50','DEMO-003,USD,50,'],
      headers: ['参考号','币种','应收','实收','差额','结果'],
      analyze(rows) {
        const groups = new Map();
        for (const row of rows) {
          const ref = text(row,'参考号'), currency = text(row,'币种').toUpperCase();
          if (!/^[A-Z]{3}$/.test(currency)) throw new Error(`第 ${row.number} 条数据的币种应是三位字母代码。`);
          const key = JSON.stringify([ref,currency]);
          const group = groups.get(key) || { ref, currency, expected: 0, actual: 0, hasActual: false, hasMissing: false };
          group.expected += cents(row,'应收');
          if (row.values['实收'].trim()) { group.actual += cents(row,'实收'); group.hasActual = true; }
          else group.hasMissing = true;
          groups.set(key, group);
        }
        return [...groups.values()].map(g => {
          const delta = g.actual - g.expected;
          return [g.ref,g.currency,money(g.expected/100),g.hasActual ? money(g.actual/100) : '—',
            g.hasActual ? money(delta/100) : '—',!g.hasActual ? '缺少实收' : g.hasMissing ? '部分实收缺失' : delta === 0 ? '一致' : '查差额'];
        });
      }
    },
    {
      id: 'supplier', category: '采购', name: '供应商调价核查',
      summary: '把 SKU 涨价换算成备货成本，并标出低于毛利底线的商品。',
      title: '需要从供应商新报价做补货决定的采购和运营。',
      inputs: '同币种旧价、新价、计划数量、售价和毛利底线。',
      outputs: '单件涨跌、采购金额增减、估算新毛利率、需要复核的 SKU。',
      limit: '试用按合并后的 SKU 行计算。正式原型可接三张表并做表头映射。税、运费、返利需统一到报价口径。',
      next: '未结采购单有效期、阶梯价凭证与返利贷项按日核对。',
      columns: ['SKU','旧单价','新单价','数量','售价','最低毛利率%'],
      sample: ['PC-101,85,91,80,115,25','PC-102,52,48,30,79,25','PC-103,75,75,10,102,25'],
      headers: ['SKU','单件变化','采购总差额','新毛利率','建议'],
      analyze(rows) {
        return rows.map(row => {
          const oldCost = positive(row,'旧单价'), cost = positive(row,'新单价');
          const price = positive(row,'售价'), floor = positive(row,'最低毛利率%');
          if (floor > 100) throw new Error('最低毛利率必须在 0–100 之间。');
          const margin = price > 0 ? (1 - cost/price)*100 : null;
          return [text(row,'SKU'),money(cost-oldCost),money((cost-oldCost)*units(row,'数量')),
            margin === null ? '—' : money(margin)+'%',margin === null ? '补售价' : margin < floor ? '复核毛利' : '毛利达线'];
        });
      }
    },
    {
      id: 'returns', category: '运营', name: '电商退货损失分析',
      summary: '按商品和退货原因合计退款、寄送、退仓及未回收成本。',
      title: '服饰商家、独立站与售后运营。',
      inputs: '每条退件的 SKU、原因、退款、运费、退仓费、货品损失、费用冲回。',
      outputs: '按 SKU 与原因归组的净影响及优先复核顺序。',
      limit: '金额按同一人民币口径录入。试用用已整理数据，费用冲回不得重复计入。',
      next: 'FedEx 退件附加费、包裹证据和缺失扣款代号补件。',
      columns: ['SKU','原因','退款','运费','退仓费','货品损失','费用冲回'],
      sample: ['TS-01,尺码,99,12,5,0,0','TS-01,尺码,99,12,5,0,10','JK-02,破损,158,15,5,70,0'],
      headers: ['SKU','原因','退件数','净影响','建议'],
      analyze(rows) {
        const groups = new Map();
        for (const row of rows) {
          const sku = text(row,'SKU'), reason = text(row,'原因'), key = JSON.stringify([sku,reason]);
          const group = groups.get(key) || {sku,reason,count:0,net:0};
          group.count++;
          group.net += ['退款','运费','退仓费','货品损失'].reduce((sum, key) => sum + positive(row,key),0)
            - positive(row,'费用冲回');
          groups.set(key,group);
        }
        return [...groups.values()].sort((a,b)=>b.net-a.net).map((g,index)=>[
          g.sku,g.reason,g.count,money(g.net),index === 0 && g.net > 0 ? '优先复核' : '留档'
        ]);
      }
    },
    {
      id: 'aging', category: '财务', name: '应收账款账龄',
      summary: '逐票看欠款、逾期天数和应先跟进的发票。',
      title: '用表格管理发票与到账的小型服务公司财务。',
      inputs: '发票号、到期日、开票金额、截止日及截止时已分配到账。',
      outputs: '剩余应收、逾期天数、账龄档和复核动作。',
      limit: '试用要求先汇总到每张发票。完整原型以发票和付款分表生成离线 HTML。',
      next: '历史账龄、部分收款、多收退款和 XLSX 隐藏行范围核验。',
      columns: ['发票号','到期日','开票金额','截至日','截至日已收'],
      sample: ['AR-101,2026-11-01,12000,2026-12-02,8000','AR-102,2026-12-12,4500,2026-12-02,0','AR-103,2026-11-25,3500,2026-12-02,3650'],
      headers: ['发票号','剩余应收','逾期天数','账龄','建议'],
      analyze(rows) {
        return rows.map(row => {
          const balance = cents(row,'开票金额')-cents(row,'截至日已收');
          const days = Math.max(0,day(row,'截至日')-day(row,'到期日'));
          const age = balance < 0 ? '多收' : balance === 0 ? '结清' : days === 0 ? '未逾期' : days <= 30 ? '1–30 天' : days <= 60 ? '31–60 天' : days <= 90 ? '61–90 天' : '90 天以上';
          return [text(row,'发票号'),money(balance/100),balance > 0 ? days : 0,age,balance < 0 ? '复核到账分配' : balance > 0 && days > 0 ? '跟进收款' : '留档'];
        });
      }
    },
    {
      id: 'profit', category: '财务', name: '项目利润体检',
      summary: '按阶段核算人工和费用，对照预算估算完工成本与项目利润。',
      title: '按固定价交付设计、网站或代运营的负责人。',
      inputs: '各阶段已用和剩余工时、内部费率、费用、阶段预算、项目合同总额。',
      outputs: '阶段已用成本、预计完工成本、预算偏差以及汇总预计利润。',
      limit: '试用一次测算一个项目，合同总额每行一致，金额使用相同含税口径。',
      next: '工时导出适配、项目两版报价复算与核验材料交接。',
      columns: ['阶段','已用工时','预计剩余工时','费率','已发生费用','阶段预算','合同总额'],
      sample: ['调研,18,2,200,500,4000,36000','设计,38,10,200,1200,12000,36000','上线,20,25,200,900,10000,36000'],
      headers: ['阶段','已用成本','预计完工成本','预计超预算','预计项目利润'],
      analyze(rows) {
        const contract = positive(rows[0],'合同总额');
        let usedTotal=0, forecastTotal=0, difference=0;
        const values = rows.map(row => {
          if (positive(row,'合同总额') !== contract) throw new Error('同一项目的合同总额应保持一致。');
          const rate = positive(row,'费率');
          const used = rate*positive(row,'已用工时')+positive(row,'已发生费用');
          const forecast = used+rate*positive(row,'预计剩余工时');
          const over = forecast-positive(row,'阶段预算');
          usedTotal+=used; forecastTotal+=forecast; difference+=over;
          return [text(row,'阶段'),money(used),money(forecast),money(over),'—'];
        });
        values.push(['项目合计',money(usedTotal),money(forecastTotal),money(difference),money(contract-forecastTotal)]);
        return values;
      }
    },
    {
      id: 'inventory', category: '采购', name: '补货与缺货预测',
      summary: '用销量和交期估算库存还能撑多久、是否要先催货。',
      title: '能导出库存与近期销量的独立站、电商运营。',
      inputs: 'SKU、可售库存、日均销量、交期、安全库存和目标覆盖天数。',
      outputs: '预计可售天数、交期内缺口、补货建议量和优先级。',
      limit: '试用按固定日销且未计在途到货。完整原型可加入销量历史与在途快照。',
      next: 'FBA 到货和可售日期证据、分票收货及原生预警复核。',
      columns: ['SKU','可售库存','日均销量','交期天数','安全库存','目标覆盖天数'],
      sample: ['FBA-001,28,4.5,9,6,21','FBA-002,60,2,9,8,21','FBA-003,12,0,9,5,21'],
      headers: ['SKU','可售天数','交期内缺口','建议补货','动作'],
      analyze(rows) {
        return rows.map(row => {
          const stock = units(row,'可售库存'), daily = positive(row,'日均销量');
          const lead = units(row,'交期天数'), safety=units(row,'安全库存'), target=units(row,'目标覆盖天数');
          const gap = Math.max(0,Math.ceil(daily*lead)-stock);
          const order = daily > 0 ? Math.max(0,Math.ceil(daily*Math.max(lead,target))+safety-stock) : 0;
          return [text(row,'SKU'),daily ? money(stock/daily) : '—',gap,order,!daily ? '补有效销量' : gap ? '优先催货' : order ? '安排补货' : '库存充足'];
        });
      }
    },
    {
      id: 'renewal', category: '财务', name: '软件订阅续费核查',
      summary: '在续费前找出临期订阅、疑似重复采购及需要确认的负责人。',
      title: '多个团队采购软件的财务、行政或运营。',
      inputs: '供应商、产品、负责人、续费日、核查日和费用。',
      outputs: '距续费天数、疑似重复项和跟进提示。',
      limit: '试用按同供应商与同产品提示疑似重复，需人工确认实际租户和席位。',
      next: '席位报价、续费通知证据、退款与换卡后费用衔接。',
      columns: ['供应商','软件','负责人','续费日','核查日','金额'],
      sample: ['示例软件公司,协作套件,设计组,2026-12-12,2026-12-02,1200','示例软件公司,协作套件,运营组,2027-02-05,2026-12-02,860','示例账务,发票工具,财务组,2026-12-01,2026-12-02,480'],
      headers: ['供应商','软件','负责人','距续费天数','金额','下一步'],
      analyze(rows) {
        const freq = new Map();
        const data = rows.map(row => {
          const vendor=text(row,'供应商'), product=text(row,'软件'), key=JSON.stringify([vendor.toLowerCase(),product.toLowerCase()]);
          freq.set(key,(freq.get(key)||0)+1);
          return {vendor,product,key,owner:text(row,'负责人'),remaining:day(row,'续费日')-day(row,'核查日'),price:positive(row,'金额')};
        });
        return data.sort((a,b)=>a.remaining-b.remaining).map(g => {
          const notice = g.remaining < 0 ? '核对是否已续' : g.remaining <= 30 ? '30 天内复核' : '留档';
          return [g.vendor,g.product,g.owner,g.remaining,money(g.price),freq.get(g.key)>1 ? notice+'；疑似重复' : notice];
        });
      }
    },
    {
      id: 'evidence', category: '运营', name: '售后交付凭证',
      summary: '按工单列出必须补齐的送达或退款凭证，方便同事接手。',
      title: '需要对照客服、订单、仓配和支付记录的售后团队。',
      inputs: '工单、类型和已核证据代号。多个代号用分号分隔。',
      outputs: '每个工单的缺证清单，以及可复核或需补件状态。',
      limit: '试用支持未收货和退款未到账两个流程。证据代号由用户自行核实。',
      next: '分包裹交付、自提领取、封箱记录和争议轮次。',
      columns: ['工单','类型','已有凭证'],
      sample: ['T-601,未收货,订单;运单','T-602,退款未到账,订单;退款凭证','T-603,未收货,订单;运单;签收凭证'],
      headers: ['工单','类型','缺少凭证','状态'],
      analyze(rows) {
        const list = {'未收货':['订单','运单','签收凭证'],'退款未到账':['订单','退款凭证','支付方回执']};
        return rows.map(row => {
          const issue=text(row,'类型'), expected=Object.hasOwn(list,issue) ? list[issue] : null;
          if (!expected) throw new Error(`第 ${row.number} 条数据的类型应是「未收货」或「退款未到账」。`);
          const held=new Set(row.values['已有凭证'].split(/[;；]/).map(x=>x.trim()));
          const absent=expected.filter(value=>!held.has(value));
          return [text(row,'工单'),issue,absent.join('、')||'—',absent.length ? '需补件' : '可复核'];
        });
      }
    },
    {
      id: 'import', category: '运营', name: 'CSV 导入预检',
      summary: '在导入 WooCommerce 前定位 SKU、价格及变体关联错误。',
      title: '整理商品 CSV 的电商实施人员与运营。',
      inputs: '商品 SKU、名称、常规价格，可选父 SKU 和商品类型。自动识别常用中英文表头，也可手动指定列。',
      outputs: '按 CSV 记录序号列出缺字段、重复 SKU、价格和关联问题。',
      limit: '试用做本地静态预检，按同批 CSV 的 SKU 检查父商品。引用店铺现有 ID 时会提示复核。',
      next: 'HubSpot 联系人与公司关联，WooCommerce 仅修已授权属性及小批试导。',
      columns: ['SKU','商品名','价格','父SKU'],
      sample: ['0021,基础款,12.50,','0021-W,基础款白色,12.50,0021','0021-W,重复行,xx,0099'],
      headers: ['数据记录','SKU','结果','回查项'],
      fields: [
        {name:'SKU', aliases:['sku','商品编码'], required:true},
        {name:'商品名', aliases:['name','product name','商品名称','名称'], required:true},
        {name:'价格', aliases:['regular price','常规价格','原价','price'], required:true},
        {name:'父SKU', aliases:['parent','parent sku','父 sku','父商品'], required:false},
        {name:'类型', aliases:['type','product type','商品类型'], required:false}
      ],
      analyze(rows) {
        const ids = new Map();
        const types = new Map();
        for (const row of rows) {
          const sku=row.values['SKU'].trim();
          if (sku) {
            ids.set(sku,(ids.get(sku)||0)+1);
            types.set(sku,row.values['类型'].trim().toLowerCase());
          }
        }
        return rows.map(row => {
          const sku=row.values['SKU'].trim(), parent=row.values['父SKU'].trim(), type=row.values['类型'].trim().toLowerCase(), issues=[];
          const price=row.values['价格'].trim();
          if (!sku) issues.push('缺少 SKU');
          else if (ids.get(sku)>1) issues.push('SKU 重复');
          if (!row.values['商品名'].trim()) issues.push('缺少商品名');
          if (!(type==='variable' && !price) && !/^\d{1,9}(?:\.\d{1,2})?$/.test(price)) issues.push('价格格式错误');
          if (type==='variation' && !parent) issues.push('变体缺少父 SKU');
          if (/^id:\d+$/i.test(parent)) issues.push('父项引用店铺 ID，需在目标店核对');
          else if (parent && (parent===sku || !ids.has(parent))) issues.push('父 SKU 缺失或指向自身');
          else if (parent && ids.get(parent)>1) issues.push('父 SKU 不唯一');
          else if (type==='variation' && types.get(parent) && types.get(parent)!=='variable') issues.push('父商品类型应为 variable');
          return [row.number,sku||'—',issues.length ? '待修' : '通过',issues.join('；')||'—'];
        });
      }
    },
    {
      id: 'quote', category: '采购', name: '工程报价与变更核对',
      summary: '逐项比较原报价、拟变更和确认依据，保留内部成本估算。',
      title: '需要跟踪分包报价和工程增减项的小型承包商。',
      inputs: '项号、原价、新价、新直接成本及签认状态。',
      outputs: '每项价格变化、可纳入金额、变更待办和内部毛利估计。',
      limit: '试用按整项金额进行差异计算，待确认会保留原价。实际报送以书面签认为准。',
      next: '分包材料规格核对、送审编号对齐、业主待发稿确认。',
      columns: ['项号','原报价','拟新报价','新直接成本','状态'],
      sample: ['BG-001,5200,5500,4200,已确认','BG-002,3300,2950,2400,待确认','BG-003,1800,1750,1250,已确认'],
      headers: ['项号','拟变更差额','可纳入金额','估算新毛利','下一步'],
      analyze(rows) {
        return rows.map(row => {
          const initial=positive(row,'原报价'), revised=positive(row,'拟新报价'), cost=positive(row,'新直接成本');
          const status=text(row,'状态');
          if (!['已确认','待确认'].includes(status)) throw new Error(`第 ${row.number} 条数据的状态应是「已确认」或「待确认」。`);
          return [text(row,'项号'),money(revised-initial),money(status==='已确认' ? revised : initial),money(revised-cost),status==='已确认' ? '可纳入' : '核对签认后更新'];
        });
      }
    }
  ];

  function headersOf(header) {
    if (!header) return [];
    const columns = header.map(x => x.trim());
    if (columns.some(x => !x) || new Set(columns).size !== columns.length) throw new Error('CSV 表头不能留空或重复。');
    return columns;
  }

  function defaultMapping(product, columns) {
    return Object.fromEntries(product.fields.map(field=>{
      const candidates = [field.name,...field.aliases].map(x => x.toLowerCase());
      const matches = columns.filter(x => candidates.includes(x.toLowerCase()));
      const exact = columns.includes(field.name) ? field.name : '';
      return [field.name,exact || (matches.length===1 ? matches[0] : '')];
    }));
  }

  function describeColumns(product, raw) {
    const [header] = parseCsv(raw);
    const columns = headersOf(header);
    return {columns,defaults:defaultMapping(product,columns)};
  }

  function analyze(product, raw, selected = {}) {
    const [header, ...rest] = parseCsv(raw);
    if (!header || !rest.length) throw new Error('请至少输入一条数据。');
    const columns = headersOf(header);
    const mapping = product.fields ? {...defaultMapping(product,columns),...selected} :
      Object.fromEntries(product.columns.map(name => [name,name]));
    const fields = product.fields || product.columns.map(name=>({name,required:true}));
    const missing = fields.filter(f => f.required && !columns.includes(mapping[f.name])).map(f=>f.name);
    if (missing.length) throw new Error(`缺少表头：${missing.join('、')}。可恢复样例查看格式。`);
    const used=fields.map(f=>mapping[f.name]).filter(Boolean);
    if (used.some(name=>!columns.includes(name))) throw new Error('映射引用了当前 CSV 中不存在的列。');
    if (new Set(used).size!==used.length) throw new Error('同一列不能用于多个字段，请调整列映射。');
    const positions=fields.map(f=>[f.name,columns.indexOf(mapping[f.name])]);
    return product.analyze(rest.map((row,index) => {
      if (row.length !== columns.length) throw new Error(`第 ${index+1} 条数据的列数与表头不同。`);
      return {number:index+1,values:Object.fromEntries(positions.map(([field,position])=>[field,position<0?'':row[position]]))};
    }));
  }

  function reportCsv(headers, rows) {
    return '\uFEFF'+[headers,...rows].map(row=>row.map(value=>{
      let cell=String(value);
      if (/^\s*[=+@\-]/.test(cell) && !/^-\d+(?:\.\d+)?%?$/.test(cell)) cell="'"+cell;
      if (/^[\t\r\n]/.test(cell)) cell="'"+cell;
      return '"'+cell.replaceAll('"','""')+'"';
    }).join(',')).join('\r\n');
  }
  return {products,labels,analyze,parseCsv,describeColumns,reportCsv,maxBytes};
})();

if (typeof module !== 'undefined') module.exports = Toolbox;
