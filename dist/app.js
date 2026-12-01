const $ = (id) => document.getElementById(id);
const types = {
  tarefa: ["Tarefa", "#1964ad", "#eaf3fd", "#154f86"],
  evento: ["Evento", "#7839a6", "#f2e6fc", "#552078"],
  linkedin: ["LinkedIn", "#217443", "#e4f5e9", "#16552e"],
  instagram: ["Instagram", "#bb3674", "#fce8f2", "#8a2051"],
  tiktok: ["TikTok", "#111111", "#222222", "#ffffff"]
};
const socialLinks = {
  linkedin: "https://www.linkedin.com/feed/",
  instagram: "https://business.facebook.com/latest/planner",
  tiktok: "https://www.tiktok.com/tiktokstudio/upload"
};
const key = "agenda-g10-v1";
const form = $("form");
const field = (name) => form.elements.namedItem(name);
const weekday = new Intl.DateTimeFormat("pt-BR", {weekday:"long", timeZone:"UTC"});
const shortDate = new Intl.DateTimeFormat("pt-BR", {day:"numeric",month:"short",timeZone:"UTC"});
const parseDate = (date) => new Date(date + "T12:00:00Z");
const iso = (date) => date.toISOString().slice(0,10);
function today() {
  const parts = new Intl.DateTimeFormat("en", {
    year:"numeric", month:"2-digit", day:"2-digit", timeZone:"America/Sao_Paulo"
  }).formatToParts();
  const values = Object.fromEntries(parts.map(({type,value}) => [type,value]));
  return values.year + "-" + values.month + "-" + values.day;
}
function shift(date, delta) {
  const d = parseDate(date);
  d.setUTCDate(d.getUTCDate() + delta);
  return iso(d);
}
function monday(date) {
  return shift(date, -((parseDate(date).getUTCDay() + 6) % 7));
}
function node(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content !== undefined) element.textContent = content;
  return element;
}
function button(label, className, action) {
  const element = node("button", className, label);
  element.type = "button";
  element.onclick = action;
  return element;
}
let week = monday(today());
let filter = "all";
let editing = null;
let noticeTimer;
let insightData = [];
let insightStatus = {};
let insightRefreshTimer;
const metricNumber = new Intl.NumberFormat("pt-BR");
const metricCompact = new Intl.NumberFormat("pt-BR", {notation:"compact",maximumFractionDigits:1});
const metricDate = new Intl.DateTimeFormat("pt-BR", {day:"2-digit",month:"short",timeZone:"UTC"});
const metricFullDate = new Intl.DateTimeFormat("pt-BR", {day:"2-digit",month:"long",year:"numeric",timeZone:"UTC"});
function notice(message) {
  $("notice").textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => $("notice").textContent = "", 4500);
}
function readLocal() {
  try { return JSON.parse(localStorage.getItem(key) || "[]"); }
  catch { return []; }
}
let items = [];
let busy = false;
let dragged = null;
let revision = 0;
let codeEnabled = false;
let requestedItem;
let unlocking = false;
const taskEnd = (item) => item.endDate || item.date;
let canEdit = false;
const publicAgenda = location.origin === "https://agenda-g10.vercel.app";
async function api(path, method = "GET", data) {
  const response = await fetch("/api/items" + path, {
    method, cache:"no-store",
    ...(data === undefined ? {} : {headers:{"Content-Type":"application/json"},body:JSON.stringify(data)})
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Não foi possível acessar a agenda.");
  return result;
}
async function updateSession() {
  ({canEdit,codeEnabled} = await api("/session"));
}
$("unlockEditor").onclick = async () => {
  const input = $("editorCode");
  const code = input.value.trim();
  if (!code || unlocking) return;
  const errorLabel = $("editorError");
  const target = requestedItem;
  const submit = $("unlockEditor");
  unlocking = true;
  submit.disabled = true;
  errorLabel.hidden = true;
  try {
    await api("/session","POST",{code});
    await updateSession();
    if (!canEdit) throw new Error("Não foi possível iniciar a sessão de edição.");
    await refresh();
    if ($("editor").open && target === requestedItem) {
      const item = items.find(record => record.id === target.id);
      if (target.id && !item) { $("editor").close(); notice("Tarefa não encontrada."); }
      else open(target.date,item,target.type);
    }
  } catch (error) {
    errorLabel.textContent = error.message;
    errorLabel.hidden = false;
  } finally {
    input.value = "";
    unlocking = false;
    submit.disabled = false;
  }
};
$("editorCode").onkeydown = (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  $("unlockEditor").click();
};
async function refresh() {
  if (busy || dragged) return;
  const before = revision;
  try {
    const result = await api("");
    if (!busy && !dragged && before === revision) { items = result; render(); }
  } catch { notice("Não foi possível atualizar a agenda."); }
}
async function change(path, method, data) {
  if (busy) return false;
  busy = true;
  revision++;
  try {
    const result = await api(path,method,data);
    if (method === "PUT") items = [...items.filter(item => item.id !== result.id),result];
    if (method === "DELETE") items = items.filter(item => "/" + item.id !== path);
    return true;
  } catch (error) { notice(error.message); return false; }
  finally { busy = false; }
}

const completedDate = new Intl.DateTimeFormat("pt-BR", {dateStyle:"medium",timeZone:"America/Sao_Paulo"});

function openCompleted() {
  let panel = $("completedPanel");
  if (!(panel instanceof HTMLDialogElement)) {
    const dialog = node("dialog");
    dialog.id = panel.id;
    dialog.setAttribute("aria-labelledby","completedTitle");
    const title = node("h2","","Tarefas concluídas");
    title.id = "completedTitle";
    const close = button("×","",() => dialog.close());
    close.setAttribute("aria-label","Fechar histórico");
    close.autofocus = true;
    const header = node("div","dialog-head");
    header.append(title,close);
    dialog.append(header,$("completedItems"));
    panel.replaceWith(dialog);
    panel = dialog;
  }
  panel.showModal();
}

function renderCompleted(completed) {
  const archive = $("completedItems");
  archive.replaceChildren();
  if (!completed.length) {
    archive.append(node("p","empty","Nenhum item concluído."));
    return;
  }
  for (const item of [...completed].sort((a,b) => (b.completedAt || b.date).localeCompare(a.completedAt || a.date))) {
    const row = node("div","archive-row");
    const details = node("div","archive-details");
    const finished = Date.parse(item.completedAt);
    const when = Number.isFinite(finished)
      ? node("time","archive-date","Concluída em " + completedDate.format(finished))
      : node("time","archive-date","Data prevista: " + completedDate.format(parseDate(item.date)));
    when.dateTime = Number.isFinite(finished) ? item.completedAt : item.date;
    details.append(node("strong","",item.title),when,node("small","",
      [types[item.type][0],item.owner].filter(Boolean).join(" · ")));
    const edit = button("Ver item", "", () => open(item.date,item));
    const restore = button("Reabrir", "", () => setCompleted(item.id,false));
    row.append(details);
    row.append(edit);
    if (canEdit) row.append(restore);
    archive.append(row);
  }
}
async function setCompleted(id, complete) {
  const item = items.find(record => record.id === id);
  if (!item || !await change("/" + id,"PUT",{
    ...item,
    status: complete ? "Concluído" : (item.previousStatus || "A fazer"),
    previousStatus: complete ? item.status : undefined,
    completedAt: complete ? new Date().toISOString() : undefined
  })) return;
  if ($("editor").open) $("editor").close();
  render();
  notice(complete ? "Item guardado em Concluídas." : "Item reaberto.");
}

function render() {
  const sunday = shift(week,6);
  $("range").textContent = shortDate.format(parseDate(week)) + " a " +
    shortDate.format(parseDate(sunday)) + " de " + sunday.slice(0,4);
  $("jump").value = week;
  $("todayLabel").textContent = "Segunda a domingo";
  const completed = items.filter(item => item.status === "Concluído");
  const weekly = items.filter(item => item.status !== "Concluído" && taskEnd(item) >= week && item.date <= sunday);
  renderCompleted(completed);
  const counts = [
    ["Itens na semana", weekly.length],
    ["Conteúdos", weekly.filter(item => socialLinks[item.type]).length],
    ["Eventos", weekly.filter(item => item.type === "evento").length],
    ["Concluídas", completed.length]
  ];
  $("stats").replaceChildren(...counts.map(([label, count]) => {
    const isArchive = label === "Concluídas";
    const box = isArchive ? button("", "stat archive-toggle", openCompleted) : node("div","stat");
    if (isArchive) {
      box.setAttribute("aria-controls","completedPanel");
      box.setAttribute("aria-haspopup","dialog");
    }
    box.append(node("b","",count),node("span","",label));
    return box;
  }));
  $("tabs").replaceChildren(...[["all","Todos"], ...Object.entries(types).map(([id,[label]]) => [id,label])].map(([id,label]) => {
    const tab = button(label, id === filter ? "active" : "", () => { filter = id; render(); });
    tab.setAttribute("aria-pressed", id === filter);
    return tab;
  }));
  const status = $("statusFilter").value;
  const query = $("search").value.trim().toLocaleLowerCase("pt-BR");
  const visible = weekly.filter(item => (!status || item.status === status) && (filter === "all" || filter === item.type) &&
    [item.title,item.owner,item.notes].join(" ").toLocaleLowerCase("pt-BR").includes(query));
  const board = $("board");
  board.classList.toggle("list", $("view").value === "list");
  board.replaceChildren();
  for (let i=0; i<7; i++) {
    const date = shift(week,i);
    const name = weekday.format(parseDate(date));
    const day = node("section", date === today() ? "day current" : "day");
    const head = node("div","day-head");
    head.append(node("h3","",name), node("span","",Number(date.slice(-2))));
    const container = node("div","items");
    if (canEdit) {
      day.dataset.date = date;
    }
    const entries = visible.filter(item => item.date <= date && taskEnd(item) >= date)
      .sort((a,b) => (a.time || "00:00").localeCompare(b.time || "00:00"));
    for (const item of entries) {
      const [label,accent,tint,ink] = types[item.type];
      const card = button("", "card", () => open(item.date,item));
      card.classList.toggle("card-dark",item.type === "tiktok");
      if (canEdit) enablePointerMove(card,card,item,date);
      for (const [k,v] of Object.entries({accent,tint,ink})) card.style.setProperty("--"+k,v);
      card.append(node("small","kind",[date === item.date ? item.time : "",label].filter(Boolean).join(" · ")),
        node("strong","",item.title),node("small","card-status",item.status));

      if (taskEnd(item) !== item.date) card.append(node("small","card-period",
        shortDate.format(parseDate(item.date)) + " – " + shortDate.format(parseDate(taskEnd(item)))));
      if (item.owner) card.append(node("small","card-owner",item.owner));
      const entry = node("div","entry");
      const complete = button("✓", "complete-quick", () => setCompleted(item.id,true));
      complete.setAttribute("aria-label","Concluir " + item.title);
      complete.title = "Marcar como concluída";
      entry.append(card);
      if (canEdit) {
        const handle = node("span","touch-move","⠿");
        handle.setAttribute("aria-hidden","true");
        enablePointerMove(handle,card,item,date,true);
        entry.append(handle,complete);
      }
      container.append(entry);
    }
    if (!entries.length) container.append(node("div","empty",query || status || filter !== "all" ? "Sem resultados" : "Sem itens"));
    const add = button("+ Cadastrar tarefa", "add", () => open(date,null,"tarefa"));
    add.setAttribute("aria-label","Cadastrar tarefa na " + name + ", " + date);
    day.append(head,container);
    day.append(add);
    board.append(day);
  }
}
function enablePointerMove(handle,card,item,source,touchHandle = false) {
  let pointer;
  let startX, startY, target, preview, previewWidth, cursorX, cursorY, scrollFrame;
  let suppressClick = false;
  if (!touchHandle) card.addEventListener("click", (event) => {
    if (!suppressClick || event.detail === 0) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  },true);
  handle.onpointerdown = (event) => {
    suppressClick = false;
    if (!event.isPrimary || event.button !== 0 || busy || dragged) return;
    if ((event.pointerType !== "mouse") !== touchHandle) return;
    pointer = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    handle.setPointerCapture(pointer);
  };
  handle.onpointermove = (event) => {
    if (event.pointerId !== pointer) return;
    cursorX = event.clientX;
    cursorY = event.clientY;
    if (!preview) {
      if (Math.hypot(event.clientX - startX,event.clientY - startY) < 6) return;
      dragged = {item,date:source};
      preview = card.cloneNode(true);
      preview.classList.add("move-preview");
      preview.setAttribute("aria-hidden","true");
      preview.tabIndex = -1;
      previewWidth = card.getBoundingClientRect().width;
      preview.style.width = previewWidth + "px";
      document.body.append(preview);
      card.classList.add("dragging");
      scrollFrame = requestAnimationFrame(scrollNearEdge);
    }
    preview.style.left = Math.min(event.clientX + 10,window.innerWidth - previewWidth - 6) + "px";
    preview.style.top = event.clientY + 10 + "px";
    updateTarget();
  };
  function updateTarget() {
    const day = document.elementFromPoint(cursorX,cursorY)?.closest("#board .day[data-date]");
    if (target === day) return;
    target?.classList.remove("drop-target");
    target = day;
    if (target?.dataset.date !== source) target?.classList.add("drop-target");
  }
  function scrollNearEdge() {
    const margin = 54;
    const distance = cursorY < margin ? cursorY - margin : Math.max(0,cursorY - window.innerHeight + margin);
    if (distance) {
      window.scrollBy(0,Math.sign(distance) * Math.min(18,Math.ceil(Math.abs(distance) / 3)));
      updateTarget();
    }
    scrollFrame = requestAnimationFrame(scrollNearEdge);
  }
  function finish(event,drop) {
    if (event.pointerId !== pointer) return;
    pointer = undefined;
    if (!preview) return;
    cancelAnimationFrame(scrollFrame);
    const date = target?.dataset.date;
    target?.classList.remove("drop-target");
    target = null;
    card.classList.remove("dragging");
    preview.remove();
    preview = null;
    dragged = null;
    suppressClick = true;
    if (drop && date && date !== source) void moveItem(item,source,date);
  }
  handle.onpointerup = (event) => finish(event,true);
  handle.onpointercancel = handle.onlostpointercapture = (event) => finish(event,false);
}
async function moveItem(item,source,date) {
  const offset = (parseDate(date) - parseDate(source)) / 86400000;
  const moved = {...item,date:shift(item.date,offset)};
  if (item.endDate) moved.endDate = shift(item.endDate,offset);
  if (await change("/" + item.id,"PUT",moved)) {
    render();
    notice("Item movido na agenda.");
  }
}

function svgElement(tag, attrs = {}, content) {
  const element = document.createElementNS("http://www.w3.org/2000/svg",tag);
  for (const [name,value] of Object.entries(attrs)) element.setAttribute(name,String(value));
  if (content !== undefined) element.textContent = content;
  return element;
}
function renderInsights(data = insightData, status = {}) {
  const days = Number($("insightRange").value || 30);
  const chart = $("viewsChart");
  chart.setAttribute("tabindex","-1");
  chart.onpointermove = chart.onpointerdown = chart.onpointerleave = chart.onfocus = chart.onblur = chart.onkeydown = null;
  const originalTitle = "Visualizações diárias de conteúdo no Instagram";
  const title = $("viewsChartTitle");
  const description = $("viewsChartDescription");
  const sorted = [...data].filter(row => /^\d{4}-\d{2}-\d{2}$/.test(row.date) && Number.isFinite(Number(row.views)))
    .sort((a,b) => a.date.localeCompare(b.date));
  const latestDate = sorted.at(-1)?.date;
  const end = latestDate || today();
  const requestedStart = shift(end,1-days);
  const start = sorted[0]?.date > requestedStart ? sorted[0].date : requestedStart;
  const chartDays = Math.max(1,Math.round((parseDate(end)-parseDate(start))/86400000)+1);
  const byDate = new Map(sorted.map(row => [row.date,Number(row.views)]));
  const series = Array.from({length:chartDays},(_,index) => {
    const date = shift(start,index);
    return {date,views:byDate.get(date) || 0};
  });
  const visible = sorted.filter(row => row.date >= start && row.date <= end);
  const total = visible.reduce((sum,row) => sum + Number(row.views),0);
  $("viewsTotal").textContent = metricNumber.format(total);
  $("viewsLatest").textContent = latestDate ? metricNumber.format(byDate.get(latestDate)) : "—";
  $("viewsChange").textContent = "—";
  $("viewsChange").classList.remove("negative");
  $("viewsChangeNote").textContent = "Sem dados para comparar";

  if (latestDate) {
    const currentStart = shift(latestDate,-6);
    const previousStart = shift(latestDate,-13);
    const current = series.filter(point => point.date >= currentStart && point.date <= latestDate)
      .reduce((sum,point) => sum + point.views,0);
    const previous = Array.from({length:7},(_,index) => byDate.get(shift(previousStart,index)) || 0)
      .reduce((sum,value) => sum + value,0);
    if (previous > 0) {
      const change = ((current-previous)/previous)*100;
      $("viewsChange").textContent = (change > 0 ? "+" : "") + new Intl.NumberFormat("pt-BR",{maximumFractionDigits:1}).format(change) + "%";
      $("viewsChange").classList.toggle("negative",change < 0);
      $("viewsChangeNote").textContent = "comparado aos 7 dias anteriores";
    } else if (current > 0) {
      $("viewsChange").textContent = "Nova base";
      $("viewsChangeNote").textContent = "sem visualizações no período anterior";
    }
    $("viewsLatest").title = metricFullDate.format(parseDate(latestDate));
  } else {
    $("viewsLatest").title = "";
  }

  const coverage = visible.length < days ? `${visible.length} de ${days} dias do período selecionado estão disponíveis. ` : "";
  const statusText = coverage + (status.syncing ? "Atualizando dados do Instagram…" : !status.configured
    ? "Histórico inicial disponível · atualização automática pendente na hospedagem."
    : status.error ? "Dados salvos · não foi possível atualizar agora. Vamos tentar novamente mais tarde."
    : status.updatedAt ? "Atualizado em " + new Intl.DateTimeFormat("pt-BR",{dateStyle:"short",timeStyle:"short",timeZone:"America/Sao_Paulo"}).format(new Date(status.updatedAt))
    : "Aguardando a primeira atualização do Instagram.");
  $("viewsStatus").textContent = statusText;
  $("exportViews").disabled = visible.length === 0;
  $("viewsRows").replaceChildren(...[...visible].reverse().map(row => {
    const tr = document.createElement("tr");
    const date = document.createElement("td");
    const views = document.createElement("td");
    date.textContent = metricFullDate.format(parseDate(row.date));
    views.textContent = metricNumber.format(Number(row.views));
    tr.append(date,views);
    return tr;
  }));

  title.textContent = originalTitle;
  if (!visible.length) {
    chart.replaceChildren(title,description,svgElement("text",{x:180,y:114,"text-anchor":"middle",class:"chart-empty"},"Sem dados para este período"));
    description.textContent = "Ainda não há dados de visualizações para o período selecionado.";
    $("viewsSelection").textContent = "";
    return;
  }
  chart.setAttribute("tabindex","0");
  const width = 360, height = 220, left = 49, right = 10, top = 18, bottom = 37;
  const plotWidth = width-left-right, plotHeight = height-top-bottom;
  const max = Math.max(1,...series.map(point => point.views));
  const scale = Math.pow(10,Math.floor(Math.log10(max)));
  const upper = Math.ceil(max/scale)*scale;
  const points = series.map((point,index) => ({
    ...point,
    x:left+(chartDays > 1 ? index/(chartDays-1) : .5)*plotWidth,
    y:top+plotHeight-(point.views/upper)*plotHeight
  }));
  const path = points.map((point,index) => (index ? "L" : "M") + point.x.toFixed(1) + " " + point.y.toFixed(1)).join(" ");
  const first = points[0], last = points.at(-1);
  const peak = points.reduce((best,point) => point.views > best.views ? point : best,points[0]);
  description.textContent = `${metricNumber.format(total)} visualizações no período, de ${metricFullDate.format(parseDate(start))} a ${metricFullDate.format(parseDate(end))}. Pico de ${metricNumber.format(peak.views)} em ${metricFullDate.format(parseDate(peak.date))}.`;
  const defs = svgElement("defs");
  const gradient = svgElement("linearGradient",{id:"viewsFill",x1:"0",x2:"0",y1:"0",y2:"1"});
  gradient.append(svgElement("stop",{offset:"0%","stop-color":"#2b87d1","stop-opacity":".3"}),svgElement("stop",{offset:"100%","stop-color":"#2b87d1","stop-opacity":".015"}));
  defs.append(gradient);
  const nodes = [defs,title,description];
  for (let tick=0;tick<=4;tick++) {
    const y = top+(plotHeight/4)*tick;
    const value = upper-(upper/4)*tick;
    nodes.push(svgElement("line",{x1:left,y1:y,x2:width-right,y2:y,class:"chart-grid"}));
    nodes.push(svgElement("text",{x:left-7,y:y+3,"text-anchor":"end",class:"chart-axis"},metricCompact.format(value)));
  }
  nodes.push(svgElement("path",{d:`${path} L ${last.x} ${top+plotHeight} L ${first.x} ${top+plotHeight} Z`,class:"chart-area",fill:"url(#viewsFill)"}));
  nodes.push(svgElement("path",{d:path,class:"chart-line"}));
  const labelIndexes = [...new Set([0,Math.floor((chartDays-1)/2),chartDays-1])];
  for (const index of labelIndexes) {
    const point = points[index];
    nodes.push(svgElement("text",{x:point.x,y:height-11,"text-anchor":index===0?"start":index===chartDays-1?"end":"middle",class:"chart-axis"},metricDate.format(parseDate(point.date))));
  }
  for (const point of points) {
    const dot = svgElement("circle",{cx:point.x,cy:point.y,r:2.4,class:"chart-dot"});
    dot.append(svgElement("title",{},`${metricFullDate.format(parseDate(point.date))}: ${metricNumber.format(point.views)} visualizações`));
    nodes.push(dot);
  }
  const selection = svgElement("g",{class:"chart-selection","aria-hidden":"true"});
  const crosshair = svgElement("line",{x1:0,x2:0,y1:top,y2:top+plotHeight,class:"chart-crosshair"});
  const marker = svgElement("circle",{cx:0,cy:0,r:5,class:"chart-marker"});
  const tooltip = svgElement("g",{class:"chart-tooltip"});
  const tooltipBackground = svgElement("rect",{width:156,height:42,rx:8});
  const tooltipDate = svgElement("text",{x:10,y:15,class:"chart-tooltip-date"});
  const tooltipViews = svgElement("text",{x:10,y:32,class:"chart-tooltip-views"});
  tooltip.append(tooltipBackground,tooltipDate,tooltipViews);
  selection.append(crosshair,marker,tooltip);
  nodes.push(selection);
  chart.replaceChildren(...nodes);
  let selectedIndex = points.length - 1;
  const announcement = $("viewsSelection");
  const selectPoint = (index,announce = false) => {
    selectedIndex = Math.max(0,Math.min(points.length-1,index));
    const point = points[selectedIndex];
    crosshair.setAttribute("x1",point.x);
    crosshair.setAttribute("x2",point.x);
    marker.setAttribute("cx",point.x);
    marker.setAttribute("cy",point.y);
    const tooltipX = Math.max(left+2,Math.min(width-right-158,point.x-78));
    const tooltipY = point.y-top < 52 ? Math.min(top+8,top+plotHeight-46) : point.y-50;
    tooltip.setAttribute("transform",`translate(${tooltipX} ${tooltipY})`);
    tooltipDate.textContent = metricDate.format(parseDate(point.date));
    tooltipViews.textContent = `${metricNumber.format(point.views)} visualizações`;
    selection.classList.add("is-active");
    if (announce) announcement.textContent = `${metricFullDate.format(parseDate(point.date))}: ${metricNumber.format(point.views)} visualizações.`;
  };
  const pointFromPointer = event => {
    const screen = chart.getScreenCTM();
    if (!screen) return selectedIndex;
    const cursor = chart.createSVGPoint();
    cursor.x = event.clientX;
    cursor.y = event.clientY;
    const localX = cursor.matrixTransform(screen.inverse()).x;
    const ratio = Math.max(0,Math.min(1,(localX-left)/plotWidth));
    return Math.round(ratio*(points.length-1));
  };
  chart.onpointermove = event => selectPoint(pointFromPointer(event));
  chart.onpointerdown = event => selectPoint(pointFromPointer(event),true);
  chart.onpointerleave = event => {
    if (event.pointerType === "mouse" && document.activeElement !== chart) selection.classList.remove("is-active");
  };
  chart.onfocus = () => selectPoint(selectedIndex,true);
  chart.onblur = () => selection.classList.remove("is-active");
  chart.onkeydown = event => {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? points.length-1 : selectedIndex + (event.key === "ArrowRight" ? 1 : -1);
      selectPoint(next,true);
    }
  };
  selectPoint(selectedIndex);
}
async function refreshInsights() {
  try {
    const response = await fetch("/api/instagram-insights",{cache:"no-store"});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Não foi possível atualizar as visualizações.");
    insightData = Array.isArray(result.data) ? result.data : [];
    insightStatus = result;
    renderInsights(insightData,insightStatus);
    clearTimeout(insightRefreshTimer);
    insightRefreshTimer = setTimeout(refreshInsights,result.syncing ? 5000 : 300000);
  } catch {
    if (!insightData.length) $("viewsStatus").textContent = "Não foi possível carregar os dados de visualizações.";
    clearTimeout(insightRefreshTimer);
    insightRefreshTimer = setTimeout(refreshInsights,300000);
  }
}
function syncType() {
  const type = field("type").value;
  const url = socialLinks[type];
  $("social").hidden = !url;
  $("noteLabel").querySelector("span").textContent = url ? "Legenda do conteúdo" : "Detalhes";
  if (url) {
    $("native").href = url;
    $("native").textContent = type === "instagram" ? "Abrir Meta Business Suite" : type === "tiktok" ? "Abrir TikTok Studio" : "Abrir " + types[type][0];
  }
}
function open(date, item, type) {
  requestedItem = {date,id:item?.id,type};
  const locked = !canEdit && (item || !publicAgenda);
  $("editAccess").hidden = !locked;
  $("codeAccess").hidden = !codeEnabled;
  $("editAccessMessage").textContent = codeEnabled
    ? "Use seu código para salvar ou excluir tarefas."
    : "Esta sessão tem acesso de leitura.";
  $("editorError").hidden = true;
  $("editorFields").disabled = Boolean(locked);
  $("saveTask").disabled = Boolean(locked);
  for (const id of ["remove","duplicate","complete"]) $(id).disabled = Boolean(locked);
  $("deleteConfirm").hidden = true;
  editing = item?.id || null;
  field("status").querySelector('option[value="Concluído"]')?.remove();
  form.reset();

  field("date").value = date;
  field("endDate").min = date;
  field("type").value = item?.type || type || (filter === "all" ? "tarefa" : filter);
  if (item) for (const name of ["title","status","time","notes","endDate"]) field(name).value = item[name] || "";
  $("formTitle").textContent = item ? "Editar tarefa" : "Nova tarefa";
  $("remove").hidden = !item;
  $("duplicate").hidden = !item;
  $("complete").hidden = !item;
  const archived = item?.status === "Concluído";
  field("status").disabled = archived;
  if (archived) field("status").add(new Option("Concluído","Concluído",true,true));
  $("complete").textContent = archived ? "Reabrir" : "Concluir";
  $("complete").onclick = () => setCompleted(item.id,!archived);
  syncType();
  if (!$("editor").open) $("editor").showModal();
  (locked ? $(codeEnabled ? "editorCode" : "close") : field("title")).focus();
}
for (const [id,[label]] of Object.entries(types)) field("type").append(new Option(label,id));
field("type").onchange = syncType;
field("date").onchange = () => {
  field("endDate").min = field("date").value;
};

$("new").onclick = () => {
  const date = today();
  const inWeek = monday(date) === week;
  open(inWeek ? date : week);
};
$("close").onclick = $("cancel").onclick = () => $("editor").close();
$("prev").onclick = () => { week = shift(week,-7); render(); };
$("next").onclick = () => { week = shift(week,7); render(); };
$("today").onclick = () => { week = monday(today()); render(); };
for (const option of field("status").options) $("statusFilter").append(new Option(option.text,option.value));
$("statusFilter").onchange = render;
$("jump").onchange = () => {
  if ($("jump").value) { week = monday($("jump").value); render(); }
};
$("duplicate").onclick = () => {
  editing = null;
  $("formTitle").textContent = "Duplicar item";
  $("remove").hidden = true;
  $("duplicate").hidden = true;
  field("status").disabled = false;
  $("complete").hidden = true;
  field("status").selectedIndex = 0;
  field("date").focus();
};
$("search").oninput = render;
$("view").onchange = render;
$("insightRange").onchange = () => renderInsights(insightData,insightStatus);
$("exportViews").onclick = () => {
  const days = Number($("insightRange").value || 30);
  const end = insightData.at(-1)?.date || today();
  const start = shift(end,1-days);
  const rows = [...insightData].filter(row => row.date >= start && row.date <= end).sort((a,b) => a.date.localeCompare(b.date));
  if (!rows.length) return;
  const csv = ["data,visualizacoes",...rows.map(row => `${row.date},${Number(row.views)}`)].join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF"+csv],{type:"text/csv;charset=utf-8"}));
  const link = node("a");
  link.href = url;
  link.download = "visualizacoes-instagram-g10.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
};
form.onsubmit = async (event) => {
  event.preventDefault();
  if (!canEdit && (editing || !publicAgenda)) return;
  const data = Object.fromEntries(new FormData(form));
  data.title = data.title.trim();
  if (!data.title) { notice("Informe um título."); field("title").focus(); return; }
  const id = editing || (globalThis.crypto?.randomUUID?.() ?? Date.now() + "-" + Math.random());
  const current = items;
  const previous = current.find(item => item.id === id);
  const record = { ...previous, id, ...data };
  if (publicAgenda && !editing) {
    if (busy) return;
    busy = true;
    revision++;
    try {
      const response = await fetch("https://agenda-g10-corretora.artisticpretzel16.chatgpt.site/api/cadastrar-tarefa", {
        method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({record})
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Não foi possível cadastrar.");
      }
      items = [...items.filter(item => item.id !== result.id),result];
    } catch (error) {
      notice(error.message);
      return;
    } finally {
      busy = false;
    }
  } else if (!await change("/" + id,"PUT",record)) return;
  week = monday(data.date);
  if (filter !== "all") filter = data.type;
  $("search").value = "";
  $("statusFilter").value = "";
  $("editor").close();
  render();
  notice("Item salvo na agenda.");
};
$("remove").onclick = async () => {
  $("deleteConfirm").hidden = false;
  $("keepTask").focus();
};
$("keepTask").onclick = () => {
  $("deleteConfirm").hidden = true;
  $("remove").focus();
};
$("confirmDelete").onclick = async () => {
  if (!canEdit || !editing) return;
  if (!await change("/" + editing,"DELETE")) return;
  $("editor").close();
  render();
  notice("Item excluído.");
};
$("copy").onclick = async () => {
  const notes = field("notes").value.trim();
  if (!notes) { notice("Escreva uma legenda para copiar."); return; }
  try { await navigator.clipboard.writeText(notes); notice("Legenda copiada."); }
  catch { field("notes").select(); notice("Legenda selecionada. Use Ctrl+C para copiar."); }
};
window.addEventListener("focus", refresh);
window.addEventListener("focus", refreshInsights);
setInterval(refresh, 30000);
function escapeCalendar(value) {
  return String(value).replace(/\\/g,"\\\\").replace(/\r?\n/g,"\\n").replace(/[,;]/g,"\\$&");
}
function fold(line) {
  const encoder = new TextEncoder();
  let width = 0;
  let result = "";
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (width + size > 75) { result += "\r\n "; width = 1; }
    result += char;
    width += size;
  }
  return result;
}
$("export").onclick = () => {
  const all = items;
  if (!all.length) { notice("Adicione um item antes de exportar."); return; }
  const stamp = new Date().toISOString().replace(/[-:]/g,"").replace(/\.\d+/,"");
  const lines = ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//G10 Corretora//Agenda G10//PT","CALSCALE:GREGORIAN"];
  for (const item of all) {
    const day = item.date.replace(/-/g,"");
    const timed = item.time ? new Date(item.date + "T" + item.time + ":00-03:00").toISOString().replace(/[-:]/g,"").replace(/\.\d+/,"") : null;
    const description = [types[item.type][0],item.status,item.owner,item.notes,item.link].filter(Boolean).join("\n");
    lines.push("BEGIN:VEVENT","UID:" + item.id + "@agenda-g10","DTSTAMP:" + stamp,
      timed ? "DTSTART:" + timed : "DTSTART;VALUE=DATE:" + day,
      ...(item.endDate && (!timed || item.endDate > item.date) ? [timed
        ? "DTEND:" + new Date(item.endDate + "T" + item.time + ":00-03:00").toISOString().replace(/[-:]/g,"").replace(/\.\d+/,"")
        : "DTEND;VALUE=DATE:" + shift(item.endDate,1).replace(/-/g,"")] : []),
      "SUMMARY:" + escapeCalendar(item.title),"DESCRIPTION:" + escapeCalendar(description),"END:VEVENT");
  }
  lines.push("END:VCALENDAR","");
  const url = URL.createObjectURL(new Blob([lines.map(fold).join("\r\n")], {type:"text/calendar;charset=utf-8"}));
  const link = node("a");
  link.href = url;
  link.download = "agenda-g10.ics";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
};
render();
refreshInsights();
refresh();
const sectionLinks = [...document.querySelectorAll(".section-nav [data-section]")];
const setCurrentSection = (id) => {
  for (const link of sectionLinks) {
    if (link.dataset.section === id) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  }
};
for (const link of sectionLinks) link.addEventListener("click", () => setCurrentSection(link.dataset.section));
if ("IntersectionObserver" in window) {
  const sectionObserver = new IntersectionObserver((entries) => {
    const visible = entries.filter(entry => entry.isIntersecting)
      .sort((a,b) => b.intersectionRatio - a.intersectionRatio)[0];
    if (visible) setCurrentSection(visible.target.id);
  }, {rootMargin:"-100px 0px -55% 0px",threshold:[0,.1,.4,.7]});
  for (const link of sectionLinks) {
    const section = $(link.dataset.section);
    if (section) sectionObserver.observe(section);
  }
}
(async () => {
  try { await updateSession(); } catch { return; }
  render();
  const params = new URLSearchParams(location.search);
  const taskDate = params.get("nova-tarefa");
  const taskId = params.get("item");
  if (taskId) {
    try {
      items = await api("");
      const item = items.find(record => record.id === taskId);
      if (item) { week = monday(item.date); render(); open(item.date,item); }
      else notice("Item não encontrado.");
    } catch { notice("Não foi possível abrir o item."); }
  }
  if (!taskId && taskDate && /^\d{4}-\d{2}-\d{2}$/.test(taskDate)) {
    const day = new Date(taskDate + "T12:00:00Z");
    if (Number.isFinite(+day) && day.toISOString().slice(0,10) === taskDate) {
      week = monday(taskDate);
      render();
      open(taskDate,null,"tarefa");
    }
  }
  if (!canEdit) return;
  const local = readLocal();
  if (!Array.isArray(local) || !local.length) return;
  try {
    for (let i=0; i<local.length; i+=50) await api("/import","POST",local.slice(i,i+50));
    localStorage.removeItem(key);
    await refresh();
  } catch { notice("Os registros antigos continuam neste navegador."); }
})();
