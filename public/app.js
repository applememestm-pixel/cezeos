import { aceTypeRoles, extraFontRoles, readExtraFont, typeFamilies, typeFallbacks, typeMeasures, validateAceType } from './ace-type.js';
import { pageOptions, pageMeasures, paintPageTheme, validatePageTheme } from './ace-page.js';
import { layoutChoices, measurements, paintAceLayout, validateAceLayout } from './ace-layout.js';
import { applyAceColors, colorRoles, defaultColors, parseAceColor, paintAceColors, validateAceColors } from './ace-palette.js';
import { openAce, sealAce } from './ace-sync.js';
import { aceOptions, applySavedAce, canRestoreAce, canResetAceEdits, previewAce, resetAce, resetAceEdits, resolveAce, restoreAce, applyAceLayout, applyAceType, savedType, savedLayout, saveAce, savedAce, savedBackground, savedFont, savedIcon, savedColors, safeMode, applyAceBackground, savedWallpapers, savedActionIcon, savedPackageInfo } from './ace.js';
import { readBackground } from './ace-background.js';
import { readThemeWallpapers, wallpaperFiles, wallpaperVariants } from './ace-wallpapers.js';
import { iconLimit, parseAceIcon, renderAceIcon, renderAceReaction } from './ace-icon.js';
import { readFont, showFont } from './ace-font.js';
import { readFontMetadata, unicodeRange } from './ace-font-metadata.js';
import { acePackageLimit, exportAcePackage, importAcePackage } from './ace-package.js';
import { makeThemePreview } from './ace-preview.js';
import { metadataTextLimits, themeMetadata, themePlatforms } from './ace-manifest.js';
import { acePresets } from './ace-presets.js';
import {icon} from './icons.js';
import { choice } from './controls.js';
import { escape, uri, link, params, time, day, btn, idAttr, empty, heading, stack, panel, row, avatar, plural, mediaUrl } from './ui.js';
import { postCard, initGalleries } from './cards.js';
import { openComposer, uploadFile, discardUpload } from './composer.js';
import { openViewer } from './viewer.js';
const $=(selector)=>document.querySelector(selector);
const main=$('#main'), dialog=$('#dialog'), content=$('#dialog-body'), warning=$('#dialog-error'), pop=$('#popover');
const standaloneAppearance=document.body.hasAttribute('data-appearance-only');
const offlineAppearance=document.body.hasAttribute('data-appearance-offline')||location.protocol==='file:';
const appearanceLink=standaloneAppearance?location.pathname:'/socials#appearance';
const state={me:null, providers:{}, view:'welcome', id:'', tab:'', mode:'all', filter:'', scope:'', groups:[], posts:new Map(), comments:new Set(), commentNext:new Map(), renderToken:0, more:null, fresh:'', seen:'', boardInfo:null};
const nav=[['feed','Лента','feed'],['people','Друзья','people'],['groups','Сообщества','groups'],
  ['boards','Коллекции','bookmark'],['audio','Музыка','music'],['video','Видео','video'],['live','Прямой эфир','video'],['photo','Фотографии','photo'],['wiki','Статьи и Wiki','book'],['regions','Регионы','globe'],['governance','Синклит','people'],['settings','Настройки','settings']];
const modes={all:'Все записи',social:'Подписки',groups:'Сообщества',work:'Произведения'};
const feedKinds=[['','Все'],['photo','Фото'],['audio','Музыка'],['video','Видео'],['article','Статьи'],['file','Файлы'],['link','Ссылки']];
const scopes=[['','Всё'],['original','Оригиналы'],['reposts','Репосты и цитаты']];
const boardVisibility=[['private','Приватная — только я'],['public','Публичная']];
async function request(path,method='GET',body){
  const options={method,signal:AbortSignal.timeout(12000)};
  if(body!==undefined){options.headers={'Content-Type':'application/json'}; options.body=JSON.stringify(body);}
  let response;
  try { response=await fetch('/api/'+path,options); }
  catch (error) {
    if(error.name==='TimeoutError') throw new Error('CeZeOs не ответил за 12 секунд. Проверьте подключение и повторите попытку.');
    throw error;
  }
  const data=await response.json();
  if(!response.ok) throw new Error(data.error||'Не удалось выполнить запрос.');
  return {data,next:response.headers.get('X-Next-Cursor')};
}
async function api(path,method='GET',body){
  return (await request(path,method,body)).data;
}
let timer;
function tell(message){
  $('#toast').textContent=message;
  clearTimeout(timer);
  timer=setTimeout(()=>{$('#toast').textContent='';},3600);
}
function open(title,html,appearanceWindow){
  closePopover(false);
  if(appearanceWindow) dialog.dataset.aceWindow=appearanceWindow;
  else delete dialog.dataset.aceWindow;
  $('#dialog-title').textContent=title;
  content.innerHTML=html;
  warning.hidden=true;
  if(!dialog.open) dialog.showModal();
  if(appearanceWindow) $('#close').focus({preventScroll:true});
}
function readColors(form) {
  const input={light:{},dark:{}};
  for(const [name,value] of new FormData(form)){
    const match=/^color-(light|dark)-(.+)$/.exec(name);
    if(match&&typeof value==='string'&&value.trim()) input[match[1]][match[2]]=value.trim();
  }
  return validateAceColors(input);
}

function fillColors(form,colors) {
  for(const mode of ['light','dark']) for(const role of Object.keys(colorRoles)){
    form.elements.namedItem('color-'+mode+'-'+role).value=colors[mode]?.[role]??'';
  }
}

function acePaletteFields(colors) {
  return '<div class="ace-palette-modes" role="group" aria-label="Палитра">'+
    [['light','Светлая'],['dark','Тёмная']].map(([mode,title])=>
      '<button class="btn" type="button" data-ace-palette-mode="'+mode+'" aria-controls="ace-palette-'+mode+
      '" aria-pressed="'+(mode==='light')+'">'+title+'</button>').join('')+'</div>'+
    ['light','dark'].map(mode=>
    '<div class="ace-setting-block" id="ace-palette-'+mode+'" data-ace-colors-mode="'+mode+'"'+(mode==='dark'?' hidden':'')+'><div class="ace-color-grid">'+
      Object.entries(colorRoles).map(([role,label])=>{
        const name='color-'+mode+'-'+role, fallback=defaultColors(mode)[role], value=colors[mode]?.[role]??'';
        return '<div class="ace-color-row"><input type="hidden" name="'+name+'" value="'+escape(value)+'">'+
          '<button type="button" class="ace-color-edit" data-action="ace-open-color" data-ace-color="'+name+'" aria-haspopup="dialog">'+
          '<span class="ace-color-chip" aria-hidden="true"></span><span>'+label+'</span><code></code></button>'+
          '<button type="button" class="ace-color-reset" data-ace-color-reset="'+name+'" aria-label="Вернуть базовый цвет: '+label+'" title="Вернуть базовый цвет">'+icon('x',14)+'</button></div>';
      }).join('')+'</div></div>').join('');
}
function syncAceSwatches(form) {
  const palette=form.elements.namedItem('palette').value;
  for(const picker of form.querySelectorAll('[data-ace-color]')){
    const input=form.elements.namedItem(picker.dataset.aceColor);
    const [,mode,role]=picker.dataset.aceColor.split('-');
    const color=parseAceColor(input.value)??defaultColors(mode,palette)[role];
    picker.style.setProperty('--swatch',color);
    picker.querySelector('code').textContent=color;
  }
}
function aceColorChannels(hex) {
  return hex.slice(1).match(/../g).map(channel=>parseInt(channel,16));
}
function openAceColor(name) {
  const form=$('#ace-form'), [,mode,role]=name.split('-');
  const hex=parseAceColor(form.elements.namedItem(name).value)??defaultColors(mode,form.elements.palette.value)[role];
  const channels=aceColorChannels(hex);
  open(colorRoles[role],'<form id="ace-color-picker" data-target="'+name+'">'+
    '<div class="ace-color-sample" aria-hidden="true" style="--swatch:'+hex+'"></div>'+
    '<label class="field">HEX, RGB или HSL<input name="notation" value="'+hex+'" required maxlength="64" spellcheck="false"></label>'+
    '<div class="ace-rgb">'+['R','G','B'].map((channel,index)=>'<label class="field">'+channel+
      '<input type="number" name="'+channel+'" min="0" max="255" step="1" required value="'+channels[index]+'"></label>').join('')+'</div>'+
    '<div class="dialog-actions"><button type="submit" class="btn primary">Применить цвет</button></div></form>','color');
}
content.addEventListener('input',event=>{
  const picker=event.target.form;
  if(picker?.id!=='ace-color-picker') return;
  const {notation,R,G,B}=picker.elements;
  const channels=[R,G,B];
  notation.setCustomValidity('');
  if(event.target===notation){
    const hex=parseAceColor(notation.value);
    if(!hex) return;
    aceColorChannels(hex).forEach((value,index)=>{channels[index].value=value;});
  } else {
    if(!channels.every(channel=>channel.validity.valid)) return;
    notation.value=parseAceColor('rgb('+channels.map(channel=>channel.value).join(',')+')');
  }
  picker.firstElementChild.style.setProperty('--swatch',parseAceColor(notation.value));
});
content.addEventListener('submit',event=>{
  const picker=event.target;
  if(picker.id!=='ace-color-picker') return;
  event.preventDefault();
  event.stopPropagation();
  const hex=parseAceColor(picker.elements.notation.value);
  if(!hex){
    picker.elements.notation.setCustomValidity('Введите цвет в HEX, RGB или HSL.');
    picker.elements.notation.reportValidity();
    return;
  }
  const form=$('#ace-form');
  form.elements.namedItem(picker.dataset.target).value=hex;
  syncAceSwatches(form);
  previewAppearanceForm(form);
  dialog.close();
});

const aceLayoutLabels={
  radius:'Радиус карточек',button:'Высота кнопок',row:'Высота строки',gap:'Отступы',
  sidebar:'Ширина панели',avatar:'Размер аватара',icon:'Размер иконок',input:'Радиус поля ввода',
  zoom:'Масштаб интерфейса (%)',blur:'Размытие панелей',alpha:'Непрозрачность карточек (%)',
  wallpaperZoom:'Масштаб обоев (%)',wallpaperBlur:'Размытие обоев',panelSide:'Положение навигации',scrollbars:'Полоса прокрутки',
  selection:'Выделение текста',activeMark:'Метка активного элемента',motionSpeed:'Скорость движения',
  pageMotion:'Переход между страницами',chatMotion:'Открытие чата',messageMotion:'Появление записей',
  reactionMotion:'Реакции',notificationMotion:'Уведомления',shadows:'Тени',
  wallpaperPosition:'Положение обоев',wallpaperPattern:'Узор фона'
};
const aceLayoutValues={
  start:'Слева',end:'Справа',standard:'Штатный режим',thin:'Тонкая',accent:'Акцент',
  underline:'Подчёркивание',fast:'Быстро',slow:'Медленно',fade:'Плавное появление',none:'Выключено',
  subtle:'Мягкие',center:'По центру',top:'Сверху',bottom:'Снизу',dots:'Точки',grid:'Сетка'
};

function readLayout(form) {
  const values={};
  for(const [name,value] of new FormData(form)){
    if(!name.startsWith('layout-')||typeof value!=='string'||!value.trim()) continue;
    const key=name.slice(7);
    values[key]=Object.hasOwn(measurements,key)?Number(value):value;
  }
  return validateAceLayout(values);
}

function fillLayout(form,layout) {
  for(const key of [...Object.keys(measurements),...Object.keys(layoutChoices)]){
    const input=form.elements.namedItem('layout-'+key);
    if(input) input.value=layout[key]??'';
  }
}

function aceLayoutFields(layout,keys) {
  return '<div class="ace-fields">'+keys.map(key=>{
    if(Object.hasOwn(measurements,key)){
      const [min,max,initial]=measurements[key];
      return field('layout-'+key,aceLayoutLabels[key],
        'type="number" step="1" min="'+min+'" max="'+max+'" placeholder="'+initial+'"',layout[key]??'');
    }
    return '<label class="field">'+aceLayoutLabels[key]+'<select name="layout-'+key+'"><option value="">По теме</option>'+
      layoutChoices[key].map(value=>'<option value="'+value+'"'+(layout[key]===value?' selected':'')+'>'+aceLayoutValues[value]+'</option>').join('')+
      '</select></label>';
  }).join('')+'</div>';
}

const typeRoleLabel={
  interface:'Интерфейс',messages:'Текст сообщений и записей',headings:'Заголовки',usernames:'Имена пользователей',
  communities:'Названия сообществ',code:'Код',metadata:'Время, даты и подписи',emoji:'Эмодзи'
};
const typeValueLabel={sans:'Medeo Sans',serif:'Medeo Serif',mono:'Medeo Mono',portable:'Шрифт темы',
  system:'Системный',emoji:'Системные эмодзи'};
const typeMeasureLabel={scale:'Размер текста (%)',weight:'Толщина букв',lineHeight:'Высота строки (%)',tracking:'Расстояние между буквами'};
function readType(form) {
  const values={};
  for(const [name,value] of new FormData(form)){
    const parts=/^type-([a-z]+)-([A-Za-z]+)$/.exec(name);
    if(!parts||typeof value!=='string'||value==='') continue;
    const [,role,key]=parts;
    const roleStyle=values[role]??={};
    roleStyle[key]=Object.hasOwn(typeMeasures,key)?Number(value):key==='italic'?value==='italic':value;
  }
  return validateAceType(values);
}
function fillType(form,typography) {
  for(const role of aceTypeRoles) for(const key of ['family','fallback','italic',...Object.keys(typeMeasures)]){
    const value=typography[role]?.[key];
    form.elements.namedItem('type-'+role+'-'+key).value=key==='italic'&&value!==undefined?
      (value?'italic':'normal'):value??'';
  }
}
const typeHints={
  scale:'100% — исходный размер.', weight:'400 — обычный, 700 — жирный.',
  lineHeight:'150% — высота в полтора размера шрифта.', tracking:'0 — без изменений, 5 — чуть свободнее.'
};
let aceTypeRole='interface';
function switchAceTypeRole(role) {
  aceTypeRole=role;
  for(const button of main.querySelectorAll('[data-ace-type-role]')){
    button.setAttribute('aria-pressed',String(button.dataset.aceTypeRole===role));
  }
  for(const panel of main.querySelectorAll('[data-ace-type-panel]')){
    panel.hidden=panel.dataset.aceTypePanel!==role;
  }
}
function aceTypeFields(typography) {
  const roleButtons=aceTypeRoles.map(role=>'<button type="button" class="btn" data-ace-type-role="'+role+
    '" aria-controls="ace-type-'+role+'" aria-pressed="'+(aceTypeRole===role)+'">'+typeRoleLabel[role]+'</button>').join('');
  return '<div class="ace-type-blocks"><h3>Шрифт отдельных элементов</h3>'+
    '<p class="muted small">Выбери, какой текст хочешь изменить. Пустое поле оставляет значение темы.</p>'+
    '<div class="ace-role-buttons" role="group" aria-label="Какой текст изменить">'+roleButtons+'</div>'+
    aceTypeRoles.map(role=>{
      const style=typography[role]??{};
      const choice=(key,label,options)=>'<label class="field">'+label+'<select name="type-'+role+'-'+key+'">'+
        '<option value="">Как в теме</option>'+options.map(([value,name])=>'<option value="'+value+'"'+
          ((key==='italic'?style.italic!==undefined&&(style.italic?'italic':'normal')===value:style[key]===value)?' selected':'')+'>'+name+'</option>').join('')+
        '</select></label>';
      return '<section id="ace-type-'+role+'" class="ace-setting-block ace-type-panel" data-ace-type-panel="'+role+
        '" aria-label="'+typeRoleLabel[role]+'"'+(aceTypeRole===role?'':' hidden')+'><div class="ace-fields">'+
        choice('family','Шрифт',typeFamilies.map(key=>[key,typeValueLabel[key]]))+
        choice('fallback','Резервный шрифт',typeFallbacks.map(key=>[key,typeValueLabel[key]]))+
        choice('italic','Начертание',[['normal','Прямое'],['italic','Курсив']])+
        Object.entries(typeMeasures).map(([key,[min,max]])=>{
          const name='type-'+role+'-'+key;
          return '<div class="ace-number-setting">'+field(name,typeMeasureLabel[key],
            'type="number" step="1" min="'+min+'" max="'+max+'" aria-describedby="'+name+'-help"',style[key]??'')+
            '<small class="muted" id="'+name+'-help">'+typeHints[key]+' От '+min+' до '+max+'.</small></div>';
        }).join('')+'</div><p class="muted small">Резервный шрифт используется, когда в основном нет нужного символа.</p>'+
        btn('ace-reset-type-role','Сбросить настройки этого текста',{data:'data-role="'+role+'"'})+'</section>';
    }).join('')+'</div>';
}

async function previewCatalogTheme(id,version) {
  const response=await fetch('/api/ace-catalog/'+uri(id)+'?version='+uri(version));
  if(!response.ok) throw new Error('Версия темы недоступна.');
  const theme=await importAcePackage(await response.blob());
  const tokens=resolveAce({version:1,tokens:theme.tokens});
  const wallpaper=theme.wallpapers?.[document.documentElement.dataset.theme]??theme.background;
  const image=wallpaper?await readBackground(new Blob([wallpaper],{type:'image/png'})):null;
  const font=theme.font?await new FontFace('ACE Catalog Preview',theme.font).load():null;
  const background=image?URL.createObjectURL(new Blob([image],{type:'image/png'})):null;
  const swatch=theme.preview?URL.createObjectURL(new Blob([theme.preview],{type:'image/png'})):null;
  const credit=theme.metadata;
  if(font) document.fonts.add(font);
  open(theme.name,'<div class="ace-catalog-preview"><span aria-hidden="true">'+
    (theme.icon?renderAceIcon(theme.icon):icon('feed'))+
    '</span><strong>Лента</strong><p>Добро пожаловать в CeZeOs</p><div class="ace-preview-accent">Пример акцента</div>'+
    '<span class="ace-theme-action" aria-hidden="true">'+renderAceReaction(theme.actionIcon)+'</span></div>'+
    (credit?.description?'<p class="preline">'+escape(credit.description)+'</p>':'')+
    (credit?.author?'<p>Автор темы · '+escape(credit.author)+'</p>':'')+
    (credit?.license?'<p>Лицензия · '+escape(credit.license)+'</p>':'')+
    (swatch?'<details><summary>Светлая и тёмная палитры</summary><img width="400" height="200" alt="Образцы палитры темы"></details>':''));
  if(swatch) dialog.querySelector('details img').src=swatch;
  const sample=$('.ace-catalog-preview');
  sample.dataset.palette=tokens.palette;
  sample.dataset.font=tokens.typography;
  sample.dataset.size=tokens.textSize;
  sample.dataset.density=tokens.density;
  sample.dataset.corners=tokens.corners;
  for(const key of ['iconStyle','iconSet','iconSize','iconWeight','iconColor','avatarShape']) sample.dataset['ace'+key[0].toUpperCase()+key.slice(1)]=tokens[key];
  if(tokens.direction!=='system') sample.dir=tokens.direction;
  paintAceColors(sample,acePresets.find(preset=>preset.id===tokens.palette)?.mode??document.documentElement.dataset.theme,theme.colors??{},tokens.palette);
  if(theme.layout) paintAceLayout(sample,theme.layout);
  if(font) sample.style.fontFamily='"ACE Catalog Preview", '+getComputedStyle(sample).fontFamily;
  if(background) sample.style.setProperty('--ace-preview-background','url("'+background+'")');
  dialog.addEventListener('close',()=>{
    if(font) document.fonts.delete(font);
    if(background) URL.revokeObjectURL(background);
    if(swatch) URL.revokeObjectURL(swatch);
  },{once:true});
}

function navItem([page,title,symbol]){
  const selected=state.view===page || page==='groups'&&state.view==='group' || page==='boards'&&state.view==='board';
  const glyph=page==='feed'?(renderAceIcon(aceIconDraft)||icon(symbol)):icon(symbol);
  return '<a href="'+(page==='live'?'/live.html':link(page))+'"'+(selected?' aria-current="page"':'')+'>'+glyph+'<span>'+title+'</span></a>';
}
const pageAppearanceKey='cezeos-ace-page-style';
const platformNames={web:'Веб',desktop:'Компьютер',android:'Android',ios:'iOS'};
function packageFields() {
  const saved=savedPackageInfo();
  const meta=saved?.metadata??{};
  return '<div class="ace-setting-block"><h3>Сведения для экспорта</h3>'+
    field('package-name','Название темы','maxlength="100"',saved?.name??'Моя тема CeZeOs')+
    field('package-version','Версия','maxlength="40" placeholder="1.0.0"',meta.version)+
    field('package-author','Автор','maxlength="'+metadataTextLimits.author+'"',meta.author)+
    area('package-description','Описание','maxlength="'+metadataTextLimits.description+'"',meta.description)+
    field('package-license','Лицензия','maxlength="'+metadataTextLimits.license+'"',meta.license)+
    '<fieldset><legend>Совместимые платформы</legend>'+themePlatforms.map(key=>
      '<label><input type="checkbox" name="package-platforms" value="'+key+'"'+((meta.platforms??themePlatforms).includes(key)?' checked':'')+'> '+platformNames[key]+'</label>').join('')+
    '</fieldset></div>';
}
function readPackageInfo(fields) {
  const name=String(fields.get('package-name')||'').trim()||'Моя тема CeZeOs';
  const platforms=fields.getAll('package-platforms');
  const metadata=Object.fromEntries(['version','author','description','license'].map(key=>
    [key,String(fields.get('package-'+key)||'').trim()]).filter(([,value])=>value));
  if(platforms.length) metadata.platforms=platforms;
  try { return {name,metadata:themeMetadata(metadata)}; }
  catch { throw new Error('Проверьте версию и сведения о пакете оформления.'); }
}
function fillPackageFields(form, theme) {
  form.elements.namedItem('package-name').value=theme.name;
  for (const key of ['version','author','description','license']) {
    form.elements.namedItem('package-'+key).value=theme.metadata?.[key]??'';
  }
  for (const option of form.querySelectorAll('[name="package-platforms"]')) {
    option.checked=(theme.metadata?.platforms??themePlatforms).includes(option.value);
  }
}
const pageAppearanceEnabled=()=>{
  if(safeMode()) return false;
  try{return localStorage.getItem(pageAppearanceKey)!=='off';}
  catch{return true;}
};
let renderedPageTheme=null;
const applyRenderedPageTheme=()=>paintPageTheme(main,document.documentElement.dataset.theme,
  pageAppearanceEnabled()?renderedPageTheme:null);
let editedPageTheme=null;
let aceBackgroundDraft;
let aceSourceDraft;
let aceWallpaperDraft={};
const wallpaperLabels={main:'Общий фон',light:'Фон светлого режима',dark:'Фон тёмного режима',
  chat:'Фон чатов Aquamarine',chatLight:'Светлый фон чатов Aquamarine',chatDark:'Тёмный фон чатов Aquamarine'};
let aceFontDraft;
let aceRoleFontsDraft={};
function fontDetails(role, bytes) {
  return '<div class="ace-setting-block" data-ace-font-info="'+role+'"'+(bytes?'':' hidden')+
    '><h4>Сведения о шрифте</h4><div></div></div>';
}
function refreshFontDetails() {
  for (const details of document.querySelectorAll('[data-ace-font-info]')) {
    const role=details.dataset.aceFontInfo;
    const bytes=role==='interface'?aceFontDraft:aceRoleFontsDraft[role];
    details.hidden=!bytes;
    details.lastElementChild.replaceChildren();
    if(bytes) void showAceFontDetails(details);
  }
}
let aceIconDraft=savedIcon();
let aceActionIconDraft=savedActionIcon();
let aceResourceRequest=0;
applySavedAce();
const authPages = new Set(['welcome','login','register','aquamarine-login']);

function navigation(){
  if(standaloneAppearance) return;
  $('#navigation').innerHTML=nav.map(entry=>(['audio','regions'].includes(entry[0])?'<div class="nav-divider"></div>':'')+navItem(entry)).join('')+
    btn('compose','Новая запись',{css:'btn primary rail-compose',symbol:'plus'});
  $('#mobile').innerHTML=navItem(nav[0])+navItem(nav[1])+btn('compose','Создать',{css:'create',symbol:'plus'})+navItem(['groups','Группы','groups'])+navItem(['profile','Профиль','user']);
  $('#account').innerHTML=state.me
    ? '<button type="button" class="btn logged" data-action="account" aria-label="Меню профиля">'+avatar(state.me,'round')+'<span class="account-name">'+escape(state.me.name)+'</span>'+icon('caret',15)+'</button>'
    : '<a class="btn header-entry" href="'+link(state.view==='login'?'register':'login')+'">'+(state.view==='login'?'Регистрация':'Войти')+'</a>';
}
function governanceView(data) {
  const title=heading('Синклит и Триумвират','Общие для всех Регионов CeZeOs');
  if (!data.available) return title+empty('Общий сервер управления пока недоступен.');
  const seats=data.triumvirs.length?data.triumvirs.map(person=>row(
    '<strong>@'+escape(person.nickname)+'</strong>'+
    '<span class="muted small">'+(person.verified?'Aquamarine подтверждён':'Ожидает подтверждения Aquamarine')+'</span>'
  )).join(''):'<p class="muted">Состав Триумвирата ещё не задан.</p>';
  const tri=panel('<h2>Триумвират</h2>'+seats);
  const summary='<h2>Синклит</h2><p class="muted small">Участников: '+data.members+'</p>';
  if (!data.local) {
    return title+stack(tri+panel(summary+'<p class="muted">Заявки и голосование доступны на общем сервере управления.</p>'+
      row('<a class="btn primary" href="'+escape(data.home)+'/#governance">Перейти в Синклит</a>')));
  }

  const { roles, application, applications, cases }=data;
  const statuses={pending:'На рассмотрении',approved:'Принята',rejected:'Отклонена',withdrawn:'Отозвана'};
  let recruitment='';
  if (roles.synclit) recruitment='<p>Вы участник Синклита.</p>'+row(btn('case-create','Внести дело',{css:'btn primary'}));
  else if (roles.triumvir) recruitment='<p class="muted">Здесь можно рассматривать заявки и голосовать по делам.</p>';
  else if (!state.me) recruitment=row(btn('account','Войти, чтобы подать заявку',{css:'btn primary'}));
  else {
    const status=application?'<p>Ваша заявка: '+statuses[application.status]+'</p>':'';
    const control=application?.status==='pending'
      ? btn('application-withdraw','Отозвать заявку',{data:idAttr(application.id)})
      : btn('application-create','Подать заявку',{css:'btn primary'});
    recruitment=status+row(control);
  }

  const votes=(item,key,yes,no)=>row(
    btn(key,yes,{data:idAttr(item.id)+' data-active="true"',css:'btn primary'})+
    btn(key,no,{data:idAttr(item.id)+' data-active="false"'}));
  const tally=item=>'<p class="muted small">За: '+item.for+' · Против: '+item.against+'</p>';
  const reviews=roles.triumvir?'<h2>Заявки в Синклит</h2>'+
    (applications.map(item=>panel('<h3>'+escape(item.name)+'</h3><p class="muted small">@'+escape(item.handle)+'</p>'+
      '<p class="preline">'+escape(item.body)+'</p>'+tally(item)+
      (item.voted?'<p class="muted small">Ваш голос учтён.</p>':votes(item,'application-vote','Принять','Отклонить'))
    )).join('')||empty('Заявок на рассмотрении нет.')):'';
  const details=cases.map(item=>panel('<h3>'+escape(item.title)+'</h3><p class="muted small">'+
    ({pending:'На голосовании',approved:'Одобрено',rejected:'Отклонено'})[item.status]+'</p>'+
    '<p class="preline">'+escape(item.body)+'</p>'+tally(item)+
    (roles.triumvir && item.status==='pending' && !item.voted && item.author!==state.me?.id ? votes(item,'case-vote','За','Против'):'')
  )).join('');
  return title+stack(tri+panel(summary+recruitment)+reviews+(details?'<h2>Дела Синклита</h2>'+details:''));
}

function regionsView(data) {
  const local=panel('<h2>'+escape(data.local.name)+'</h2><p class="muted small">Текущий Регион</p>'+
    '<p class="region-id small">'+escape(data.local.id)+'</p>');
  const remote=data.peers.map(peer=>panel('<h3>'+escape(peer.name||peer.origin)+'</h3>'+
    '<p class="muted small">'+(peer.available?'Подпись подтверждена':'Недоступен или подпись не подтверждена')+'</p>'+
    (peer.available?'<a class="btn" href="'+link('regions',peer.id)+'">Публичные записи</a>':''))).join('');
  return heading('Регионы')+stack(local+'<h2>Доверенные Регионы</h2>'+
    (remote||empty('Другие Регионы ещё не подключены.')));
}

function aquaStatus(data) {
  if (!state.me) return '<p class="muted">Войдите, чтобы подключить Aquamarine.</p>';
  if (data.linked) return row('<span class="ecosystem-badge">'+icon('check',16)+'Aquamarine подключён</span>'+
    (data.available?btn('aqua-link','Обновить подтверждение Aquamarine')+btn('aqua-grant','Подтверждение для Aquamarine')+
      btn('aqua-profile-copy','Скопировать данные профиля'):'')+btn('aqua-unlink','Отключить'));
  if (!data.available) return '<p class="muted">В этом Регионе подтверждение Aquamarine пока не настроено.</p>';
  return '<p class="muted">После подтверждения в профиле появится отметка Aquamarine.</p>'+
    row(btn('aqua-link','Подключить Aquamarine',{css:'btn primary'}));
}

function groupLink(group){
  return '<a class="list-item" href="'+link('group',group.id)+'">'+avatar(group)+'<div><div class="list-title ace-group-name">'+escape(group.name)+'</div><small class="muted">'+escape(group.closed?'Закрытое сообщество':group.bio)+'</small></div></a>';
}
function sidebar(){
  if(standaloneAppearance) return;
  const groups=state.groups.slice(0,3).map(groupLink).join('');
  $('#sidebar').innerHTML=(groups?'<section class="panel side-card"><h2>Сообщества</h2>'+groups+
    '<a href="#groups">Все сообщества</a></section>':'')+'<a class="panel side-wiki" href="#wiki">'+icon('book')+'<div><div class="list-title">Энциклопедия</div><small>История и проекты CeZeOs</small></div></a>';
}
function composeCard(group=''){
  const data='data-group="'+escape(group)+'"';
  return '<section class="panel composer"><div class="composer-line">'+avatar(state.me,'round')+btn('compose','Что нового?',{css:'composer-start',data})+
    btn('compose','Новая запись',{css:'btn primary',symbol:'plus',data})+'</div><div class="composer-tools">'+
    [['image','photo','Фото'],['audio','music','Музыка'],['video','video','Видео'],['article','book','Статья']].map(([key,symbol,label])=>btn('compose',label,{css:'ghost',symbol,data:data+' data-kind="'+key+'"'})).join('')+'</div></section>';
}
// ---- записи ----
function registerPosts(list){
  for(const post of list){
    state.posts.set(post.id,post);
    const original=post.original;
    if(original&&!original.deleted&&!original.unavailable&&!state.posts.has(original.id)) state.posts.set(original.id,original);
  }
}
const postHtml=post=>postCard(post,{me:state.me,comments:state.comments,reactionGlyph:renderAceReaction(aceActionIconDraft)});
const moreButton=()=>state.more?.next?'<div class="more" id="more">'+btn('more','Показать ещё',{css:'btn'})+'</div>':'';
function postList(posts){
  if(!posts.length) return empty('Здесь пока нет публикаций.');
  return '<div class="stack" id="post-list">'+posts.map(postHtml).join('')+'</div>'+moreButton();
}
function peopleList(people){
  if(!people.length) return empty('Никого не найдено.');
  return '<div class="panel panel-pad">'+people.map(person=>'<a class="list-item" href="'+link('profile',person.id)+'">'+avatar(person,'round')+'<div><div class="list-title ace-user-name">'+escape(person.name)+'</div><div class="muted small">@'+escape(person.handle)+(person.following?' · Вы подписаны':'')+(person.friendship?.recipient===state.me?.id&&person.friendship?.status==='pending'?' · Заявка в друзья':'')+'</div></div></a>').join('')+'</div>';
}
function hero(subject,detail,controls,stats=''){
  const banner=subject.cover?'<img src="'+mediaUrl(subject.cover)+'" alt="" decoding="async">':'';
  return '<section class="panel hero"><div class="hero-banner">'+banner+'</div><div class="hero-content">'+avatar(subject,'big')+
    '<h1>'+escape(subject.name)+'</h1>'+(subject.aquamarine?'<span class="ecosystem-badge">'+icon('check',16)+'Aquamarine</span>':'')+'<p class="muted small">'+escape(detail)+'</p>'+
    (subject.bio?'<p class="preline">'+escape(subject.bio)+'</p>':'')+stats+row(controls)+'</div></section>';
}
const tabs=(items,current,base)=>'<div class="tabs" role="tablist">'+items.map(([key,title])=>
  '<a class="tab" role="tab" href="'+base(key)+'" aria-selected="'+(key===current)+'">'+title+'</a>').join('')+'</div>';
function boardCard(board){
  const cover=board.cover?'<img src="'+board.cover+'" alt="" loading="lazy" decoding="async">':icon(board.system==='liked'?'heart':'bookmark',34);
  return '<a class="board-card" href="'+link('board',board.id)+'"><div class="board-cover">'+cover+'</div><div class="board-info"><strong>'+escape(board.title)+'</strong>'+
    '<small>'+(board.visibility==='private'?icon('lock',13):icon('globe',13))+board.count+' '+plural(board.count,['запись','записи','записей'])+'</small></div></a>';
}
function chips(items,current,action,label){
  return '<div class="chips" aria-label="'+label+'">'+items.map(([key,title])=>btn(action,title,{css:'chip',data:'data-key="'+key+'" aria-pressed="'+(current===key)+'"'})).join('')+'</div>';
}
function providerOption(key, name, symbol) {
  const mark=key.startsWith('aquamarine')?'<img src="/assets/aquamarine.png" width="22" height="22" alt="">':icon(symbol,22);
  const label='<span>'+name+'</span>';
  if(state.providers[key]){
    const target=key==='aquamarine'?'#aquamarine-login':key==='aquamarineTelegram'
      ?'/api/auth/telegram/start?via=aquamarine':'/api/auth/telegram/start';
    return '<a class="btn provider" href="'+target+'">'+mark+label+'</a>';
  }
  return '<div class="provider provider-unavailable">'+mark+label+'<small>Недоступен</small></div>';
}

function welcome(page){
  const signIn=page==='login';
  const error=new URLSearchParams(location.search).get('auth');
  const message=error==='cancelled'?'Вход отменён. Можно попробовать снова.':
    error==='aqua-link-required'?'Этот Telegram не привязан к Aquamarine. Выберите привязанный аккаунт или подключите Telegram в настройках Aquamarine.':
    error==='failed'?'Не удалось завершить вход. Попробуйте снова.':'';
  const panelTitle=signIn?'Войти в CeZeOs':'Создать аккаунт';
  const switchPage=signIn?'register':'login';
  const switchLabel=signIn?'Создать аккаунт':'Войти';
  return '<div class="welcome-layout"><section class="panel welcome-account" aria-labelledby="entry-heading"><h1 id="entry-heading">'+panelTitle+'</h1>'+
    '<p class="muted welcome-account-note">'+(signIn?'Используйте сервис, к которому привязан аккаунт.':'Выберите сервис для регистрации.')+'</p>'+
    (message?'<p class="form-error" role="alert">'+message+'</p>':'')+
    '<div class="providers">'+(state.providers.aquamarine?providerOption('aquamarine','Aquamarine','user'):'')+providerOption('telegram','Telegram','telegram')+(state.providers.aquamarineTelegram?providerOption('aquamarineTelegram','Aquamarine через Telegram','user'):'')+'</div>'+
    '<div class="welcome-other"><span>'+ (signIn?'Впервые здесь?':'Уже есть аккаунт?') +'</span> <a href="'+link(switchPage)+'">'+switchLabel+'</a></div>'+
    '<div class="welcome-preview"><a class="btn" href="#feed">'+icon('feed',17)+'Смотреть ленту</a>'+
    (state.providers.demo?btn('demo','Деморежим',{css:'ghost'}):'')+'</div></section></div>';
}
function mobileSections(){
  const links=nav.slice(3).map(([page,title,symbol])=>'<a class="list-item" href="'+(page==='live'?'/live.html':link(page))+'">'+icon(symbol)+'<span>'+title+'</span></a>').join('');
  return '<nav class="mobile-sections" aria-label="Другие разделы">'+panel(links)+'</nav>';
}
// Страница списка записей: тело — массив с заголовком X-Next-Cursor или объект { posts, next }.
async function page(path,values){
  const result=await request(path+'?'+params(values));
  const list=Array.isArray(result.data)?result.data:result.data.posts;
  state.more={path,values,next:Array.isArray(result.data)?result.next:result.data.next};
  return {list,data:result.data,html:postList(list)};
}
const skeleton=()=>'<div class="skeleton" aria-hidden="true"><div class="panel"></div><div class="panel"></div><div class="panel"></div></div>';

const pageOptionLabels={palette:'Цветовая схема',typography:'Шрифт страницы',corners:'Радиус карточек',density:'Плотность'};
const pickPageOptions=tokens=>Object.fromEntries(pageOptions.filter(key=>tokens[key]!==undefined).map(key=>[key,tokens[key]]));

function pageThemeFromForm(form) {
  const values=Object.fromEntries(new FormData(form));
  if(values.source==='inherit') return null;
  if(values.source==='device'){
    const layout=savedLayout();
    return validatePageTheme({version:1,tokens:pickPageOptions(savedAce()),colors:savedColors(),
      layout:Object.fromEntries(pageMeasures.filter(key=>layout[key]!==undefined).map(key=>[key,layout[key]]))});
  }
  const tokens=pickPageOptions(values);
  return validatePageTheme({version:1,tokens,colors:values.source==='custom'?editedPageTheme?.colors:{},
    layout:values.source==='custom'?editedPageTheme?.layout:{}});
}

function previewPageForm(form) {
  const sample=$('#ace-page-sample');
  if(sample) paintPageTheme(sample,document.documentElement.dataset.theme,pageThemeFromForm(form));
}

function openPageEditor(theme,kind,id){
  editedPageTheme=theme;
  const custom=theme&&(Object.keys(theme.colors).length>0||Object.keys(theme.layout).length>0);
  const selected=custom?'custom':theme?'preset':'inherit';
  const tokens=resolveAce(theme);
  const sources=[['inherit','Как у читателя'],['preset','Выбрать оформление'],['device','Скопировать моё оформление ACE']];
  if(custom) sources.push(['custom','Сохранить цвета и размеры этой страницы']);
  const chooser='<label class="field">Источник оформления<select name="source">'+sources.map(([key,label])=>
    '<option value="'+key+'"'+(key===selected?' selected':'')+'>'+label+'</option>').join('')+'</select></label>';
  const settings=pageOptions.map(key=>'<label class="field">'+pageOptionLabels[key]+'<select name="'+key+'">'+
    Object.entries(aceOptions[key]).map(([value,label])=>'<option value="'+value+'"'+(tokens[key]===value?' selected':'')+
      '>'+label+'</option>').join('')+'</select></label>').join('');
  open('Оформление страницы',form('ace-page-form',chooser+settings+
    '<div id="ace-page-sample" class="ace-page-sample"><h3>Заголовок страницы</h3><p class="muted">Так увидят оформление читатели.</p>'+
    '<span class="btn primary">Пример кнопки</span></div>','Сохранить',idAttr(id)+' data-kind="'+kind+'"'));
  previewPageForm($('#ace-page-form'));
}

const aceSections=[
  ['style','Основное'],['colors','Своя тема'],['fonts','Шрифты'],
  ['backgrounds','Фоны'],['icons','Иконки'],['layout','Интерфейс'],['themes','Файлы тем']
];
let aceSection='style';

function switchAceSection(section) {
  if(!aceSections.some(([key])=>key===section)) return;
  aceSection=section;
  for(const button of main.querySelectorAll('[data-ace-section]')){
    button.setAttribute('aria-pressed',String(button.dataset.aceSection===section));
  }
  for(const panel of main.querySelectorAll('[data-ace-panel]')) panel.hidden=panel.dataset.acePanel!==section;
}
function aceDraftChanged(message='Есть несохранённые изменения.') {
  const status=$('#ace-draft-status');
  if(status) status.textContent=message;
  const cancel=$('#ace-cancel');
  if(cancel) cancel.disabled=false;
}
function aceFile(label,id,accept,current,removeAction,role='') {
  return '<div class="ace-file"><div><strong>'+label+'</strong><p class="muted small" data-ace-file-state="'+escape(id)+'">'+
    (current?'Файл выбран':'По умолчанию')+'</p></div><div class="ace-file-actions">'+
    '<label class="btn ace-file-pick">'+(current?'Заменить':'Выбрать файл')+
    '<input type="file" id="'+id+'" accept="'+accept+'" aria-label="'+label+'"'+
    (removeAction==='ace-remove-background'?' data-ace-wallpaper="'+role+'"':'')+'></label>'+
    '<button type="button" class="btn" data-action="'+removeAction+'" data-key="'+role+'" data-ace-file-remove="'+escape(id)+'"'+
    (current?'':' hidden')+'>Убрать</button></div></div>';
}
function refreshAceFiles() {
  const files={
    'ace-font':aceFontDraft,'ace-icon':aceIconDraft,'ace-action-icon':aceActionIconDraft,
    ...Object.fromEntries(extraFontRoles.map(role=>['ace-role-font-'+role,aceRoleFontsDraft[role]])),
    ...Object.fromEntries(['main',...wallpaperVariants].map(role=>['ace-wallpaper-'+role,role==='main'?aceBackgroundDraft:aceWallpaperDraft[role]]))
  };
  for(const item of main.querySelectorAll('[data-ace-file-state]')){
    const id=item.dataset.aceFileState, active=Boolean(files[id]);
    item.textContent=active?'Файл выбран':'По умолчанию';
    const choose=document.getElementById(id);
    choose.parentElement.firstChild.textContent=active?'Заменить':'Выбрать файл';
    main.querySelector('[data-ace-file-remove="'+id+'"]').hidden=!active;
  }
}
function aceOptionGroup(name,label,options,selected,cards=false) {
  const content=options.map(([value,title])=>'<label class="'+(cards?'ace-palette-card':'ace-segment')+'">'+
    '<input type="radio" name="'+name+'" value="'+value+'"'+(value===selected?' checked':'')+'>'+
    (cards?'<span class="ace-palette-mini" data-palette="'+value+'" aria-hidden="true"><i></i><i></i><i></i>'+
      '<span class="ace-palette-check">'+icon('check',12)+'</span></span>':'')+'<span>'+title+'</span></label>').join('');
  return '<fieldset class="'+(cards?'ace-palette-strip':'ace-segment-row')+'"><legend>'+label+'</legend>'+
    '<div>'+content+'</div></fieldset>';
}
function paintThemeCards() {
  for(const sample of main.querySelectorAll('.ace-palette-mini')){
    const preset=acePresets.find(theme=>theme.id===sample.dataset.palette);
    if(!preset) continue;
    sample.dataset.mode=preset.mode;
    sample.style.setProperty('--tile-bg',preset.shell);
    sample.style.setProperty('--tile-surface',preset.bubble);
    sample.style.setProperty('--tile-accent',preset.accent);
  }
}
window.addEventListener('scroll',()=>{
  const button=main.querySelector('.ace-quick-preview');
  if(button) {
    const compact=String(window.scrollY>8);
    if(button.dataset.compact!==compact) button.dataset.compact=compact;
  }
},{passive:true});

function acePreviewSample(inline=false) {
  return '<div class="ace-example"><div class="ace-example-bar">'+icon('feed',17)+'Лента</div>'+
    '<article class="ace-example-post ace-custom-type"><div class="ace-example-person"><span class="avatar round" aria-hidden="true">А</span>'+
    '<div><strong>Анна</strong><small>Сегодня, 14:32</small></div></div><h3>Утро у моря</h3>'+
    '<p class="post-copy">Первый свет на воде. Оставлю этот момент здесь.</p>'+
    '<div class="ace-example-actions" aria-hidden="true"><span class="ace-example-reaction ace-theme-action"' + (inline?' id="ace-action-icon-sample"':'') + '>'+
    renderAceReaction(aceActionIconDraft)+'</span><span>12</span>'+icon('comment',15)+'<span>3</span></div></article></div>';
}
function appearanceEditor() {
  const labels={palette:'Цветовая схема',typography:'Основной шрифт',textSize:'Размер текста',corners:'Скругление',density:'Плотность',motion:'Анимация',direction:'Направление текста',
    iconStyle:'Стиль иконок',iconSet:'Набор иконок действий',iconSize:'Размер иконок',iconWeight:'Толщина контура',iconColor:'Цвет иконок',
    avatarShape:'Форма аватара',presenceStyle:'Индикатор присутствия в Aquamarine'};
  const saved=savedAce(), layout=savedLayout(), {typography,roleFonts}=savedType();
  aceBackgroundDraft=savedBackground();
  aceSourceDraft=undefined;
  aceWallpaperDraft=savedWallpapers();
  aceFontDraft=savedFont();
  aceRoleFontsDraft=roleFonts;
  aceIconDraft=savedIcon();
  aceActionIconDraft=savedActionIcon();
  const select=key=>'<label class="field"'+(key==='typography'?' hidden':'')+'>'+labels[key]+'<select name="'+key+'">'+
    Object.entries(aceOptions[key]).map(([value,label])=>'<option value="'+value+'"'+
      (saved[key]===value?' selected':'')+'>'+label+'</option>').join('')+'</select></label>';
  const fields=(...keys)=>'<div class="ace-fields">'+keys.map(select).join('')+'</div>';
  const segments=key=>aceOptionGroup(key,labels[key],Object.entries(aceOptions[key]),saved[key]);
  const details=(title,body)=>'<div class="ace-setting-block"><h3>'+title+'</h3>'+body+'</div>';
  const section=(key,title,description,body)=>'<section id="ace-section-'+key+'" data-ace-panel="'+key+'"'+(key===aceSection?'':' hidden')+
    ' aria-labelledby="ace-title-'+key+'"><h2 id="ace-title-'+key+'">'+title+'</h2><p class="muted">'+description+'</p>'+body+'</section>';
  const nav=aceSections.map(([key,title])=>'<button type="button" class="ace-section-button" data-ace-section="'+key+'" aria-controls="ace-section-'+key+'" aria-pressed="'+
    (aceSection===key)+'">'+title+'</button>').join('');
  const fontFile=(role,id,action)=>aceFile(typeRoleLabel[role],id,'.woff2,.woff,.ttf,.otf',
    role==='interface'?aceFontDraft:aceRoleFontsDraft[role],action,role)+fontDetails(role,role==='interface'?aceFontDraft:aceRoleFontsDraft[role]);
  const editor=
    section('style','Основное','Выбери готовую тему и настрой общий вид. Изменения можно проверить в предпросмотре перед сохранением.',
      aceOptionGroup('palette','Цветовая схема',Object.entries(aceOptions.palette),saved.palette,true)+
      '<div class="ace-quick-options">'+segments('textSize')+segments('density')+
      '<div class="ace-quick-font">'+select('typography')+
      btn('ace-open-font','Основной шрифт',{data:'aria-haspopup="dialog"'})+'</div></div>'+
      details('Форма карточек',segments('corners'))+details('Дополнительные настройки',fields('direction','motion')))+
    section('colors','Цвета своей темы','Нажмите на цвет, чтобы изменить его. Крестик возвращает цвет темы.',
    acePaletteFields(savedColors()))+
    section('fonts','Шрифты','Загрузи свой шрифт для интерфейса, сообщений или заголовков. Подойдут WOFF2, WOFF, TTF и OTF.',
      fontFile('interface','ace-font','ace-remove-font')+
      extraFontRoles.map(role=>fontFile(role,'ace-role-font-'+role,'ace-remove-role-font')).join('')+aceTypeFields(typography))+
    section('backgrounds','Фоны','Добавьте один фон для всего сайта или отдельные изображения для светлого и тёмного режима. Все PNG вместе — до 512 КиБ.',
      ['main','light','dark'].map(role=>aceFile(wallpaperLabels[role],'ace-wallpaper-'+role,'.png,image/png',
        role==='main'?aceBackgroundDraft:aceWallpaperDraft[role],'ace-remove-background',role)).join('')+
      details('Положение и эффекты фона',aceLayoutFields(layout,['wallpaperPosition','wallpaperZoom','wallpaperBlur','wallpaperPattern']))+
      details('Фоны для чатов Aquamarine',wallpaperVariants.slice(2).map(role=>aceFile(wallpaperLabels[role],'ace-wallpaper-'+role,
        '.png,image/png',aceWallpaperDraft[role],'ace-remove-background',role)).join('')))+
    section('icons','Иконки','Подбери размер, цвет и стиль иконок. Для ленты и реакции можно загрузить свои значки SVG.',
      fields('iconSet','iconStyle','iconSize','iconWeight','iconColor','avatarShape')+
      aceFile('Иконка ленты','ace-icon','.svg,image/svg+xml',aceIconDraft,'ace-remove-icon')+
      aceFile('Иконка реакции','ace-action-icon','.svg,image/svg+xml',aceActionIconDraft,'ace-remove-action-icon')+
      details('Параметры Aquamarine',fields('presenceStyle')))+
    section('layout','Интерфейс','Измени размеры карточек, кнопок и отступов или настрой анимацию. Пустое поле оставляет значение темы.',
      aceLayoutFields(layout,['zoom','radius','button','row','gap','sidebar','avatar','icon','input','panelSide'])+
      details('Доступность и визуальные эффекты',aceLayoutFields(layout,['scrollbars','selection','activeMark','blur','alpha','shadows']))+
      details('Анимация',aceLayoutFields(layout,['motionSpeed','pageMotion','messageMotion','reactionMotion','notificationMotion','chatMotion'])))+
    section('themes','Файлы тем','Открой файл .aqtheme, чтобы примерить тему. Скачай свой файл, чтобы перенести оформление или поделиться им.',
      '<div class="ace-theme-actions"><label class="btn ace-file-pick">Импортировать тему<input type="file" id="ace-import" accept=".aqtheme" aria-label="Импортировать тему"></label>'+
      btn('ace-export','Экспортировать .aqtheme')+(offlineAppearance?'':'<a class="btn" href="/socials#themes">Каталог тем</a><a class="btn" href="/socials#appearance-sync">Синхронизация</a>')+'</div>'+
      packageFields()+details('Восстановление',(
        (canRestoreAce()?btn('ace-restore','Вернуть предыдущую тему'):'')+
        (canResetAceEdits()?btn('ace-reset-edits','Вернуть исходные настройки темы'):'')+
        btn('ace-reset','Сбросить оформление')+'<a class="btn" href="'+(standaloneAppearance?'?ace=safe':'/socials?ace=safe#appearance')+'">Безопасный режим</a>'+
        btn('page-theme-toggle',pageAppearanceEnabled()?'Не показывать темы страниц':'Показывать темы страниц'))));
  const preview='<aside class="ace-editor-preview" aria-label="Предпросмотр оформления"><div class="ace-preview-heading">'+
    '<h2>Предпросмотр</h2><fieldset class="ace-preview-modes"><legend class="ace-visually-hidden">Режим предпросмотра</legend>'+
    [['light','Светлый'],['dark','Тёмный'],['','Системный']].map(([value,label])=>
      '<label class="ace-segment"><input type="radio" name="ace-preview-mode" form="ace-form" value="'+value+'"'+
      (value?'':' checked')+'><span>'+label+'</span></label>').join('')+'</fieldset></div>'+
    acePreviewSample(true)+
    '<p id="ace-draft-status" class="small muted" role="status"></p><p id="ace-color-status" class="ace-editor-error" role="alert"></p>'+
    '<p id="ace-package-status" class="small" role="status"></p><div class="ace-theme-actions">'+
    btn('ace-open-preview','Открыть пример',{data:'aria-haspopup="dialog"'})+
    '<button type="submit" class="btn primary" form="ace-form">Сохранить</button>'+
    '<button id="ace-cancel" type="button" class="btn" data-action="ace-cancel" disabled>Отменить</button></div></aside>';
  return heading('Оформление','',btn('ace-open-preview','',{
    glyph:icon('photo',21)+'<span class="ace-quick-preview-label" aria-hidden="true">Предпросмотр</span>',
    css:'btn ace-quick-preview',label:'Предпросмотр',
    data:'aria-haspopup="dialog" title="Предпросмотр" data-compact="'+(window.scrollY>8)+'"'
  }))+
    '<div class="ace-editor"><nav class="ace-sections" aria-label="Разделы оформления">'+nav+'</nav>'+
    '<div class="ace-editor-grid"><form id="ace-form" class="ace-editor-form">'+editor+'</form>'+preview+'</div></div>';
}

async function view(name,id){
  const posts=values=>page('posts',values);
  if(name==='aquamarine-login'){
    const request=await api('auth/aquamarine/start','POST',{});
    return {html:'<div class="welcome-layout">'+panel('<h1>Вход через Aquamarine</h1>'+
      '<p>Откройте настройки аккаунта в Aquamarine, выберите «CeZeOs ID» и вставьте запрос входа. Скопируйте подтверждение сюда.</p>'+
      area('request','Запрос для Aquamarine','readonly',JSON.stringify(request))+
      form('aqua-login-form',area('proof','Подтверждение из Aquamarine','required maxlength="8192"'),'Войти или создать аккаунт')+
      '<a href="#login">Другие способы входа</a>')+'</div>'};
  }
  if(authPages.has(name)) return {html:welcome(name)};
  if(name==='feed'){
    const result=await posts({mode:state.mode,kind:state.filter,scope:state.scope});
    const tabsHtml=Object.entries(modes).map(([mode,label])=>btn('timeline',label,{
      css:'timeline-tab',data:'data-key="'+mode+'" aria-pressed="'+(mode===state.mode)+'"'
    })).join('');
    const signIn=state.mode==='social'&&!state.me;
    const entries=signIn?panel('<p>Войдите, чтобы читать записи друзей и авторов, на которых вы подписаны.</p>'+
      row(btn('account','Войти',{css:'btn primary'}))):result.html;
    return {list:result.list,html:heading('Моя лента')+'<div class="panel timeline-tabs" role="group" aria-label="Режим ленты">'+tabsHtml+'</div>'+
      (state.me?composeCard():'')+'<div class="stream-bar">'+chips(feedKinds,state.filter,'filter','Тип публикации')+'</div>'+
      '<div class="stream-bar">'+chips(scopes,state.scope,'scope','Оригиналы и репосты')+'</div>'+entries};
  }
  if(['audio','video','photo'].includes(name)){
    const result=await posts({kind:name});
    const title=nav.find(entry=>entry[0]===name)[1];
    return {list:result.list,html:heading(title,'',btn('compose','Добавить',{symbol:'plus',css:'btn primary',data:'data-kind="'+(name==='photo'?'image':name)+'"'}))+result.html};
  }
  if(name==='people') return {html:heading('Друзья','Люди, подписки и заявки в друзья')+peopleList(await api('profiles'))};
  if(name==='groups') return {html:heading('Сообщества','',btn('group-create','Создать',{symbol:'plus',css:'btn primary'}))+panel((await api('groups')).map(groupLink).join(''))};
  if(name==='group'){
    const [group,result]=await Promise.all([api('groups/'+uri(id)),posts({group:id})]);
    const owner=group.owner===state.me?.id, member=group.membership==='member', pending=group.membership==='pending';
    const tools=owner?'<span class="muted small">Вы администратор</span>'+btn('page-theme-edit','Оформление',
      {data:idAttr(id)+' data-kind="groups"'})+btn('community-binding','Связь с Aquamarine',{data:idAttr(id)}):
      btn('group-join',pending?'Отозвать заявку':member?'Выйти':group.closed?'Подать заявку':'Вступить',
      {css:'btn primary',data:idAttr(id)+' data-active="'+(!member&&!pending)+'"'});
    const requests=group.requests?.length?panel('<h2>Заявки на вступление</h2>'+group.requests.map(person=>row(avatar(person,'round')+escape(person.name)+[true,false].map(ok=>
      btn('group-request',ok?'Принять':'Отклонить',{data:idAttr(id)+' data-user="'+escape(person.id)+'" data-active="'+ok+'"'})).join(''))).join('')):'';
    const wikiLink=(!group.closed||member||owner)?'<a class="btn" href="'+link('group-wiki',id)+'">'+icon('book',17)+'Вики</a>':'';
    return {list:result.list,aceTheme:group.aceTheme,html:hero(group,(group.closed?'Закрытое':'Открытое')+' сообщество · Участники: '+group.size,tools+wikiLink)+
      (member?composeCard(id):'')+stack(requests+(group.closed&&!member?empty('Стена доступна участникам сообщества.'):result.html))};
  }
  if(name==='profile'){
    const target=id||state.me?.id;
    if(!target) return {html:heading('Мой профиль')+stack(panel('<p>Войдите, чтобы открыть профиль и публиковать записи.</p>'+row(btn('account','Войти',{css:'btn primary'})))+mobileSections())};
    const tab=['posts','media','boards'].includes(state.tab)?state.tab:'posts';
    const person=await api('profiles/'+uri(target));
    const own=target===state.me?.id, edge=person.friendship, data=idAttr(target);
    const incoming=edge?.recipient===state.me?.id&&edge?.status==='pending';
    const command=!edge?'request':incoming?'accept':'remove';
    const caption=!edge?'Добавить в друзья':incoming?'Принять заявку':edge.status==='pending'?'Отменить заявку':'Удалить из друзей';
    const tools=own?btn('profile-edit','Редактировать',{symbol:'pen'})+
      btn('page-theme-edit','Оформление',{data:idAttr(target)+' data-kind="profiles"'}):
      (person.blocked?btn('block-toggle','Разблокировать',{data:data+' data-active="false"'}):
        btn('follow',person.following?'Отписаться':'Подписаться',{css:'btn primary',data:data+' data-active="'+!person.following+'"'})+
        btn('friend',caption,{data:data+' data-key="'+command+'"'})+(incoming?btn('friend','Отклонить',{data:data+' data-key="remove"'}):'')+
        btn('profile-menu','',{symbol:'more',css:'icon-button',data,label:'Ещё'}));
    const count=(n,forms)=>'<strong>'+n+'</strong> '+plural(n,forms);
    const stats='<div class="hero-stats">'+
      '<button type="button" data-action="people" '+data+' data-key="followers">'+count(person.followerCount,['подписчик','подписчика','подписчиков'])+'</button>'+
      '<button type="button" data-action="people" '+data+' data-key="following">'+count(person.followingCount,['подписка','подписки','подписок'])+'</button></div>';
    const detail='@'+person.handle+(person.created?' · с '+day(person.created):'');
    const passportLink=person.passportId||own?'<a class="btn" href="'+link('passport',own?'':person.passportId)+'">Паспорт CeZeOs ID</a>':'';
    const head=hero(person,detail,tools+passportLink,stats)+(person.blocked?'<p class="panel empty">Вы заблокировали этого пользователя. Его записи вам не показываются.</p>':'');
    const tabList=tabs([['posts','Записи'],['media','Медиа'],['boards','Коллекции']],tab,key=>link('profile',target,key==='posts'?'':key));
    if(tab==='boards'){
      const list=await api('boards?owner='+uri(target));
      return {aceTheme:person.aceTheme,html:head+(own?mobileSections():'')+tabList+(own?'<div class="heading">'+btn('board-create','Новая доска',{symbol:'plus',css:'btn primary'})+'</div>':'')+
        (list.length?'<div class="boards">'+list.map(boardCard).join('')+'</div>':empty('Публичных коллекций пока нет.'))};
    }
    if(tab==='media'){
      const result=await posts({author:target,mode:'work'});
      return {list:result.list,aceTheme:person.aceTheme,html:head+(own?mobileSections():'')+tabList+result.html};
    }
    const result=await posts({author:target,scope:state.scope});
    return {list:result.list,aceTheme:person.aceTheme,html:head+(own?mobileSections()+composeCard():'')+tabList+'<div class="stream-bar">'+chips(scopes,state.scope,'scope','Записи на стене')+'</div>'+result.html};
  }
  if(name==='wiki'&&!id){
    const [entries,result]=await Promise.all([api('wiki'),posts({kind:'article'})]);
    return {list:result.list,html:heading('Статьи и Wiki','',btn('wiki-edit','Новая статья',{css:'btn primary',symbol:'plus'}))+stack(panel(wikiCatalog(entries))+'<h2>Статьи участников</h2>'+result.html)};
  }
  if(name==='group-wiki'){
    const [group,entries,settings]=await Promise.all([api('groups/'+uri(id)),api('wiki?'+params({group:id})),api('groups/'+uri(id)+'/wiki')]);
    const tools=(settings.member?btn('wiki-edit','Новая статья',{css:'btn primary',symbol:'plus',data:'data-group="'+escape(id)+'"'}):'')+
      (settings.moderator?btn('wiki-group-settings','Права',{symbol:'settings',data:idAttr(id)})+btn('wiki-group-log','Журнал',{symbol:'clock',data:idAttr(id)}):'');
    return {html:heading('Вики · '+group.name,'Режим: '+WIKI_MODES[settings.mode],tools)+stack(entries.length?panel(wikiCatalog(entries)):empty('Статей пока нет.'))};
  }
  if(name==='wiki'){
    const view=await api('wiki/'+uri(id));
    const entry=view.versions[0], can=view.rights, data=idAttr(id);
    const mode=WIKI_MODES[can.mode]+(view.page.protected?' · защищена':'')+(can.inherited&&view.page.group?' (как в сообществе)':'');
    const tools=(can.edit?btn('wiki-edit','Редактировать',{symbol:'pen',data}):'')+
      (can.suggest?btn('wiki-edit','Предложить правку',{symbol:'pen',data:data+' data-suggest="1"'}):'')+
      btn('wiki-history','История',{symbol:'clock',data})+btn('wiki-log','Журнал',{data})+
      (can.moderate?btn('wiki-settings','Настройки',{symbol:'settings',data}):'');
    const pending=view.suggestions.length?panel('<h2>Предложения</h2>'+view.suggestions.map(item=>row('<span>'+escape(item.profile?.name||'')+' · к версии '+item.base+' · '+time(item.created)+'</span>'+
      btn('wiki-suggestion','Открыть',{data:data+' data-key="'+escape(item.id)+'"'}))).join('')):'';
    return {html:heading(entry.title,entry.category)+stack(panel('<p class="preline">'+escape(entry.body)+'</p>'+row(tools)+
      '<p class="muted small">Версия '+entry.revision+' · '+escape(entry.profile?.name||'')+' · '+time(entry.created)+' · '+escape(mode)+'</p>')+pending)};
  }
  if(name==='search'){
    const [people,groups,result]=await Promise.all([api('profiles?'+params({q:id})),api('groups'),posts({q:id})]);
    const matches=groups.filter(group=>[group.name,group.bio].some(text=>text.toLowerCase().includes(id.toLowerCase())));
    return {list:result.list,html:heading('Поиск',id)+stack('<h2>Люди</h2>'+peopleList(people)+'<h2>Сообщества</h2>'+
      (matches.length?panel(matches.map(groupLink).join('')):empty('Сообщества не найдены.'))+'<h2>Публикации</h2>'+result.html)};
  }
  if(name==='boards'){
    if(!state.me) return {html:heading('Коллекции')+panel('<p>Войдите, чтобы сохранять публикации в коллекции.</p>'+row(btn('account','Войти',{css:'btn primary'})))};
    const list=await api('boards?owner=me');
    return {html:heading('Коллекции','«Сохранённое» и «Понравившееся» создаются автоматически.',btn('board-create','Новая доска',{symbol:'plus',css:'btn primary'}))+
      '<div class="boards">'+list.map(boardCard).join('')+'</div>'};
  }
  if(name==='board'){
    const result=await page('boards/'+uri(id),{});
    const board=result.data.board;
    const tools=board.own?btn('board-edit','Настроить',{symbol:'pen',data:idAttr(board.id)}):'';
    const note=(board.visibility==='private'?'Приватная — видна только вам':'Публичная')+' · '+board.count+' '+plural(board.count,['запись','записи','записей']);
    const hint=board.system==='saved'?'Сохраняйте записи кнопкой с закладкой.':board.system==='liked'?'Поставьте реакцию записи — она появится здесь.':'На доске пока ничего нет.';
    return {list:result.list,board,html:heading(board.title,board.description||note,tools)+(board.description?'<p class="muted small board-note">'+note+'</p>':'')+
      (result.list.length?result.html:empty(hint))};
  }
  if(name==='post'){
    const entry=await api('posts/'+uri(id));
    state.comments.add(entry.id);
    return {list:[entry],html:heading('Обсуждение','', '<a class="btn" href="#feed">К ленте</a>')+postList([entry])};
  }
  if(name==='id'){
    const title=heading('CeZeOs ID');
    if(!state.me) return {html:title+panel('<p>Войдите, чтобы открыть свой CeZeOs ID.</p><a class="btn primary" href="#login">Войти</a>')};
    const account=await api('account/id');
    return {html:title+panel(field('account-id','ID аккаунта','readonly spellcheck="false"',account.id))};
  }
  if(name==='settings'){
    const current=window.cezeosTheme?.get()||'system';
    const themes=[['system','Системная','settings'],['light','Светлая','sun'],['dark','Тёмная','moon']];
    const blocked=state.me?await api('blocks'):[];
    return {html:heading('Настройки')+stack(panel('<h2>Профиль и вход</h2>'+
      row(btn('account',state.me?'Меню профиля':'Войти',{css:'btn primary'})+(state.me?btn('profile-edit','Редактировать профиль'):'')+
        '<a class="btn" href="#id">CeZeOs ID</a>'))+
      panel('<h2>Тема оформления</h2><a class="btn" href="#appearance">Настроить оформление</a><div class="theme-switch">'+themes.map(([key,title,symbol])=>btn('theme',title,{symbol,data:'data-key="'+key+'" aria-pressed="'+(current===key)+'"',css:'chip'})).join('')+'</div>')+
      panel('<h2>Aquamarine</h2>'+aquaStatus(await api('ecosystem/aquamarine')))+
      (state.me?panel('<h2>Заблокированные</h2>'+(blocked.length?blocked.map(person=>'<div class="person-row"><a href="'+link('profile',person.id)+'">'+avatar(person,'round')+'<div><div class="list-title ace-user-name">'+escape(person.name)+'</div><div class="muted small">@'+escape(person.handle)+'</div></div></a>'+
        btn('block-toggle','Разблокировать',{data:idAttr(person.id)+' data-active="false"'})+'</div>').join(''):'<p class="muted">Вы никого не блокировали.</p>')):''))};
  }
  if(name==='theme-release') {
    const theme=await api('ace-catalog/'+uri(id)+'/history');
    const authorParams=new URLSearchParams({author:theme.authorId});
    return {html:heading(theme.releases[0].name)+stack(
      panel('<a class="btn" href="'+link('themes',authorParams.toString())+'">Темы автора '+escape(theme.author)+'</a>')+
      theme.releases.map(release=>panel('<h2>Версия '+escape(release.version)+'</h2><p>'+escape(release.name)+' · '+
        escape(day(release.created))+'</p>'+(release.notes?'<p class="preline">'+escape(release.notes)+'</p>':'')+
        row('<a class="btn" href="/api/ace-catalog/'+uri(id)+'?version='+release.version+'">Скачать .aqtheme</a>'+
          btn('ace-preview-release','Предпросмотр',{data:idAttr(id)+' data-version="'+release.version+'"'})))).join(''))};
  }
  if(name==='themes') {
    const parameters=new URLSearchParams(id);
    const category=parameters.get('category')||'';
    const query=parameters.get('q')||'';
    const categories={general:'Общие',contrast:'Контрастные',minimal:'Минималистичные'};
    const choice=(selected,all)=>'<select name="category" aria-label="Категория">'+
      (all?'<option value="">Все категории</option>':'')+Object.entries(categories).map(([key,title])=>
        '<option value="'+key+'"'+(key===selected?' selected':'')+'>'+title+'</option>').join('')+'</select>';
    const [themes,mine]=await Promise.all([
      api('ace-catalog?'+parameters.toString()),
      state.me?api('ace-catalog/mine'):Promise.resolve([])
    ]);
    const filters='<select name="sort" aria-label="Сортировка"><option value="new">Новые</option>'+
      '<option value="popular"'+(parameters.get('sort')==='popular'?' selected':'')+'>Популярные</option></select>'+
      (state.me?'<label><input type="checkbox" name="favorites"'+(parameters.get('favorites')==='1'?' checked':'')+'> Избранное</label>'+
        '<label><input type="checkbox" name="updates"'+(parameters.get('updates')==='1'?' checked':'')+'> Обновления подписок</label>':'');
    const feedback=theme=>state.me?row(btn('ace-favorite',theme.favorite?'Убрать из избранного':'В избранное',
      {data:idAttr(theme.id)+' data-active="'+!theme.favorite+'"'})+
      btn('ace-subscribe',theme.seenVersion?'Отписаться':'Следить за обновлениями',
        {data:idAttr(theme.id)+' data-active="'+!theme.seenVersion+'"'})+
      (theme.seenVersion && theme.seenVersion<theme.version?btn('ace-seen','Отметить обновление прочитанным',
        {data:idAttr(theme.id)+' data-version="'+theme.version+'"'}):'')+
      btn('ace-report','Пожаловаться',{data:idAttr(theme.id)}))+
      form('ace-rating-'+theme.id,'<select name="rating" aria-label="Оценка">'+[1,2,3,4,5].map(value=>
        '<option value="'+value+'"'+((theme.ownRating??5)===value?' selected':'')+'>'+value+'</option>').join('')+
        '</select>','Оценить',idAttr(theme.id)):'';
    const results=themes.map(theme=>panel('<h2>'+escape(theme.name)+'</h2><p>'+
      '<a href="'+link('themes',new URLSearchParams({author:theme.authorId}).toString())+'">'+escape(theme.author)+'</a> · '+
      escape(categories[theme.category])+' · Версия '+escape(theme.version)+'</p>'+
      (theme.seenVersion && theme.seenVersion<theme.version?'<p>Доступно обновление</p>':'')+
      (theme.ratings?'<p>Оценка '+escape(theme.rating)+' из 5 · '+escape(theme.ratings)+'</p>':'')+
      row('<a class="btn" href="/api/ace-catalog/'+uri(theme.id)+'">Скачать .aqtheme</a>'+
        '<a class="btn" href="'+link('theme-release',theme.id)+'">Версии и предпросмотр</a>')+feedback(theme))).join('');
    const status={pending:'На проверке',published:'Опубликована',rejected:'Отклонена'};
    const drafts=state.me?panel('<h2>Предложить тему</h2>'+form('ace-publish-form',
      '<label class="field">Категория'+choice('general',false)+'</label>'+
      '<label class="field">Пакет .aqtheme<input type="file" name="package" accept=".aqtheme" required></label>','Отправить на проверку')+
      mine.map(theme=>'<p>'+escape(theme.name)+' · '+escape(status[theme.status])+'</p>'+
        theme.releases.map(release=>'<p>Версия '+escape(release.version)+' · '+escape(status[release.status])+'</p>').join('')+
        (theme.status==='published'&&!theme.releases.some(release=>release.status==='pending')?
          btn('ace-new-release','Отправить новую версию',{data:idAttr(theme.id)}):'')).join('')):'';
    const author=parameters.get('author');
    const authorTitle=author?themes[0]?.author:null;
    return {html:heading(authorTitle?'Темы автора '+authorTitle:'Каталог тем')+stack(panel(form('ace-search-form',
      field('q','Поиск по названию или автору','maxlength="100"',query)+choice(category,true)+filters+
      (author?'<input type="hidden" name="author" value="'+escape(author)+'">':''),'Найти'))+
      (results||empty('Темы не найдены.'))+drafts)};
  }
  if(name==='appearance-sync') {
    const title=heading('Синхронизация оформления');
    if(!state.me) return {html:title+panel('<p>Войдите, чтобы сохранить оформление в аккаунте.</p><a class="btn" href="#login">Войти</a>')};
    const read=await api('ace-sync');
    const revision=read.revision??'';
    const current=read.encrypted?'<p>Сохранённая копия от '+escape(day(read.changed))+'.</p>':'<p>В аккаунте пока нет копии оформления.</p>';
    const password='<label class="field">Фраза синхронизации<input name="passphrase" type="password" maxlength="200" minlength="12" required autocomplete="off"></label>';
    return {html:title+stack(panel(current+
      '<p>Используйте длинную отдельную фразу и вводите её на каждом устройстве. Сервер получает только зашифрованную копию.</p>')+
      panel(form('ace-sync-save',password,read.encrypted?'Заменить копию сохранённым оформлением':'Сохранить зашифрованную копию',
        'data-revision="'+escape(revision)+'"'))+
      (read.encrypted?panel(form('ace-sync-restore',password,'Восстановить на этом устройстве',
        'data-revision="'+escape(revision)+'"')+btn('ace-sync-delete','Удалить копию',{data:'data-revision="'+escape(revision)+'"'})):'')+
      panel('<a class="btn" href="#appearance">Вернуться к оформлению</a>'))};
  }
  if(name==='appearance') {
    if(safeMode()) return {html:heading('Оформление')+
      panel('<p>Включён безопасный режим ACE.</p><a class="btn" href="'+escape(appearanceLink)+'">Вернуть оформление ACE</a>')};
    return {html:appearanceEditor()};
  }
  if(name==='cosmetics') {
    const {balance,items}=await api('cosmetics');
    const cards=items.map(item=>panel('<figure class="passport-cosmetic" data-frame="'+
      (item.sku==='passport-frame-amber'?'amber':'indigo')+'"><figcaption>'+escape(item.label)+'</figcaption></figure>'+
      (item.active?btn('czo-equip','Снять рамку'):
        item.owned?btn('czo-equip','Применить',{data:idAttr(item.sku)}):
        btn('czo-buy','Купить за '+item.price+' CZO',{data:idAttr(item.sku)})))).join('');
    return {html:heading('Оформление паспорта')+stack(panel('<p>Баланс: '+escape(balance)+' CZO</p>'+
      '<a class="btn" href="#passport">Вернуться к паспорту</a>')+cards)};
  }
  if(name==='passport') {
    if(id) {
      const passport=await api('passports/'+uri(id));
      const frame=passport.frame==='amber'||passport.frame==='indigo'?passport.frame:'';
      return {html:heading('CeZeOs ID')+panel('<article class="passport-cosmetic" data-frame="'+frame+'"><h2>'+
        escape(passport.name)+'</h2><p class="preline">'+escape(passport.bio)+'</p><p><code>'+escape(passport.id)+'</code></p></article>')};
    }
    const {available,eligible,passport,czo,premiumUntil,filateronHosts=[]}=await api('passports');
    const title=heading('CeZeOs ID');
    if(!available) return {html:title+panel('Этот регион не выпускает паспорта CeZeOs ID.')};
    if(!state.me) return {html:title+panel('<a class="btn" href="#login">Войти</a>')};
    if(!eligible) return {html:title+panel('<p>Для выпуска паспорта подтвердите аккаунт Aquamarine.</p><a class="btn" href="#settings">Открыть настройки</a>')};
    const visibility='<label><input type="checkbox" name="public"'+(passport?.public?' checked':'')+'> Сделать паспорт публичным</label>';
    const details=passport?'<p>ID <code>'+escape(passport.id)+'</code></p><p>Косметические баллы: '+escape(czo)+' CZO</p>'+
      (premiumUntil?'<p>Premium до '+escape(day(premiumUntil))+'</p>':'')+
      row('<a class="btn" href="#cosmetics">Оформление паспорта</a>'+
      (passport.public?'<a class="btn" href="'+link('passport',passport.id)+'">Публичная страница</a>':'')):'';
    const hosts=filateronHosts.length?panel('<h2>Filateron Host</h2>'+filateronHosts.map(({origin,connected})=>
      '<section class="stack" data-filateron-host><h3>'+escape(origin)+'</h3>'+
      (connected?'<p role="status">Host подключён.</p>':
        '<form data-filateron-action="challenge" data-origin="'+escape(origin)+'"><button class="btn">Получить код подключения</button></form>'+
        '<label class="field" hidden>Код для локальной панели Filateron Host<textarea data-filateron-code readonly></textarea></label>'+
        '<form class="stack" data-filateron-action="connect" data-origin="'+escape(origin)+'" hidden>'+
        '<p>Подпишите код в локальной панели Filateron и вставьте её ответ сюда.</p>'+
        '<label class="field">Подпись Host<input name="signature" required maxlength="86"></label>'+
        '<button class="btn primary">Подключить Host</button></form>')+'</section>').join('')):'';
    return {html:title+panel(details+form('passport-form',
      field('name','Имя','required maxlength="100"',passport?.name ?? state.me.name)+
      area('bio','Описание','maxlength="1000"',passport?.bio ?? '')+visibility,passport?'Сохранить':'Выпустить паспорт'))+hosts};
  }
  if(name==='governance') return {html:governanceView(await api('governance'))};
  if(name==='regions'&&!id) return {html:regionsView(await api('regions'))};
  if(name==='regions') {
    const remote=await api('regions/'+uri(id));
    const items=remote.posts.map(item=>panel(
      '<h3>'+escape(item.title||item.author)+'</h3>'+
      '<p class="small muted">'+escape(item.author)+' · '+time(item.created)+'</p>'+
      '<p class="preline">'+escape(item.body)+'</p>'+
      '<a class="btn" href="'+escape(remote.origin)+'/#post/'+uri(item.id)+'" rel="noopener noreferrer">Открыть оригинал</a>'
    )).join('');
    return {html:heading(remote.name,'Публичные записи')+stack(items||empty('Публичных записей пока нет.'))};
  }
  return {html:heading('Страница не найдена')+'<a class="btn" href="#feed">Открыть ленту</a>'};
}
async function render(){
  const token=++state.renderToken;
  const [pageName,id,tab]=location.hash.slice(1).split('/');
  state.view=standaloneAppearance?'appearance':pageName||(state.me?'feed':'welcome');
  if(state.view==='bookmarks'){
    location.replace(state.me?link('board','saved:'+state.me.id):link('login'));
    return;
  }
  if(state.me&&authPages.has(state.view)) state.view='feed';
  document.body.classList.toggle('auth-page',authPages.has(state.view));
  document.body.classList.toggle('ace-editor-page',state.view==='appearance'&&!safeMode());
  main.classList.toggle('ace-group-page',state.view==='group');
  main.classList.toggle('ace-custom-type',['appearance','feed','post','wiki','article','themes'].includes(state.view));
  try {state.id=decodeURIComponent(id||'');}catch{state.id='';}
  try {state.tab=decodeURIComponent(tab||'');}catch{state.tab='';}
  // Фильтр «оригиналы/репосты» действует в пределах одной страницы.
  const where=state.view+'/'+state.id+'/'+state.tab;
  if(state.seen!==where){ state.scope=''; state.seen=where; }
  state.more=null;
  navigation();
  main.setAttribute('aria-busy','true');
  // Заглушка загрузки — только если ответ задерживается (нет мигания на быстрых страницах).
  const wait=setTimeout(()=>{ if(token===state.renderToken&&!main.querySelector('.skeleton')) main.innerHTML=skeleton(); },180);
  try{
    const result=await view(state.view,state.id);
    if(token!==state.renderToken) return;
    state.posts=new Map();
    state.boardInfo=result.board||null;
    registerPosts(result.list||[]);
    renderedPageTheme=result.aceTheme??null;
    applyRenderedPageTheme();
    main.innerHTML=result.html;
    if(state.view==='appearance'&&$('#ace-form')){
      paintThemeCards();
      syncAceSwatches($('#ace-form'));
      refreshFontDetails();
    }
    if(state.fresh){ document.getElementById('post-'+state.fresh)?.classList.add('fresh'); state.fresh=''; }
    await Promise.all([...state.posts.keys()].filter(post=>state.comments.has(post)).map(post=>loadComments(post)));
  }catch(error){
    if(token===state.renderToken){
      renderedPageTheme=null;
      paintPageTheme(main,document.documentElement.dataset.theme,null);
      main.innerHTML=heading('Не удалось открыть страницу')+empty(error.message);
    }
  }finally{
    clearTimeout(wait);
    if(token===state.renderToken){
      main.setAttribute('aria-busy','false');
      document.body.classList.remove('booting');
    }
  }
}
function go(name,id,tab){
  const dest=link(name,id,tab);
  if(location.hash===dest) return render();
  location.hash=dest;
}
const field=(name,title,attrs='',value='')=>'<label class="field">'+title+'<input name="'+name+'" '+attrs+' value="'+escape(value)+'"></label>';
const area=(name,title,attrs='',value='')=>'<label class="field">'+title+'<textarea name="'+name+'" '+attrs+'>'+escape(value)+'</textarea></label>';
const select=(name,title,values,selected)=>'<div class="field">'+title+choice(name,title,values,selected)+'</div>';
const form=(name,html,caption,data='')=>'<form id="'+name+'" class="field-grid" '+data+'>'+html+'<div class="dialog-actions"><button type="submit" class="btn primary">'+caption+'</button></div></form>';
function account(){
  if(!state.me) return go('login');
  return open('Мой аккаунт',stack(row(avatar(state.me,'round')+'<strong>'+escape(state.me.name)+'</strong>')+
    '<a class="btn" href="#profile" data-dialog-link>Мой профиль</a><a class="btn" href="#id" data-dialog-link>CeZeOs ID</a>'+
    '<a class="btn" href="#settings" data-dialog-link>Настройки</a>'+
    btn('logout','Выйти',{css:'btn danger'})));
}
function demo(){
  open('Демопрофиль',stack('<p class="muted">Профиль для проверки локальной версии CeZeOs.</p>'+
    form('demo-form',field('name','Имя в деморежиме','required maxlength="45" autocomplete="nickname" autofocus'),'Создать демопрофиль')));
}
function signedIn(){
  if(state.me) return true;
  account();
  return false;
}
// ---- всплывающие окна ----
let scrim=null, anchor=null, popRedraw=null;
function placePopover(){
  if(pop.hidden||!anchor) return;
  if(matchMedia('(max-width: 650px)').matches){ pop.classList.remove('up'); return; }
  const rect=anchor.getBoundingClientRect(), width=pop.offsetWidth, height=pop.offsetHeight;
  const left=Math.min(Math.max(8,rect.left+scrollX),scrollX+innerWidth-width-8);
  const up=rect.bottom+height+12>innerHeight&&rect.top>height+12;
  pop.classList.toggle('up',up);
  pop.style.left=left+'px';
  pop.style.top=(up?rect.top+scrollY-height-6:rect.bottom+scrollY+6)+'px';
}
function openPopover(button,html){
  closePopover(false);
  anchor=button;
  pop.innerHTML=html;
  pop.hidden=false;
  scrim=document.createElement('div');
  scrim.className='pop-scrim';
  scrim.addEventListener('pointerdown',()=>closePopover());
  document.body.append(scrim);
  placePopover();
  (pop.querySelector('input')||pop.querySelector('button'))?.focus({preventScroll:true});
}
function closePopover(restore=true){
  if(pop.hidden&&!scrim) return;
  pop.hidden=true; pop.innerHTML='';
  scrim?.remove(); scrim=null; popRedraw=null;
  if(restore&&anchor?.isConnected) anchor.focus({preventScroll:true});
  anchor=null;
}
function popItem(key,title,{symbol='',note='',data='',css='',checked}={}){
  return '<button type="button" class="pop-item '+css+'" data-action="'+key+'" '+data+(checked===undefined?'':' role="menuitemcheckbox" aria-checked="'+checked+'"')+'>'+
    (symbol?icon(symbol,19):'')+'<span>'+escape(title)+(note?'<small>'+escape(note)+'</small>':'')+'</span>'+
    (checked===undefined?'':'<span class="pop-check">'+icon('check',15)+'</span>')+'</button>';
}
// ---- действия над карточкой ----
function replaceCard(post){
  state.posts.set(post.id,post);
  const element=document.getElementById('post-'+post.id);
  if(!element) return;
  element.outerHTML=postHtml(post);
  if(state.comments.has(post.id)) loadComments(post.id);
}
function setCount(id,key,delta){
  const post=state.posts.get(id);
  if(!post) return;
  post[key]=Math.max(0,(post[key]||0)+delta);
  const symbol=key==='comments'?'comment':'repost';
  const button=$('#post-'+CSS.escape(id)+' [data-action="'+(key==='comments'?'comments':'repost')+'"]');
  if(button) button.innerHTML=icon(symbol,17)+(post[key]||(key==='comments'?'0':''));
}
async function savePopover(button,id){
  openPopover(button,'<div class="pop-title">Сохранить в</div><p class="pop-empty">Загрузка…</p>');
  const draw=async()=>{
    const list=await api('posts/'+uri(id)+'/boards');
    const post=state.posts.get(id);
    if(post&&post.bookmarked!==list[0].has){
      replaceCard({...post,bookmarked:list[0].has});
      anchor=$('#post-'+CSS.escape(id)+' [data-action="save"]')||anchor;
    }
    pop.innerHTML='<div class="pop-title">Сохранить в</div>'+list.map(item=>popItem('board-toggle',item.title,{
      symbol:item.system==='saved'?'bookmark':'folder',note:item.visibility==='private'?'Приватная':'Публичная',checked:item.has,
      data:'data-board="'+escape(item.id)+'" data-id="'+escape(id)+'"'})).join('')+
      '<div class="pop-sep"></div><form class="pop-new" data-id="'+escape(id)+'"><input name="title" maxlength="80" placeholder="Новая доска" aria-label="Название новой доски" required>'+
      '<button type="submit" class="btn small primary">Создать</button></form>';
    placePopover();
  };
  popRedraw=draw;
  await draw();
}
function repostPopover(button,id){
  const post=state.posts.get(id);
  const root=post.kind==='repost'?post.original:post;
  const blocked=!root||root.deleted||root.unavailable||root.visibility!=='public'||root.group?.closed;
  openPopover(button,'<div class="pop-title">Поделиться</div>'+(blocked
    ?'<p class="pop-empty">Эту запись нельзя распространять: она не публичная.</p>'
    :popItem('repost-do',post.reposted?'Отменить репост':'Репост',{symbol:'repost',note:post.reposted?'Убрать со своей стены':'Появится на вашей стене',data:idAttr(id)+' data-active="'+!post.reposted+'"'})+
      popItem('quote','Цитировать',{symbol:'quote',note:'Добавить свой комментарий',data:idAttr(id)}))+
    '<div class="pop-sep"></div>'+popItem('share','Скопировать ссылку',{symbol:'link',data:idAttr(id)}));
}
async function loadComments(id,cursor=''){
  const target=document.getElementById('comments-'+id);
  if(!target) return;
  const result=await request('posts/'+uri(id)+'/comments'+(cursor?'?cursor='+uri(cursor):''));
  if(!target.isConnected||!state.comments.has(id)) return;
  const post=state.posts.get(id);
  const items=result.data.map(comment=>'<div class="comment" id="comment-'+escape(comment.id)+'">'+avatar(comment.profile,'round')+
    '<div><h3>'+escape(comment.profile?.name||'')+'</h3><p class="preline">'+escape(comment.body)+'</p><div class="comment-tools"><time class="small">'+time(comment.created)+'</time>'+
    (state.me&&(comment.author===state.me.id||post?.author===state.me.id)?'<button type="button" class="linklike" data-action="comment-delete" data-id="'+escape(comment.id)+'" data-post="'+escape(id)+'">Удалить</button>':'')+'</div></div></div>').join('');
  if(cursor){
    target.querySelector('.comment-list').insertAdjacentHTML('beforeend',items);
  }else{
    target.innerHTML='<div class="comment-list">'+items+'</div><div class="comment-more"></div>'+
      (state.me?'<form class="comment-form" data-post="'+escape(id)+'"><input name="body" aria-label="Комментарий" maxlength="1000" placeholder="Написать комментарий" required><button type="submit" class="btn">Отправить</button></form>':btn('account','Войдите, чтобы ответить'));
  }
  state.commentNext.set(id,result.next);
  target.querySelector('.comment-more').innerHTML=result.next?btn('comments-more','Показать ещё комментарии',{css:'btn small',data:idAttr(id)}):'';
  target.hidden=false;
}
const WIKI_ACTIONS={create:'создал(а)',left:'вышел(а) из сообщества',edit:'правка',suggest:'предложение',accept:'принято',reject:'отклонено',rollback:'откат',mode:'режим',
  protect:'защита',unprotect:'защита снята','group-mode':'режим сообщества','grant-editor':'дан редактор','revoke-editor':'снят редактор','grant-moderator':'дан модератор','revoke-moderator':'снят модератор'};
const WIKI_MODES={open:'открытая',trusted:'доверенные редакторы',closed:'автор и модераторы',suggest:'через предложения'};
function wikiCatalog(entries){
  return entries.map(item=>'<a class="list-item" href="'+link('wiki',item.id)+'"><span class="avatar">'+icon('book')+'</span><div><strong>'+escape(item.title)+'</strong><div class="muted small">'+escape(item.category)+'</div></div></a>').join('');
}
function editWiki(entry,latest=0,{suggest=false,group=''}={}){
  open(suggest?'Предложить правку':entry?'Редактировать статью':'Новая статья Wiki',form('wiki-form',
    field('title','Название','required maxlength="120"',entry?.title)+field('category','Категория','maxlength="60"',entry?.category)+
    area('body','Текст статьи','required maxlength="12000"',entry?.body),suggest?'Отправить на проверку':'Сохранить',
    idAttr(entry?.id||'')+' data-revision="'+latest+'"'+(suggest?' data-suggest="1"':'')+(group?' data-group="'+escape(group)+'"':'')));
}
function diffView(lines){
  return '<pre class="wiki-diff">'+lines.map(item=>'<span class="'+(item.op==='+'?'add':item.op==='-'?'del':'same')+'">'+escape(item.op+' '+item.line)+'</span>').join('\n')+'</pre>';
}
let pending={};
function profileForm(){
  const me=state.me;
  const picker=(key,title,wide)=>'<div class="field">'+title+'<div class="picker"><div class="preview'+(wide?' wide':'')+'" data-preview="'+key+'">'+(me[key]?'<img src="'+mediaUrl(me[key])+'" alt="">':'')+'</div>'+
    '<input type="file" hidden accept="image/jpeg,image/png,image/webp,image/gif" data-pick="'+key+'">'+
    btn('pick',me[key]?'Заменить':'Выбрать',{css:'btn small',data:'data-key="'+key+'"'})+btn('unpick','Убрать',{css:'btn small',data:'data-key="'+key+'"'})+'</div></div>';
  open('Редактировать профиль',form('profile-form',field('name','Имя','required maxlength="45"',me.name)+
    '<label class="field">Ник (латиница, цифры, точка, подчёркивание)<input name="handle" maxlength="32" pattern="[A-Za-z0-9_.]{3,32}" value="'+escape(me.handle)+'" autocapitalize="off" spellcheck="false"></label>'+
    area('bio','О себе','maxlength="350"',me.bio)+picker('avatar','Фото профиля',false)+picker('cover','Обложка',true),'Сохранить'));
}
async function loadPeople(id,key,cursor=''){
  const result=await request('profiles/'+uri(id)+'/'+key+(cursor?'?cursor='+uri(cursor):''));
  const html=result.data.map(person=>'<div class="person-row"><a href="'+link('profile',person.id)+'" data-dialog-link>'+avatar(person,'round')+'<div><div class="list-title ace-user-name">'+escape(person.name)+'</div><div class="muted small">@'+escape(person.handle)+'</div></div></a>'+
    (state.me&&person.id!==state.me.id?btn('follow-row',person.following?'Отписаться':'Подписаться',{css:'btn small'+(person.following?'':' primary'),data:idAttr(person.id)+' data-active="'+!person.following+'"'}):'')+'</div>').join('');
  const list=$('#people-list');
  if(!list) return;
  if(cursor) list.insertAdjacentHTML('beforeend',html); else list.innerHTML=html||'<p class="muted">Пока никого.</p>';
  $('#people-more').innerHTML=result.next?btn('people-more','Показать ещё',{css:'btn small',data:idAttr(id)+' data-key="'+key+'" data-cursor="'+escape(result.next)+'"'}):'';
}
async function perform(key,data){
  const id=data.id?uri(data.id):'';
  switch(key){
    case 'account': return account();
    case 'demo': return demo();
    case 'compose': if(signedIn()) openComposer(composerContext,{kind:data.kind,group:data.group}); return;
    case 'timeline':
      state.mode=data.key;
      await render();
      $('.timeline-tab[aria-pressed="true"]')?.focus();
      return;
    case 'filter':
      state.filter=data.key;
      await render();
      $('.chip[data-action="filter"][aria-pressed="true"]')?.focus();
      return;
    case 'scope':
      state.scope=data.key;
      await render();
      $('.chip[data-action="scope"][aria-pressed="true"]')?.focus();
      return;
    case 'czo-buy': {
      const {items}=await api('cosmetics');
      const item=items.find(value=>value.sku===data.id);
      if(!item||item.owned) return render();
      return open('Купить оформление паспорта?',panel('<p>'+escape(item.label)+' · '+escape(item.price)+' CZO</p>'+
        btn('czo-buy-confirm','Купить',{css:'btn primary',data:idAttr(item.sku)})));
    }
    case 'czo-buy-confirm':
      await api('cosmetics/purchase','POST',{sku:data.id});
      dialog.close();
      tell('Оформление куплено.');
      return render();
    case 'czo-equip':
      await api('cosmetics/equip','POST',{sku:data.id||null});
      return render();
    case 'ace-sync-delete':
      return open('Удалить копию оформления?',panel('<p>На этом устройстве сохранённое оформление останется.</p>'+
        btn('ace-sync-delete-confirm','Удалить копию',{css:'btn danger',data:'data-revision="'+escape(data.revision)+'"'})));
    case 'ace-sync-delete-confirm':
      await api('ace-sync','DELETE',{revision:data.revision||null});
      dialog.close();
      tell('Копия удалена.');
      return render();
    case 'ace-subscribe':
      await api('ace-catalog/'+uri(data.id)+'/subscribe','POST',{value:data.active==='true'});
      return render();
    case 'ace-seen':
      await api('ace-catalog/'+uri(data.id)+'/seen','POST',{value:Number(data.version)});
      return render();
    case 'ace-new-release':
      return open('Новая версия темы',form('ace-release-form',
        area('notes','Что изменилось','required maxlength="1000"')+
        '<label class="field">Пакет .aqtheme<input type="file" name="package" accept=".aqtheme" required></label>',
        'Отправить на проверку',idAttr(data.id)));
    case 'ace-preview-release':
      return previewCatalogTheme(data.id,data.version);
    case 'ace-favorite':
      await api('ace-catalog/'+uri(data.id)+'/favorite','POST',{value:data.active==='true'});
      return render();
    case 'ace-report':
      return open('Пожаловаться на тему',form('ace-report-form',
        area('reason','Причина','required maxlength="500"'),'Отправить жалобу',idAttr(data.id)));
    case 'ace-export': {
      const current=$('#ace-form');
      const fields=new FormData(current);
      const tokens=resolveAce({version:1,tokens:Object.fromEntries(fields)});
      const {name:title,metadata}=readPackageInfo(fields);
      const [background,font,customIcon]=[aceBackgroundDraft,aceFontDraft,aceIconDraft];
      const colors=readColors(current),layout=readLayout(current);
      const typography=readType(current),roleFonts={...aceRoleFontsDraft},wallpapers={...aceWallpaperDraft},actionIcon=aceActionIconDraft;
      const preview=await makeThemePreview(colors,tokens.palette);
      const url=URL.createObjectURL(exportAcePackage(title,tokens,background,font,customIcon,colors,layout,
        {typography,roleFonts,preview,metadata,wallpapers,actionIcon}));
      const download=document.createElement('a');
      download.href=url;
      download.download=title.replace(/[\\/:*?"<>|]+/g,'_')+'.aqtheme';
      download.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
      return;
    }
    case 'ace-remove-background':
      aceResourceRequest++;
      if(data.key==='main') aceBackgroundDraft=null;
      else if(wallpaperVariants.includes(data.key)) delete aceWallpaperDraft[data.key];
      applyAceBackground(aceBackgroundDraft,aceWallpaperDraft);
      $('#ace-package-status').textContent='Фон убран в предпросмотре. Сохраните оформление, чтобы применить изменение.';
      refreshAceFiles();
      aceDraftChanged();
      return;
    case 'ace-remove-font':
      aceResourceRequest++;
      aceFontDraft=null;
      void showFont(null);
      applyAceType(readType($('#ace-form')),aceRoleFontsDraft,null);
      refreshFontDetails();
      $('#ace-package-status').textContent='Пользовательский шрифт убран в предпросмотре. Сохраните оформление, чтобы применить изменение.';
      refreshAceFiles();
      aceDraftChanged();
      return;
    case 'ace-remove-role-font':
      if(!extraFontRoles.includes(data.key)) return;
      aceResourceRequest++;
      delete aceRoleFontsDraft[data.key];
      applyAceType(readType($('#ace-form')),aceRoleFontsDraft,aceFontDraft);
      refreshFontDetails();
      $('#ace-package-status').textContent='Дополнительный шрифт убран в предпросмотре. Сохраните изменения.';
      refreshAceFiles();
      aceDraftChanged();
      return;
    case 'ace-remove-icon':
      aceResourceRequest++;
      aceIconDraft=null;
      navigation();
      $('#ace-package-status').textContent='Штатная иконка показана в предпросмотре. Сохраните оформление, чтобы применить изменение.';
      refreshAceFiles();
      aceDraftChanged();
      return;
    case 'ace-remove-action-icon':
      aceResourceRequest++;
      aceActionIconDraft=null;
      $('#ace-action-icon-sample').innerHTML=renderAceReaction(null);
      $('#ace-package-status').textContent='Штатная иконка реакции восстановлена в предпросмотре.';
      refreshAceFiles();
      aceDraftChanged();
      return;
    case 'ace-reset-type-role': {
      const panel=$('#ace-type-'+data.role);
      for(const field of panel.querySelectorAll('input, select')) field.value='';
      return previewAppearanceForm($('#ace-form'));
    }
    case 'ace-open-color': return openAceColor(data.aceColor);
    case 'ace-open-font': {
      const current=main.querySelector('#ace-form select[name="typography"]').value;
      const options=Object.entries(aceOptions.typography).map(([id,label])=>
        '<button type="button" class="ace-font-choice" data-action="ace-choose-font" data-font="'+id+'" aria-pressed="'+
        (id===current)+'"><span>'+label+'</span>'+(id===current?icon('check',18):'')+'</button>').join('');
      return open('Основной шрифт','<div class="ace-font-choices">'+options+'</div>','font');
    }
    case 'ace-choose-font': {
      const select=main.querySelector('#ace-form select[name="typography"]');
      select.value=data.font;
      select.dispatchEvent(new Event('change',{bubbles:true}));
      dialog.close();
      return;
    }
    case 'ace-open-preview':
      return open('Предпросмотр оформления','<div class="ace-preview-window">'+acePreviewSample()+
        '<article class="ace-sample-passport"><header>'+icon('user',18)+'<h3>Паспорт CeZeOs ID</h3></header>'+
        '<div class="ace-example-person"><span class="avatar round" aria-hidden="true">А</span>'+
        '<div><strong>Анна Ветрова</strong><small>@anna · Пример профиля</small></div></div>'+
        '<p>Фотографирую море и пишу о путешествиях.</p></article></div>','preview');
    case 'ace-cancel':
      aceResourceRequest++;
      window.cezeosTheme?.preview();
      applySavedAce();
      aceIconDraft=savedIcon();
      aceActionIconDraft=savedActionIcon();
      await render();
      if($('#ace-draft-status')) $('#ace-draft-status').textContent='Изменения отменены.';
      return;
    case 'ace-restore':
      window.cezeosTheme?.preview();
      restoreAce();
      aceIconDraft=savedIcon();
      aceActionIconDraft=savedActionIcon();
      return render();
    case 'ace-reset-edits':
      window.cezeosTheme?.preview();
      resetAceEdits();
      aceIconDraft=savedIcon();
      aceActionIconDraft=savedActionIcon();
      return render();
    case 'ace-reset':
      window.cezeosTheme?.preview();
      resetAce();
      aceIconDraft=savedIcon();
      aceActionIconDraft=savedActionIcon();
      return render();
    case 'theme':
      window.cezeosTheme?.set(data.key);
      for(const button of document.querySelectorAll('[data-action="theme"]')) button.setAttribute('aria-pressed',String(button.dataset.key===data.key));
      return;
    case 'more': {
      const more=state.more, route=state.renderToken;
      if(!more?.next) return;
      const result=await request(more.path+'?'+params({...more.values,cursor:more.next}));
      if(route!==state.renderToken||state.more!==more) return;
      const list=Array.isArray(result.data)?result.data:result.data.posts;
      const next=Array.isArray(result.data)?result.next:result.data.next;
      const fresh=list.filter(post=>!state.posts.has(post.id));
      registerPosts(fresh);
      $('#post-list').insertAdjacentHTML('beforeend',fresh.map(postHtml).join(''));
      state.more={path:more.path,values:more.values,next};
      $('#more')?.remove();
      $('#post-list').insertAdjacentHTML('afterend',moreButton());
      return;
    }
    case 'viewer': {
      const post=state.posts.get(data.id);
      const images=(post?.attachments||[]).filter(item=>item.kind==='image');
      if(images.length) openViewer(images,Number(data.index)||0,post.title&&post.kind!=='article'?post.title:'');
      return;
    }
    case 'comments': {
      if(state.view==='post') {
        const area=document.getElementById('comments-'+data.id);
        (area?.querySelector('input,button')||area)?.focus();
        return;
      }
      const button=$('#post-'+CSS.escape(data.id)+' [data-action="comments"]');
      if(state.comments.delete(data.id)){
        document.getElementById('comments-'+data.id).hidden=true;
        button.setAttribute('aria-expanded','false');
      }else{
        state.comments.add(data.id);
        button.setAttribute('aria-expanded','true');
        await loadComments(data.id);
      }
      return;
    }
    case 'comments-more': return loadComments(data.id,state.commentNext.get(data.id)||'');
    case 'share': {
      closePopover();
      const url=new URL(link('post',data.id),location.href).href;
      try{await navigator.clipboard.writeText(url);return tell('Ссылка скопирована.');}catch{}
      return open('Ссылка на публикацию',field('url','Ссылка','readonly',url));
    }
    case 'people':
      open(data.key==='followers'?'Подписчики':'Подписки','<div id="people-list" class="stack"></div><div id="people-more" class="more"></div>');
      return loadPeople(data.id,data.key);
    case 'people-more': return loadPeople(data.id,data.key,data.cursor);
    case 'wiki-history': {
      // The history comes in pages of 50, newest first (data-key: older than).
      const [{versions:top},{versions,more}]=await Promise.all([api('wiki/'+id),api('wiki/'+id+'/history?'+params({before:data.key||''}))]);
      const latest=top[0].revision;
      const older=more?btn('wiki-history','Показать более ранние',{data:idAttr(data.id)+' data-key="'+versions.at(-1).revision+'"'}):'';
      return open('История статьи',stack(versions.map(version=>row(
        '<span>Версия '+version.revision+' · '+escape(version.profile?.name||'')+' · '+time(version.created)+'</span>'+
        btn('wiki-version','Открыть',{data:idAttr(data.id)+' data-key="'+version.revision+'"'})+
        (version.revision===latest?'':btn('wiki-diff','Сравнить с текущей',{data:idAttr(data.id)+' data-key="'+version.revision+'" data-to="'+latest+'"'})))).join('')+row(older)));
    }
    case 'wiki-diff': {
      const d=await api('wiki/'+id+'/diff?'+params({from:data.key,to:data.to}));
      return open('Версия '+d.from+' → '+d.to,stack((d.title[0]!==d.title[1]?'<p class="muted small">Название: '+escape(d.title[0])+' → '+escape(d.title[1])+'</p>':'')+diffView(d.diff)));
    }
    case 'wiki-log': {
      const entries=await api('wiki/'+id+'/log');
      return open('Журнал статьи',stack(entries.map(item=>'<p class="small">'+time(item.created)+' · '+escape(item.profile?.name||item.actor)+' · '+escape(WIKI_ACTIONS[item.action]||item.action)+(item.detail?' · '+escape(item.detail):'')+'</p>').join('')||empty('Пусто.')));
    }
    case 'wiki-group-log': {
      const entries=await api('groups/'+id+'/wiki-log');
      return open('Журнал вики сообщества',stack(entries.map(item=>'<p class="small">'+time(item.created)+' · '+escape(item.profile?.name||item.actor)+' · '+escape(WIKI_ACTIONS[item.action]||item.action)+(item.detail?' · '+escape(item.detail):'')+'</p>').join('')||empty('Пусто.')));
    }
    case 'wiki-suggestion': {
      const view=await api('wiki/'+id);
      const item=await api('wiki/'+id+'/suggestions/'+uri(data.key));
      const decide=view.rights.review?row(btn('wiki-decide','Принять',{css:'btn primary',data:idAttr(data.id)+' data-key="'+escape(data.key)+'" data-active="true"'})+
        btn('wiki-decide','Отклонить',{data:idAttr(data.id)+' data-key="'+escape(data.key)+'" data-active="false"'})):'';
      return open('Предложение · '+escape(item.profile?.name||''),stack('<h3>'+escape(item.title)+'</h3>'+diffView(item.diff)+decide));
    }
    case 'wiki-decide':
      await api('wiki/'+id+'/suggestions/'+uri(data.key),'POST',{accept:data.active==='true'});
      dialog.close();
      return render();
    case 'wiki-rollback': {
      await api('wiki/'+id+'/rollback','POST',{revision:Number(data.key),current:Number(data.to)});
      dialog.close();
      return render();
    }
    case 'wiki-settings': {
      const view=await api('wiki/'+id);
      return open('Настройки статьи',form('wiki-settings-form',
        '<div class="field">Кто правит'+choice('mode','Кто правит',[['','Как в сообществе'],...Object.entries(WIKI_MODES)],view.page.mode||'')+'</div>'+
        '<label><input type="checkbox" name="protected"'+(view.page.protected?' checked':'')+'> Защищена: правят только модераторы</label>','Сохранить',idAttr(data.id)));
    }
    case 'wiki-group-settings': {
      const settings=await api('groups/'+id+'/wiki');
      const roles=settings.roles.map(item=>row('<span>'+escape(item.profile?.name||item.member)+' · '+(item.role==='moderator'?'модератор':'редактор')+'</span>'+
        btn('wiki-role','Снять',{data:idAttr(data.id)+' data-user="'+escape(item.member)+'" data-key="'+item.role+'"'}))).join('');
      return open('Права в вики сообщества',stack(form('wiki-group-form',
        '<div class="field">Кто правит'+choice('mode','Кто правит',Object.entries(WIKI_MODES),settings.mode)+'</div>','Сохранить режим',idAttr(data.id))+
        (roles||'<p class="muted small">Редакторов и модераторов пока нет.</p>')+
        form('wiki-role-form',field('member','Участник (ID или @ник)','required maxlength="80"')+
          '<div class="field">Роль'+choice('role','Роль',[['editor','Редактор'],['moderator','Модератор']],'editor')+'</div>','Дать право',idAttr(data.id))));
    }
    case 'wiki-role':
      await api('groups/'+id+'/wiki','POST',{member:data.user,role:data.key,add:false});
      dialog.close();
      return render();
    case 'wiki-version': {
      const [view,version]=await Promise.all([api('wiki/'+id),api('wiki/'+id+'/versions/'+uri(data.key))]);
      const restore=version.revision===version.latest||!view.rights.edit?'':btn('wiki-rollback','Откатить к этой версии',{data:idAttr(data.id)+' data-key="'+version.revision+'" data-to="'+version.latest+'"'});
      return open('Версия '+version.revision,stack('<h3>'+escape(version.title)+'</h3><p class="preline">'+escape(version.body)+'</p>'+row(restore)));
    }
  }
  if(!signedIn()) return;
  switch(key){
    case 'logout':
      await api('session','DELETE',{});
      state.me=null;
      dialog.close();
      return go('welcome');
    case 'save': return savePopover(document.querySelector('#post-'+CSS.escape(data.id)+' [data-action="save"]'),data.id);
    case 'board-toggle': {
      const item=pop.querySelector('[data-board="'+CSS.escape(data.board)+'"]');
      const active=item?item.getAttribute('aria-checked')!=='true':true;
      item?.setAttribute('aria-checked',String(active));
      try{ await api('boards/'+uri(data.board)+'/items','PUT',{post:data.id,active}); }
      catch(error){ item?.setAttribute('aria-checked',String(!active)); throw error; }
      await popRedraw?.();
      if(state.view==='board'&&state.id===data.board) render();
      return;
    }
    case 'repost': return repostPopover(document.querySelector('#post-'+CSS.escape(data.id)+' [data-action="repost"]'),data.id);
    case 'repost-do': {
      const post=state.posts.get(data.id);
      if(data.active==='true'){
        await api('posts/'+id+'/repost','POST',{});
        tell('Запись опубликована на вашей стене.');
        replaceCard({...post,reposted:true});
        if(post.kind!=='repost') setCount(data.id,'reposts',1);
      }else{
        await api('posts/'+id+'/repost','DELETE',{});
        tell('Репост отменён.');
        replaceCard({...post,reposted:false,reposts:post.kind==='repost'?post.reposts:Math.max(0,(post.reposts||0)-1)});
      }
      closePopover(false);
      return;
    }
    case 'quote': {
      const post=state.posts.get(data.id);
      const root=post.kind==='repost'?post.original:post;
      open('Цитировать',form('quote-form','<div class="embed">'+escape((root?.profile?.name||'')+': '+(root?.body||root?.title||'вложение').slice(0,240))+'</div>'+
        area('quote','Ваш комментарий','maxlength="1000" required autofocus placeholder="Что вы думаете об этом?"'),'Опубликовать',idAttr(data.id)));
      return;
    }
    case 'comment-delete': {
      await api('comments/'+id,'DELETE',{});
      document.getElementById('comment-'+data.id)?.remove();
      setCount(data.post,'comments',-1);
      return;
    }
    case 'bookmark': {
      const post=state.posts.get(data.id);
      const updated=await api('posts/'+id+'/bookmark','POST',{active:!post.bookmarked});
      replaceCard({...post,bookmarked:updated.bookmarked});
      return;
    }
    case 'like': {
      const post=state.posts.get(data.id);
      const route=state.renderToken;
      const updated=await api('posts/'+id+'/like','POST',{active:!post.liked});
      if(route!==state.renderToken) return;
      state.posts.set(data.id,{...state.posts.get(data.id),liked:updated.liked,likes:updated.likes});
      const button=$('#post-'+CSS.escape(data.id)+' [data-action="like"]');
      button.innerHTML=icon('heart',17)+updated.likes;
      button.classList.toggle('liked',updated.liked);
      button.setAttribute('aria-pressed',String(updated.liked));
      button.setAttribute('aria-label',updated.liked?'Убрать реакцию':'Поставить реакцию');
      if(updated.liked){ button.classList.remove('heart-burst'); void button.offsetWidth; button.classList.add('heart-burst'); }
      return;
    }
    case 'post-menu': {
      const post=state.posts.get(data.id), attrs=idAttr(data.id);
      const pinnable=post.kind!=='repost'&&(!post.group||post.group.owner===state.me?.id);
      return open('Действия с записью',stack((post.kind==='repost'&&!post.quote?'':btn('post-edit','Редактировать',{symbol:'pen',data:attrs}))+
        (pinnable?btn('post-pin',post.pinned?'Открепить':'Закрепить',{data:attrs+' data-active="'+!post.pinned+'"'}):'')+
        btn('post-confirm','Удалить',{css:'btn danger',data:attrs})));
    }
    case 'post-edit':
      return open('Редактировать запись',form('post-edit-form',area('body','Текст записи','maxlength="4000"',state.posts.get(data.id).body),'Сохранить',idAttr(data.id)));
    case 'post-confirm':
      return open('Удалить запись?','<p class="muted">Запись, её вложения, комментарии и реакции будут удалены. У репостов этой записи останется пометка «Запись удалена автором».</p>'+
        row(btn('post-delete','Удалить запись',{css:'btn danger',data:idAttr(data.id)})));
    case 'post-pin':
    case 'post-delete':
      await api('posts/'+id,key==='post-pin'?'PATCH':'DELETE',{pinned:data.active==='true'});
      dialog.close();
      return key==='post-delete'&&state.view==='post'?go('feed'):render();
    case 'aqua-link': {
      const started=await api('ecosystem/aquamarine/start','POST',{});
      return open('Подключить Aquamarine',form('aqua-form',
        '<p class="muted">В Aquamarine откройте «Настройки → Аккаунт → CeZeOs ID», вставьте туда запрос целиком и верните подтверждение сюда. Запрос действует пять минут.</p>'+
        area('challenge','Запрос для Aquamarine','readonly',JSON.stringify(started))+area('proof','Подтверждение Aquamarine','required maxlength="8192"'),'Подключить'));
    }
    case 'aqua-grant':
      return open('Подтверждение для Aquamarine',form('aqua-grant-form',field('challenge','Одноразовый запрос Aquamarine','required minlength="43" maxlength="43"'),'Получить подтверждение'));
    case 'aqua-profile-copy': {
      const request=await api('ecosystem-v1/profile-copy/start','POST',{});
      return open('Копирование профиля Aquamarine',form('aqua-copy-preview',
        '<p>Вставьте запрос в «Настройки → Аккаунт → CeZeOs ID» в Aquamarine. Подтвердите передачу имени и описания, затем вставьте подтверждение сюда.</p>'+
        area('request','Запрос для Aquamarine','readonly',JSON.stringify(request))+
        area('proof','Подтверждение Aquamarine','required maxlength="8192"'),'Показать данные'));
    }
    case 'community-binding': {
      const current=await api('ecosystem-v1/community/'+id);
      if(current.binding) return open('Связь с Aquamarine',
        '<p>Связанное сообщество Aquamarine · @'+escape(current.binding.handle)+'</p>'+
        row(btn('community-crosspost','Подготовить публикацию из Aquamarine',{data:idAttr(data.id)}))+
        form('community-remove-form','<p>После удаления связи публикации останутся на стене CeZeOs.</p>',
          'Удалить связь',idAttr(data.id)));
      if(!current.available) return open('Связь с Aquamarine',
        '<p>Подключите свой аккаунт Aquamarine в настройках CeZeOs.</p>');
      return open('Связь с Aquamarine',form('community-start-form',
        '<p>Укажите публичное имя сообщества Aquamarine, которым вы управляете.</p>'+
        field('community','Имя в Aquamarine','required maxlength="33" placeholder="@название"'),
        'Создать запрос',idAttr(data.id)));
    }
    case 'community-crosspost': {
      const request=await api('ecosystem-v1/community/'+id+'/crosspost','POST',{});
      return open('Кросспостинг из Aquamarine',
        '<p>Вставьте запрос в «Настройки → Аккаунт → CeZeOs ID» в Aquamarine. Укажите текст и подтвердите публикацию. Запрос действует 10 минут.</p>'+
        area('request','Запрос для Aquamarine','readonly',JSON.stringify(request)));
    }
    case 'aqua-unlink':
      return open('Отключить Aquamarine?',btn('aqua-unlink-confirm','Отключить',{css:'btn danger'}));
    case 'aqua-unlink-confirm':
      await api('ecosystem/aquamarine/unlink','POST',{});
      dialog.close();
      return render();
    case 'application-create':
      return open('Заявка в Синклит',form('application-form',
        area('body','Чем вы хотите помочь Синклиту?','required maxlength="2000"'),'Отправить заявку'));
    case 'application-withdraw':
      return open('Отозвать заявку?',btn('application-withdraw-confirm','Отозвать заявку',{css:'btn danger',data:idAttr(data.id)}));
    case 'application-withdraw-confirm':
      await api('governance/withdraw/'+uri(data.id),'POST',{});
      dialog.close();
      return render();
    case 'application-vote':
      return open('Подтвердить голос по заявке',btn('application-vote-confirm',data.active==='true'?'Голосовать за приём':'Голосовать за отказ',
        {css:'btn primary',data:idAttr(data.id)+' data-active="'+data.active+'"'}));
    case 'application-vote-confirm':
      await api('governance/vote-application/'+uri(data.id),'POST',{approve:data.active==='true'});
      dialog.close();
      return render();
    case 'case-create':
      return open('Новое дело',form('case-form',field('title','Заголовок','required maxlength="140"')+
        area('body','Описание','required maxlength="4000"'),'Внести дело'));
    case 'case-vote':
      return open('Подтвердить голос',btn('case-vote-confirm',data.active==='true'?'Голосовать за':'Голосовать против',
        {css:'btn primary',data:idAttr(data.id)+' data-active="'+data.active+'"'}));
    case 'case-vote-confirm':
      await api('governance/vote/'+uri(data.id),'POST',{approve:data.active==='true'});
      dialog.close();
      return render();
    case 'page-theme-toggle':
      localStorage.setItem(pageAppearanceKey,pageAppearanceEnabled()?'off':'on');
      return render();
    case 'page-theme-edit': {
      if(!['profiles','groups'].includes(data.kind)) return;
      const subject=await api(data.kind+'/'+uri(data.id));
      openPageEditor(subject.aceTheme??null,data.kind,data.id);
      return;
    }
    case 'profile-edit': pending={}; return profileForm();
    case 'pick': return document.querySelector('[data-pick="'+data.key+'"]').click();
    case 'unpick': {
      pending[data.key]=null;
      const preview=document.querySelector('[data-preview="'+data.key+'"]');
      if(preview) preview.innerHTML='';
      return;
    }
    case 'profile-menu': {
      const person=await api('profiles/'+id);
      return openPopover(document.querySelector('[data-action="profile-menu"]'),'<div class="pop-title">'+escape(person.name)+'</div>'+
        popItem('block-toggle',person.blocked?'Разблокировать':'Заблокировать',{symbol:'ban',css:person.blocked?'':'danger',
          note:person.blocked?'Снова показывать записи':'Снять подписки и скрыть записи друг от друга',data:idAttr(data.id)+' data-active="'+!person.blocked+'"'}));
    }
    case 'block-toggle': {
      if(data.active==='true'&&!data.confirmed){
        return open('Заблокировать пользователя?','<p class="muted">Подписки в обе стороны будут сняты, ваши записи и записи этого пользователя перестанут показываться друг другу. Это можно отменить в настройках.</p>'+
          row(btn('block-toggle','Заблокировать',{css:'btn danger',data:idAttr(data.id)+' data-active="true" data-confirmed="1"'})));
      }
      await api('profiles/'+id+'/block','POST',{active:data.active==='true'});
      closePopover(false);
      if(dialog.open) dialog.close();
      tell(data.active==='true'?'Пользователь заблокирован.':'Пользователь разблокирован.');
      return render();
    }
    case 'follow-row': {
      const result=await api('profiles/'+id+'/follow','POST',{active:data.active==='true'});
      const button=document.querySelector('#dialog-body [data-action="follow-row"][data-id="'+CSS.escape(data.id)+'"]');
      if(button){
        const now=result.following;
        button.textContent=now?'Отписаться':'Подписаться';
        button.classList.toggle('primary',!now);
        button.dataset.active=String(!now);
      }
      return;
    }
    case 'group-create':
      return open('Новое сообщество',form('group-form',field('name','Название','required maxlength="65"')+
        area('bio','Описание','maxlength="400"')+'<label><input type="checkbox" name="closed"> Закрытое сообщество</label>','Создать сообщество'));
    case 'board-create':
      return open('Новая доска',form('board-form',field('title','Название','required maxlength="80" autofocus')+area('description','Описание','maxlength="300"')+
        select('visibility','Видимость',boardVisibility,'private'),'Создать доску'));
    case 'board-edit': {
      const board=state.boardInfo;
      if(!board) return;
      const body=board.system?select('visibility','Видимость',boardVisibility,board.visibility)
        :field('title','Название','required maxlength="80"',board.title)+area('description','Описание','maxlength="300"',board.description)+
          select('visibility','Видимость',boardVisibility,board.visibility);
      return open(board.system?board.title:'Настройки доски',form('board-form',body,'Сохранить','data-id="'+escape(board.id)+'"')+
        (board.system?'<p class="muted small">Системную коллекцию нельзя переименовать или удалить.</p>':
          row(btn('board-delete','Удалить доску',{css:'btn danger',data:idAttr(board.id)}))));
    }
    case 'board-delete':
      return open('Удалить доску?','<p class="muted">Сама доска исчезнет, записи на ней останутся там, где они были опубликованы.</p>'+
        row(btn('board-delete-confirm','Удалить доску',{css:'btn danger',data:idAttr(data.id)})));
    case 'board-delete-confirm':
      await api('boards/'+id,'DELETE',{});
      dialog.close();
      tell('Доска удалена.');
      return go('boards');
    case 'wiki-edit': {
      if(!id) return editWiki(null,0,{group:data.group||''});
      const {versions}=await api('wiki/'+id);
      const entry=data.key?await api('wiki/'+id+'/versions/'+uri(data.key)):versions[0];
      if(entry) return editWiki(entry,versions[0].revision,{suggest:data.suggest==='1'});
      return;
    }
  }
  const calls={
    follow:['profiles/'+id+'/follow',{active:data.active==='true'}],
    friend:['profiles/'+id+'/friend',{command:data.key}],
    'group-join':['groups/'+id+'/join',{active:data.active==='true'}],
    'group-request':['groups/'+id+'/members',{member:data.user,accept:data.active==='true'}]
  };
  if(Object.hasOwn(calls,key)){
    const [path,body]=calls[key];
    await api(path,'POST',body);
    return render();
  }
}
const composerContext={
  get filateronShare(){return state.providers.filateronShare===true;},
  open, tell, api,
  onPublished(result,group){
    state.fresh=result.id;
    if(state.view==='feed'){state.filter='';state.mode='all';state.scope='';}
    else if(!group&&state.view!=='profile') return go('post',result.id);
    render();
  }
};
async function save(t){
  const fields=new FormData(t), values=Object.fromEntries(fields);
  if(t.dataset.filateronAction==='challenge'){
    const {challenge}=await api('filateron-hosts/challenge','POST',{origin:t.dataset.origin});
    const host=t.closest('[data-filateron-host]');
    const code=host.querySelector('[data-filateron-code]');
    code.value=challenge;
    code.parentElement.hidden=false;
    host.querySelector('[data-filateron-action="connect"]').hidden=false;
    code.focus();
    code.select();
    return;
  }
  if(t.dataset.filateronAction==='connect'){
    await api('filateron-hosts/connect','POST',{origin:t.dataset.origin,signature:values.signature});
    tell('Host подключён.');
    return render();
  }
  if(t.classList.contains('comment-form')){
    const id=t.dataset.post;
    await api('posts/'+uri(id)+'/comments','POST',{body:values.body});
    await loadComments(id);
    setCount(id,'comments',1);
    document.getElementById('comments-'+id)?.querySelector('input')?.focus();
    return;
  }
  if(t.classList.contains('pop-new')){
    const board=await api('boards','POST',{title:values.title});
    await api('boards/'+uri(board.id)+'/items','PUT',{post:t.dataset.id,active:true});
    await popRedraw?.();
    return;
  }
  let destination;
  if(t.id.startsWith('ace-rating-')){
    await api('ace-catalog/'+uri(t.dataset.id)+'/rating','POST',{value:Number(values.rating)});
    return render();
  }
  switch(t.id){
    case 'demo-form':
      state.me=(await api('session/demo','POST',values)).profile;
      tell('Демопрофиль создан.');
      destination=['feed'];
      break;
    case 'quote-form':
      await api('posts/'+uri(t.dataset.id)+'/repost','POST',{quote:values.quote});
      tell('Цитата опубликована на вашей стене.');
      break;
    case 'board-form': {
      const body={visibility:values.visibility};
      if(values.title!==undefined){ body.title=values.title; body.description=values.description; }
      if(t.dataset.id) await api('boards/'+uri(t.dataset.id),'PATCH',body);
      else { const board=await api('boards','POST',body); destination=['board',board.id]; }
      break;
    }
    case 'aqua-grant-form': {
      const grant=await api('ecosystem/aquamarine/grant','POST',{challenge:values.challenge.trim()});
      open('Подтверждение для Aquamarine',area('proof','Подтверждение действует 60 секунд','readonly',grant.proof));
      return;
    }
    case 'aqua-form':
      await api('ecosystem/aquamarine/finish','POST',{proof:values.proof.trim()});
      tell('Aquamarine подключён.');
      break;
    case 'aqua-copy-preview': {
      const proof=values.proof.trim();
      const incoming=await api('ecosystem-v1/profile-copy/preview','POST',{proof});
      open('Выберите поля для копирования',form('aqua-copy-apply',
        '<input type="hidden" name="proof" value="'+escape(proof)+'">'+
        '<label><input type="checkbox" name="fields" value="name"> Имя · '+escape(incoming.name)+'</label>'+
        '<label><input type="checkbox" name="fields" value="bio"> Описание</label>'+
        '<p class="preline">'+escape(incoming.bio||'Пустое описание')+'</p>'+
        (incoming.shortened?'<p class="muted">Длинные поля сокращены до лимитов CeZeOs. Здесь показан текст, который будет сохранён.</p>':'')+
        '<p class="muted">Выбранные данные заменят соответствующие поля вашего профиля CeZeOs.</p>','Применить выбранные поля'));
      return;
    }
    case 'aqua-copy-apply': {
      await api('ecosystem-v1/profile-copy/apply','POST',{proof:values.proof,fields:fields.getAll('fields')});
      const {profile}=await api('session');
      state.me=profile;
      navigation();
      tell('Поля профиля скопированы.');
      break;
    }
    case 'community-start-form': {
      const request=await api('ecosystem-v1/community/'+uri(t.dataset.id)+'/start','POST',{community:values.community});
      open('Подтвердите связь в Aquamarine',form('community-finish-form',
        '<p>Вставьте запрос в «Настройки → Аккаунт → CeZeOs ID» в Aquamarine, затем верните сюда подписанное подтверждение.</p>'+
        area('request','Запрос для Aquamarine','readonly',JSON.stringify(request))+
        area('proof','Подтверждение Aquamarine','required maxlength="8192"'),
        'Связать сообщества',idAttr(t.dataset.id)));
      return;
    }
    case 'community-finish-form':
      await api('ecosystem-v1/community/'+uri(t.dataset.id)+'/finish','POST',{proof:values.proof.trim()});
      tell('Связь сообществ сохранена.');
      break;
    case 'community-remove-form':
      await api('ecosystem-v1/community/'+uri(t.dataset.id),'DELETE');
      tell('Связь сообществ удалена.');
      break;
    case 'application-form':
      await api('governance/applications','POST',values);
      tell('Заявка отправлена.');
      break;
    case 'case-form':
      await api('governance/cases','POST',values);
      break;
    case 'post-edit-form': await api('posts/'+uri(t.dataset.id),'PATCH',values); break;
    case 'ace-search-form': {
      const parameters=new URLSearchParams({q:values.q,category:values.category,sort:values.sort,
        favorites:fields.has('favorites')?'1':'0',updates:fields.has('updates')?'1':'0'});
      if(values.author) parameters.set('author',values.author);;
      return go('themes',parameters.toString());
    }
    case 'ace-report-form':
      await api('ace-catalog/'+uri(t.dataset.id)+'/report','POST',{value:values.reason});
      tell('Жалоба отправлена.');
      break;
    case 'ace-release-form':
    case 'ace-publish-form': {
      const file=fields.get('package');
      if(!file?.size || file.size>acePackageLimit) throw new Error('Выберите пакет .aqtheme размером до '+Math.floor(acePackageLimit/1024)+' КиБ.');
      const theme=await importAcePackage(file);
      if(theme.background) await readBackground(new Blob([theme.background],{type:'image/png'}));
      await readThemeWallpapers(theme.wallpapers);
      if(theme.font) await readFont(new Blob([theme.font],{type:'font/woff2'}));
      await Promise.all(Object.values(theme.roleFonts??{}).map(bytes=>readExtraFont(new Blob([bytes]))));
      const data=await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result.split(',')[1]);
        reader.onerror=()=>reject(reader.error);
        reader.readAsDataURL(file);
      });
      if(t.id==='ace-release-form') await api('ace-catalog/'+uri(t.dataset.id)+'/releases','POST',{notes:values.notes,data});
      else await api('ace-catalog','POST',{category:values.category,data});
      tell('Пакет отправлен на проверку.');
      break;
    }
    case 'ace-sync-save':
    case 'ace-sync-restore': {
      const me=state.me?.id;
      if(!me) throw new Error('Войдите в аккаунт.');
      const phrase=values.passphrase;
      const revision=t.dataset.revision||null;
      t.reset();
      if(t.id==='ace-sync-save'){
        const encrypted=await sealAce(phrase,me);
        if(state.me?.id!==me) throw new Error('Аккаунт изменился. Откройте настройки снова.');
        await api('ace-sync','PUT',{revision,encrypted});
        tell('Зашифрованная копия сохранена.');
      }else{
        const read=await api('ace-sync');
        if(read.revision!==revision) throw new Error('Облачная копия изменилась. Откройте настройки синхронизации ещё раз.');
        const theme=await openAce(read.encrypted,phrase,me);
        if(theme.background) await readBackground(new Blob([theme.background],{type:'image/png'}));
        const wallpapers=await readThemeWallpapers(theme.wallpapers);
        if(theme.font) await readFont(new Blob([theme.font],{type:'font/woff2'}));
      await Promise.all(Object.values(theme.roleFonts??{}).map(bytes=>readExtraFont(new Blob([bytes]))));
        if(state.me?.id!==me) throw new Error('Аккаунт изменился. Откройте настройки снова.');
        saveAce(theme.tokens,theme.background,theme.font,theme.icon,theme.colors??{},theme.layout??{},
          {typography:theme.typography,roleFonts:theme.roleFonts},wallpapers,theme.actionIcon??null,{source:theme,info:theme});
        aceIconDraft=savedIcon();
        aceActionIconDraft=savedActionIcon();
        tell('Оформление восстановлено.');
      }
      break;
    }
    case 'ace-form':
      saveAce(values,aceBackgroundDraft,aceFontDraft,aceIconDraft,readColors(t),readLayout(t),
        {typography:readType(t),roleFonts:aceRoleFontsDraft},aceWallpaperDraft,aceActionIconDraft,
        {source:aceSourceDraft,info:readPackageInfo(fields)});
      window.cezeosTheme?.preview();
      tell('Оформление сохранено.');
      break;
    case 'aqua-login-form':
      await api('auth/aquamarine/finish','POST',{proof:values.proof.trim()});
      location.hash='feed'; return loadSession();
    case 'passport-form':
      await api('passports','POST',{name:values.name,bio:values.bio,public:fields.has('public')});
      tell('Паспорт сохранён.');
      break;
    case 'ace-page-form': {
      if(!['profiles','groups'].includes(t.dataset.kind)) return;
      await api(t.dataset.kind+'/'+uri(t.dataset.id)+'/appearance','PUT',{theme:pageThemeFromForm(t)});
      tell('Оформление страницы сохранено.');
      break;
    }
    case 'profile-form': {
      const body={name:values.name,handle:values.handle,bio:values.bio};
      for(const key of ['avatar','cover']) if(key in pending) body[key]=pending[key];
      state.me=await api('profiles/'+uri(state.me.id),'PATCH',body);
      pending={};
      navigation();
      break;
    }
    case 'group-form': {
      const group=await api('groups','POST',{...values,closed:fields.has('closed')});
      destination=['group',group.id];
      api('groups').then(groups=>{state.groups=groups;sidebar();}).catch(()=>{});
      break;
    }
    case 'wiki-form': {
      if(t.dataset.suggest){
        await api('wiki/'+uri(t.dataset.id)+'/suggest','POST',{...values,revision:Number(t.dataset.revision)});
        tell('Предложение отправлено редакторам.');
        destination=['wiki',t.dataset.id];
        break;
      }
      const article=await api('wiki'+(t.dataset.id?'/'+uri(t.dataset.id):''),'POST',{...values,revision:Number(t.dataset.revision),...(t.dataset.group?{group:t.dataset.group}:{})});
      destination=['wiki',article.id];
      break;
    }
    case 'wiki-settings-form':
      await api('wiki/'+uri(t.dataset.id)+'/settings','POST',{mode:values.mode||null,protected:fields.has('protected')});
      break;
    case 'wiki-group-form':
      await api('groups/'+uri(t.dataset.id)+'/wiki','POST',{mode:values.mode});
      break;
    case 'wiki-role-form':
      await api('groups/'+uri(t.dataset.id)+'/wiki','POST',{member:values.member.trim(),role:values.role,add:true});
      break;
    default: return;
  }
  if(dialog.open) dialog.close();
  return destination?go(...destination):render();
}
document.querySelectorAll('[data-icon]').forEach(element=>{element.innerHTML=icon(element.dataset.icon);});
$('#close').addEventListener('click',()=>dialog.close());
$('#skip').addEventListener('click',event=>{event.preventDefault();main.focus();});
document.addEventListener('click',async event=>{
  if(event.target.closest('[data-dialog-link]')&&dialog.open) dialog.close();
  const button=event.target.closest('[data-action]');
  if(!button||button.disabled) return;
  if(button.dataset.action==='expand'){
    button.previousElementSibling?.classList.remove('clamped');
    button.remove();
    return;
  }
  button.disabled=true;
  try{await perform(button.dataset.action,button.dataset);}catch(error){tell(error.message);}finally{button.disabled=false;}
});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!pop.hidden){ event.preventDefault(); closePopover(); }
});
async function showAceFontDetails(details){
  const role=details.dataset?.aceFontInfo;
  if(!role||details.lastElementChild.textContent) return;
  const getFont=()=>role==='interface'?aceFontDraft:aceRoleFontsDraft[role];
  const bytes=getFont();
  if(!bytes) return;
  const output=details.lastElementChild;
  output.textContent='Читаем сведения о шрифте…';
  const meta=await readFontMetadata(bytes).catch(()=>null);
  if(bytes!==getFont()||!details.isConnected) return;
  if(!meta) {
    output.textContent='Сведения о шрифте недоступны.';
    return;
  }
  const values=[
    ['Название',meta.name],['Семейство',meta.family],['Начертание',meta.style],
    ['Вес',meta.weight],['Формат',meta.format.toUpperCase()],['Размер',meta.size.toLocaleString('ru')+' Б'],
    ['Лицензия',[meta.license,meta.licenseUrl].filter(Boolean).join(' ')],
    ['Поддерживаемые символы',meta.characters.map(unicodeRange).join(', ')]
  ];
  output.innerHTML='<dl>'+values.map(([label,value])=>
    '<dt>'+label+'</dt><dd>'+escape(value||'Сведения недоступны')+'</dd>').join('')+'</dl>';
}
function previewAppearanceForm(form) {
  aceDraftChanged();
  const feedback=$('#ace-color-status');
  try {
    const colors=readColors(form), layout=readLayout(form), type=readType(form);
    applyAceColors(colors);
    applyAceLayout(layout);
    applyAceType(type,aceRoleFontsDraft,aceFontDraft);
    previewAce(Object.fromEntries(new FormData(form)));
    feedback.textContent='';
  } catch(error) {
    feedback.textContent=error.message;
  }
}
main.addEventListener('click',event=>{
  const section=event.target.closest('[data-ace-section]');
  if(section) {
    switchAceSection(section.dataset.aceSection);
    section.parentElement.scrollIntoView({block:'nearest'});
  }
  const typeRole=event.target.closest('[data-ace-type-role]');
  if(typeRole) switchAceTypeRole(typeRole.dataset.aceTypeRole);
  const palette=event.target.closest('[data-ace-palette-mode]');
  if(palette){
    const mode=palette.dataset.acePaletteMode;
    for(const button of palette.parentElement.children) button.setAttribute('aria-pressed',String(button===palette));
    for(const block of palette.form.querySelectorAll('[data-ace-colors-mode]')) block.hidden=block.dataset.aceColorsMode!==mode;
  }
  const reset=event.target.closest('[data-ace-color-reset]');
  if(reset){
    const form=reset.form, input=form.elements.namedItem(reset.dataset.aceColorReset);
    input.value='';
    syncAceSwatches(form);
    previewAppearanceForm(form);
  }
});
main.addEventListener('invalid',event=>{
  if(event.target.form?.id!=='ace-form') return;
  const panel=event.target.closest('[data-ace-panel]');
  if(panel) switchAceSection(panel.dataset.acePanel);
  const typePanel=event.target.closest('[data-ace-type-panel]');
  if(typePanel) switchAceTypeRole(typePanel.dataset.aceTypePanel);
},true);
document.addEventListener('change',async event=>{
  const selectedRole=event.target.id?.replace(/^ace-role-font-/,'');
  const roleFont=extraFontRoles.includes(selectedRole);
  const wallpaperRole=event.target.dataset?.aceWallpaper;
  if(roleFont||wallpaperRole||['ace-import','ace-font','ace-icon','ace-action-icon'].includes(event.target.id)) {
    const file=event.target.files?.[0], current=$('#ace-form');
    if(!file || !current) return;
    const message=$('#ace-package-status');
    const request=++aceResourceRequest;
    event.target.disabled=true;
    try {
      const theme=event.target.id==='ace-import'?await importAcePackage(file):null;
      const image=theme?.background ? new Blob([theme.background],{type:'image/png'}) :
        (wallpaperRole?file:null);
      const font=theme?.font ? new Blob([theme.font],{type:'font/woff2'}) : (event.target.id==='ace-font'?file:null);
      const iconFile=event.target.id==='ace-icon';
      const actionFile=event.target.id==='ace-action-icon';
      if((iconFile||actionFile) && file.size>iconLimit) throw new Error('Размер иконки превышает 8 КиБ.');
      const selectedIcon=iconFile||actionFile?new Uint8Array(await file.arrayBuffer()):null;
      if(selectedIcon) parseAceIcon(selectedIcon);
      const [background,customFont,extraFonts,wallpapers]=await Promise.all([
        image?readBackground(image):null,font?readFont(font):null,
        Promise.all(Object.entries(theme?.roleFonts??{}).map(async([role,bytes])=>
          [role,await readExtraFont(new Blob([bytes]))])),
        theme?readThemeWallpapers(theme.wallpapers):null
      ]);
      const selectedFont=roleFont?await readExtraFont(file):null;
      if(!current.isConnected || request!==aceResourceRequest) return;
      if(theme) {
        aceSourceDraft=theme;
        fillPackageFields(current,theme);
        const preview=resolveAce({version:1,tokens:theme.tokens});
        for(const [key,value] of Object.entries(preview)) current.elements.namedItem(key).value=value;
        previewAce(preview);
        fillColors(current,theme.colors??{});
        syncAceSwatches(current);
        applyAceColors(theme.colors??{});
        fillLayout(current,theme.layout??{});
        applyAceLayout(theme.layout??{});
        fillType(current,theme.typography??{});
        aceRoleFontsDraft=Object.fromEntries(extraFonts);
        $('#ace-color-status').textContent='';
      }
      if(theme || image) {
        const main=theme||wallpaperRole==='main'?background:aceBackgroundDraft;
        const variants=theme?wallpapers:wallpaperRole==='main'?aceWallpaperDraft:{...aceWallpaperDraft,[wallpaperRole]:background};
        wallpaperFiles(main,variants);
        aceBackgroundDraft=main;
        aceWallpaperDraft=variants;
        applyAceBackground(main,variants);
      }
      if(theme || font) {
        aceFontDraft=customFont;
        void showFont(customFont);
      }
      if(roleFont) aceRoleFontsDraft[selectedRole]=selectedFont;
      if(theme||roleFont||font) applyAceType(readType(current),aceRoleFontsDraft,aceFontDraft);
      if(theme||roleFont||font) refreshFontDetails();
      if(theme || iconFile) {
        aceIconDraft=theme?(theme.icon??null):selectedIcon;
        navigation();
      }
      if(theme || actionFile) {
        aceActionIconDraft=theme?(theme.actionIcon??null):selectedIcon;
        $('#ace-action-icon-sample').innerHTML=renderAceReaction(aceActionIconDraft);
      }
      refreshAceFiles();
      aceDraftChanged(theme?'Предпросмотр темы «'+theme.name+'».':'Есть несохранённые изменения.');
      message.textContent=theme?'':'Файл подключён для предпросмотра.';
    } catch(error) {
      if(current.isConnected && request===aceResourceRequest) message.textContent=error.message;
    } finally {
      event.target.disabled=false;
      event.target.value='';
    }
    return;
  }
  if(event.target.form?.id==='ace-page-form') {
    previewPageForm(event.target.form);
    return;
  }
  if(event.target.form?.id==='ace-form') {
    if(event.target.name==='ace-preview-mode') {
      window.cezeosTheme?.preview(event.target.value);
      return;
    }
    const form=event.target.form;
    syncAceSwatches(form);
    previewAppearanceForm(form);
    return;
  }
  const picker=event.target.closest?.('[data-pick]');
  if(picker&&picker.files[0]){
    const key=picker.dataset.pick, file=picker.files[0];
    try{
      const preview=document.querySelector('[data-preview="'+key+'"]');
      if(preview) preview.innerHTML='<img src="'+URL.createObjectURL(file)+'" alt="">';
      if(pending[key]) discardUpload(pending[key]);
      pending[key]=(await uploadFile(file,key)).id;
    }catch(error){ tell(error.message); delete pending[key]; }
    picker.value='';
  }
});
document.addEventListener('submit',async event=>{
  const t=event.target;
  event.preventDefault();
  if(t.id==='search'){
    const term=new FormData(t).get('query').trim();
    if(term) go('search',term);
    return;
  }
  const button=t.querySelector('[type="submit"]');
  if(button) button.disabled=true;
  warning.hidden=true;
  try{await save(t);}catch(error){
    if(dialog.open){warning.textContent=error.message;warning.hidden=false;}else tell(error.message);
  }finally{if(button) button.disabled=false;}
});
window.addEventListener('hashchange',()=>{
  aceResourceRequest++;
  window.cezeosTheme?.preview();
  applySavedAce();
  aceIconDraft=savedIcon();
  aceActionIconDraft=savedActionIcon();
  closePopover(false);
  window.scrollTo(0,0);
  if(dialog.open) dialog.close();
  render();
});
window.addEventListener('cezeos-theme-mode',()=>{
  applyRenderedPageTheme();
  if($('#ace-form')) applyAceBackground(aceBackgroundDraft,aceWallpaperDraft);
  else applyAceBackground(savedBackground(),savedWallpapers());
  const form=$('#ace-page-form');
  if(form) previewPageForm(form);
});
window.addEventListener('resize',placePopover);
initGalleries();
if(!offlineAppearance&&'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(error=>console.warn(error));
if(standaloneAppearance||location.hash==='#appearance') render();
async function loadSession(){
  try{
    const [session,groups]=await Promise.all([api('session'),api('groups')]);
    state.me=session.profile;
    state.providers=session.providers||{};
    state.groups=groups;
  }catch{if(state.view!=='appearance') tell('Локальный регион недоступен.');}
  sidebar();
  if(state.view==='appearance') navigation();
  else render();
}
if(!standaloneAppearance) void loadSession();
