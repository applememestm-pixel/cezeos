import {icon} from './icons.js';
import { choice } from './controls.js';
import { postCard as renderPost, initGalleries } from './cards.js';
import { openComposer, uploadFile, discardUpload } from './composer.js';
import { openViewer } from './viewer.js';
import { commentControls, commentItem, moreReplies, replyForm } from './threads.js';
import { avatar, day, mediaUrl, plural } from './ui.js';
const $=(selector)=>document.querySelector(selector);
const main=$('#main'), dialog=$('#dialog'), content=$('#dialog-body'), warning=$('#dialog-error');
const state={me:null, providers:{}, view:'welcome', id:'', mode:'all', filter:'', scope:'', tab:'', groups:[], posts:new Map(), comments:new Set(), commentNext:new Map(), commentSort:new Map(), renderToken:0};
const nav=[['feed','Лента','feed'],['people','Друзья','people'],['groups','Сообщества','groups'],
  ['boards','Коллекции','bookmark'],['notifications','Уведомления','clock'],['audio','Музыка','music'],['video','Видео','video'],['photo','Фотографии','photo'],['wiki','Статьи и Wiki','book'],['regions','Регионы','globe'],['governance','Синклит','people'],['settings','Настройки','settings']];
const kinds={photo:'Фото',audio:'Музыка',video:'Видео',article:'Статья'};
const privacy={public:'Публичная',members:'Участники',friends:'Друзья',private:'Только я'};
const communityTabNames={home:'Главная',posts:'Публикации',members:'Участники',about:'Информация'};
const communityRoleNames={owner:'Владелец',admin:'Администратор',moderator:'Модератор',editor:'Редактор',member:'Участник'};
const boardVisibility=[['private','Только я'],['public','Публичная']];
const modes={all:'Все записи',social:'Подписки',popular:'Популярное',new:'Новое',groups:'Сообщества',work:'Произведения'};
const feedDefault=()=>{try{return localStorage.getItem('cezeos-default-feed')||'all';}catch{return 'all';}};
if(Object.hasOwn(modes,feedDefault())) state.mode=feedDefault();
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const uri=encodeURIComponent;
const link=(view,id,tab)=>'#'+view+(id?'/'+uri(id):'')+(tab?'/'+uri(tab):'');
const params=values=>new URLSearchParams(Object.entries(values).filter(([,v])=>v));
const time=value=>new Intl.DateTimeFormat('ru',{day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'}).format(value);
const btn=(key,text,{symbol='',css='btn',data='',label=''}={})=>'<button type="button" class="'+css+'" data-action="'+key+'" '+data+(label?' aria-label="'+escape(label)+'"':'')+'>'+(symbol?icon(symbol,17):'')+escape(text)+'</button>';
const idAttr=id=>'data-id="'+escape(id)+'"';
const empty=text=>'<p class="panel empty">'+escape(text)+'</p>';
const heading=(title,note='',tools='')=>'<div class="heading"><div><h1>'+escape(title)+'</h1>'+(note?'<p>'+escape(note)+'</p>':'')+'</div>'+tools+'</div>';
async function request(path,method='GET',body){
  const options={method};
  if(body!==undefined){options.headers={'Content-Type':'application/json'}; options.body=JSON.stringify(body);}
  const response=await fetch('/api/'+path,options);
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
function open(title,html){
  $('#dialog-title').textContent=title;
  content.innerHTML=html;
  warning.hidden=true;
  if(!dialog.open) dialog.showModal();
}
function navItem([page,title,symbol]){
  const selected=state.view===page || page==='groups'&&state.view==='group';
  return '<a href="'+link(page)+'"'+(selected?' aria-current="page"':'')+'>'+icon(symbol)+'<span>'+title+'</span></a>';
}
const authPages = new Set(['welcome','login','register']);

function navigation(){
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
    (data.available?btn('aqua-link','Обновить подтверждение Aquamarine')+btn('aqua-grant','Подтверждение для Aquamarine'):'')+btn('aqua-unlink','Отключить'));
  if (!data.available) return '<p class="muted">В этом Регионе подтверждение Aquamarine пока не настроено.</p>';
  return '<p class="muted">После подтверждения в профиле появится отметка Aquamarine.</p>'+
    row(btn('aqua-link','Подключить Aquamarine',{css:'btn primary'}));
}

function groupLink(group){
  return '<a class="list-item" href="'+link('group',group.id)+'">'+avatar(group)+'<div><div class="list-title">'+escape(group.name)+'</div><small class="muted">'+escape(group.closed?'Закрытое сообщество':group.bio)+'</small></div></a>';
}
function sidebar(){
  const groups=state.groups.slice(0,3).map(groupLink).join('');
  $('#sidebar').innerHTML=(groups?'<section class="panel side-card"><h2>Сообщества</h2>'+groups+
    '<a href="#groups">Все сообщества</a></section>':'')+
    '<a class="panel side-wiki" href="#wiki">'+icon('book')+'<div><div class="list-title">Статьи и Wiki</div><small>История и проекты CeZeOs</small></div></a>';
}
function composeCard(group=''){
  const data='data-group="'+escape(group)+'"';
  return '<section class="panel composer"><div class="composer-line">'+avatar(state.me,'round')+btn('compose','Написать публикацию',{css:'composer-start',data})+'</div><div class="composer-tools">'+
    [['photo','photo'],['audio','music'],['video','video'],['article','book']].map(([key,symbol])=>btn('compose',kinds[key],{css:'ghost',symbol,data:data+' data-kind="'+key+'"'})).join('')+'</div></section>';
}
function registerPosts(list){
  for(const post of list){
    state.posts.set(post.id,post);
    const original=post.original;
    if(original&&!original.deleted&&!original.unavailable&&!state.posts.has(original.id)) state.posts.set(original.id,original);
  }
}
const postCard=post=>renderPost(post,{me:state.me,comments:state.comments});
const moreButton=()=>state.more?.next?'<div class="more" id="more">'+btn('more','Показать ещё',{css:'btn'})+'</div>':'';
function postList(posts){
  if(!posts.length) return empty('Здесь пока нет публикаций.');
  return '<div class="stack" id="post-list">'+posts.map(postCard).join('')+'</div>'+moreButton();
}
function peopleList(people){
  if(!people.length) return empty('Никого не найдено.');
  return '<div class="panel panel-pad">'+people.map(person=>'<a class="list-item" href="'+link('profile',person.id)+'">'+avatar(person,'round')+'<div><div class="list-title">'+escape(person.name)+'</div><div class="muted small">@'+escape(person.handle)+(person.following?' · Вы подписаны':'')+(person.friendship?.recipient===state.me?.id&&person.friendship?.status==='pending'?' · Заявка в друзья':'')+'</div></div></a>').join('')+'</div>';
}
const stack=html=>'<div class="stack">'+html+'</div>';
const panel=html=>'<section class="panel panel-pad stack">'+html+'</section>';
const row=html=>'<div class="row">'+html+'</div>';
function hero(subject,detail,controls,stats=''){
  const cover=subject.cover?'<div class="hero-banner"><img src="'+escape(mediaUrl(subject.cover))+'" alt=""></div>':'';
  return '<section class="panel hero'+(cover?' has-cover':'')+'">'+cover+'<div class="hero-content">'+avatar(subject,'big')+
    '<h1>'+escape(subject.name)+'</h1>'+(subject.aquamarine?'<span class="ecosystem-badge">'+icon('check',16)+'Aquamarine</span>':'')+
    '<p class="muted small">'+escape(detail)+'</p>'+(subject.bio?'<p class="preline hero-bio">'+escape(subject.bio)+'</p>':'')+
    stats+row(controls)+'</div></section>';
}
function providerOption(key, name, symbol) {
  const mark=key==='aquamarine'?'<img src="/assets/aquamarine.png" width="22" height="22" alt="">':icon(symbol,22);
  const label='<span>'+name+'</span>';
  if(state.providers[key]) return '<a class="btn provider" href="/api/auth/'+key+'/start">'+mark+label+'</a>';
  return '<div class="provider provider-unavailable">'+mark+label+'<small>Недоступен</small></div>';
}

function welcome(page){
  const signIn=page==='login';
  const error=new URLSearchParams(location.search).get('auth');
  const message=error==='cancelled'?'Вход отменён. Можно попробовать снова.':
    error==='failed'?'Не удалось завершить вход. Попробуйте снова.':'';
  const panelTitle=signIn?'Войти в CeZeOs':'Создать аккаунт';
  const switchPage=signIn?'register':'login';
  const switchLabel=signIn?'Создать аккаунт':'Войти';
  return '<div class="welcome-layout"><section class="panel welcome-account" aria-labelledby="entry-heading"><h1 id="entry-heading">'+panelTitle+'</h1>'+
    '<p class="muted welcome-account-note">'+(signIn?'Используйте сервис, к которому привязан аккаунт.':'Выберите сервис для регистрации.')+'</p>'+
    (message?'<p class="form-error" role="alert">'+message+'</p>':'')+
    '<div class="providers">'+providerOption('aquamarine','Aquamarine','user')+providerOption('telegram','Telegram','telegram')+'</div>'+
    '<div class="welcome-other"><span>'+ (signIn?'Впервые здесь?':'Уже есть аккаунт?') +'</span> <a href="'+link(switchPage)+'">'+switchLabel+'</a></div>'+
    '<div class="welcome-preview"><a class="btn" href="#feed">'+icon('feed',17)+'Смотреть ленту</a>'+
    (state.providers.demo?btn('demo','Деморежим',{css:'ghost'}):'')+'</div></section></div>';
}
function mobileSections(){
  const links=nav.slice(3).map(([page,title,symbol])=>'<a class="list-item" href="'+link(page)+'">'+icon(symbol)+'<span>'+title+'</span></a>').join('');
  return '<nav class="mobile-sections" aria-label="Другие разделы">'+panel(links)+'</nav>';
}
function boardCard(board){
  const cover=board.cover?'<img src="'+board.cover+'" alt="" loading="lazy" decoding="async">':icon(board.system==='liked'?'heart':'bookmark',34);
  return '<a class="board-card" href="'+link('board',board.id)+'"><div class="board-cover">'+cover+'</div><div class="board-info"><strong>'+escape(board.title)+'</strong>'+
    '<small>'+(board.visibility==='private'?icon('lock',13):icon('globe',13))+board.count+' '+plural(board.count,['запись','записи','записей'])+'</small></div></a>';
}
function communityMembers(group,page){
  const level=['member','editor','moderator','admin','owner'];
  const rank=level.indexOf(group.role);
  return page.items.map(({profile,role})=>{
    if(!profile) return '';
    const data=idAttr(group.id)+' data-user="'+escape(profile.id)+'"';
    const manage=rank>=3&&level.indexOf(role)<rank?btn('group-role','Изменить роль',{css:'btn small',data}):'';
    const transfer=group.role==='owner'&&profile.id!==state.me.id?btn('group-transfer','Передать владение',{css:'btn small',data}):'';
    return panel(row('<a class="list-item" href="'+link('profile',profile.id)+'">'+avatar(profile,'round')+'<strong>'+
      escape(profile.name)+'</strong></a><span class="muted">'+communityRoleNames[role]+'</span>'+manage+transfer));
  }).join('')+(page.next?btn('group-members-more','Показать ещё',{data:idAttr(group.id)+' data-cursor="'+escape(page.next)+'"'}):'');
}
function notificationsList(items){
  const messages={follow:'подписался(-ась) на ваш профиль',comment:'прокомментировал(-а) вашу публикацию',
    like:'оценил(-а) вашу публикацию',repost:'поделился(-ась) вашей публикацией'};
  return items.map(item=>'<a class="panel panel-pad list-item" href="'+(item.type==='follow'
    ?link('profile',item.actor):link('post',item.object))+'">'+avatar(item.profile,'round')+
    '<div><strong>'+escape(item.profile?.name||'Участник')+'</strong> '+messages[item.type]+
    (item.count>1?' · '+item.count+' событий':'')+(!item.read_at?' · Новое':'')+
    '<small class="muted">'+time(item.updated)+'</small></div></a>').join('')||empty('Уведомлений пока нет.');
}
async function view(page,id){
  if(authPages.has(page)) return {html:welcome(page)};
  const posts=async values=>{
    const page=await request('posts?'+params(values));
    state.more={values,next:page.next};
    return {list:page.data, html:postList(page.data)};
  };
  if(page==='feed'){
    const result=await posts({mode:state.mode,kind:state.filter,scope:state.scope});
    const filters=[['','Все'],...Object.entries(kinds).map(([key,title])=>[key,key==='article'?'Статьи':title])];
    const chips=filters.map(([key,title])=>btn('filter',title,{css:'chip',data:'data-key="'+key+'" aria-pressed="'+(state.filter===key)+'"'})).join('');
    const tabs=Object.entries(modes).map(([mode,label])=>btn('timeline',label,{
      css:'timeline-tab',data:'data-key="'+mode+'" aria-pressed="'+(mode===state.mode)+'"'
    })).join('');
    const signIn=state.mode==='social'&&!state.me;
    const entries=signIn?panel('<p>Войдите, чтобы читать записи друзей и авторов, на которых вы подписаны.</p>'+
      row(btn('account','Войти',{css:'btn primary'}))):result.html;
    const scopes=[['','Все записи'],['original','Оригиналы'],['reposts','Репосты и цитаты']].map(([key,title])=>
      btn('scope',title,{css:'chip',data:'data-key="'+key+'" aria-pressed="'+(state.scope===key)+'"'})).join('');
    return {list:result.list,html:heading('Лента')+(state.me?composeCard():'')+
      '<div class="panel feed-controls"><div class="timeline-tabs" role="group" aria-label="Режим ленты">'+tabs+'</div>'+
      (signIn?'':'<div class="feed-filters"><div class="chips" role="group" aria-label="Тип публикации">'+chips+
        '</div><div class="chips" role="group" aria-label="Оригиналы и репосты">'+scopes+'</div></div>')+'</div>'+entries};
  }
  if(['audio','video','photo'].includes(page)){
    const result=await posts({kind:page});
    const title=nav.find(entry=>entry[0]===page)[1];
    return {list:result.list,html:heading(title,'',btn('compose','Добавить',{symbol:'plus',css:'btn primary',data:'data-kind="'+page+'"'}))+result.html};
  }
  if(page==='people') return {html:heading('Друзья','Люди, подписки и заявки в друзья')+peopleList(await api('profiles'))};
  if(page==='groups') return {html:heading('Сообщества','',btn('group-create','Создать',{symbol:'plus',css:'btn primary'}))+panel((await api('groups')).map(groupLink).join(''))};
  if(page==='group'){
    const group=await api('groups/'+uri(id));
    const owner=group.role==='owner', member=Boolean(group.role), pending=group.membership==='pending';
    const admin=owner||group.role==='admin', moderator=admin||group.role==='moderator';
    const mayPublish=moderator||group.role==='editor';
    const tools=(owner?'<span class="muted small">Владелец</span>':btn('group-join',pending?'Отозвать заявку':member?'Выйти':group.closed?'Подать заявку':'Вступить',
      {css:'btn primary',data:idAttr(id)+' data-active="'+(!member&&!pending)+'"'}))+
      (admin?btn('group-settings','Настроить',{data:idAttr(id)}):'')+
      (moderator?btn('group-log','Журнал модерации',{data:idAttr(id)}):'');
    const requests=group.requests?.length?panel('<h2>Заявки на вступление</h2>'+group.requests.map(person=>row(avatar(person,'round')+escape(person.name)+[true,false].map(ok=>
      btn('group-request',ok?'Принять':'Отклонить',{data:idAttr(id)+' data-user="'+escape(person.id)+'" data-active="'+ok+'"'})).join(''))).join('')):'';
    const wikiLink=(!group.closed||member)?'<a class="btn" href="'+link('group-wiki',id)+'">'+icon('book',17)+'Вики</a>':'';
    const tabs=group.tabs;
    const active=tabs.includes(state.tab)?state.tab:tabs[0];
    const nav='<nav class="tabs" aria-label="Вкладки сообщества">'+tabs.map(key=>
      '<a class="tab" href="'+link('group',id,key)+'"'+(key===active?' aria-current="page"':'')+'>'+communityTabNames[key]+'</a>').join('')+'</nav>';
    const prefix=hero(group,(group.closed?'Закрытое':'Открытое')+' сообщество · Участники: '+group.size,tools+wikiLink)+nav;
    if(active==='about') return {html:prefix};
    if(group.closed&&!member) return {html:prefix+empty('Раздел доступен участникам сообщества.')};
    if(active==='members'){
      const result=await api('groups/'+uri(id)+'/members');
      return {html:prefix+requests+'<div id="community-members" class="stack">'+communityMembers(group,result)+'</div>'};
    }
    const result=await posts({group:id});
    const composeAs=mayPublish?row(btn('compose','От имени сообщества',{symbol:'plus',data:'data-group="'+escape(id)+'" data-as-group="true"'})):'';
    return {list:result.list,html:prefix+(member?composeCard(id)+composeAs:'')+stack(requests+result.html)};
  }
  if(page==='profile'){
    const target=id||state.me?.id;
    if(!target) return {html:heading('Мой профиль')+stack(panel('<p>Войдите, чтобы открыть профиль и публиковать записи.</p>'+row(btn('account','Войти',{css:'btn primary'})))+mobileSections())};
    const person=await api('profiles/'+uri(target));
    const profileTabs=[['posts','Все'],['original','Оригиналы'],['reposts','Репосты'],['media','Медиа'],['boards','Коллекции']];
    const tab=profileTabs.some(([key])=>key===state.tab)?state.tab:'posts';
    const own=target===state.me?.id, edge=person.friendship, data=idAttr(target);
    const incoming=edge?.recipient===state.me?.id&&edge?.status==='pending';
    const command=!edge?'request':incoming?'accept':'remove';
    const caption=!edge?'Добавить в друзья':incoming?'Принять заявку':edge.status==='pending'?'Отменить заявку':'Удалить из друзей';
    const tools=person.blocked?btn('block','Разблокировать',{data:data+' data-active="false"'}):own?btn('profile-edit','Редактировать',{symbol:'pen'}):
      btn('follow',person.following?'Отписаться':'Подписаться',{css:'btn primary',data:data+' data-active="'+!person.following+'"'})+
      btn('friend',caption,{data:data+' data-key="'+command+'"'})+(incoming?btn('friend','Отклонить',{data:data+' data-key="remove"'}):'')+
      btn('block-confirm','Заблокировать',{data});
    const stats='<div class="hero-stats">'+[['followers',person.followerCount,'Подписчики'],['following',person.followingCount,'Подписки']]
      .map(([key,count,label])=>btn('profile-people',label+' · '+count,{css:'ghost',data:data+' data-key="'+key+'"'})).join('')+'</div>';
    const head=hero(person,'@'+person.handle+(person.created?' · с '+day(person.created):''),tools,stats);
    if(person.blocked) return {html:head+empty('Публикации заблокированного пользователя скрыты.')};
    const nav='<nav class="tabs" aria-label="Разделы профиля">'+profileTabs.map(([key,label])=>
      '<a class="tab" href="'+link('profile',target,key==='posts'?'':key)+'"'+(tab===key?' aria-current="page"':'')+'>'+label+'</a>').join('')+'</nav>';
    const prefix=head+(own?mobileSections():'')+nav;
    if(tab==='boards'){
      const boards=await api('boards?'+params({owner:target}));
      return {html:prefix+(boards.length?'<div class="boards">'+boards.map(boardCard).join('')+'</div>':empty('Доступных коллекций пока нет.'))};
    }
    const result=await posts({author:target,scope:['original','reposts'].includes(tab)?tab:'',mode:tab==='media'?'media':''});
    return {list:result.list,html:prefix+(own&&tab==='posts'?composeCard():'')+result.html};
  }
  if(page==='wiki'&&!id){
    const [entries,result]=await Promise.all([api('wiki'),posts({kind:'article'})]);
    return {list:result.list,html:heading('Статьи и Wiki','',btn('wiki-edit','Новая статья',{css:'btn primary',symbol:'plus'}))+stack(panel(wikiCatalog(entries))+'<h2>Статьи участников</h2>'+result.html)};
  }
  if(page==='group-wiki'){
    const [group,entries,settings]=await Promise.all([api('groups/'+uri(id)),api('wiki?'+params({group:id})),api('groups/'+uri(id)+'/wiki')]);
    const tools=(settings.member?btn('wiki-edit','Новая статья',{css:'btn primary',symbol:'plus',data:'data-group="'+escape(id)+'"'}):'')+
      (settings.moderator?btn('wiki-group-settings','Права',{symbol:'settings',data:idAttr(id)})+btn('wiki-group-log','Журнал',{symbol:'clock',data:idAttr(id)}):'');
    return {html:heading('Вики · '+group.name,'Режим: '+WIKI_MODES[settings.mode],tools)+stack(entries.length?panel(wikiCatalog(entries)):empty('Статей пока нет.'))};
  }
  if(page==='wiki'){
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
  if(page==='search'){
    const [people,matches,result]=await Promise.all([api('profiles?'+params({q:id})),api('groups?'+params({q:id})),posts({q:id})]);
    return {list:result.list,html:heading('Поиск',id)+stack('<h2>Люди</h2>'+peopleList(people)+'<h2>Сообщества</h2>'+
      (matches.length?panel(matches.map(groupLink).join('')):empty('Сообщества не найдены.'))+'<h2>Публикации</h2>'+result.html)};
  }
  if(page==='notifications'){
    if(!state.me) return {html:heading('Уведомления')+panel(btn('account','Войти',{css:'btn primary'}))};
    const page=await api('notifications');
    return {html:heading('Уведомления','',page.items.some(item=>!item.read_at)?btn('notifications-read','Отметить прочитанными'):'')+
      '<div id="notifications-list" class="stack">'+notificationsList(page.items)+'</div><div id="notifications-more">'+
      (page.next?btn('notifications-more','Показать ещё',{data:'data-cursor="'+escape(page.next)+'"'}):'')+'</div>'};
  }
  if(page==='boards'||page==='bookmarks'){
    if(!state.me) return {html:heading('Коллекции')+panel('<p>Войдите, чтобы сохранять публикации.</p>'+row(btn('account','Войти',{css:'btn primary'})))};
    if(page==='bookmarks') return view('board','saved:'+state.me.id);
    const list=await api('boards?owner=me');
    return {html:heading('Коллекции','',btn('board-create','Новая доска',{symbol:'plus',css:'btn primary'}))+
      '<div class="boards">'+list.map(boardCard).join('')+'</div>'};
  }
  if(page==='board'){
    const path='boards/'+uri(id);
    const {board, posts:list, next}=await api(path);
    state.more={path,values:{},next};
    const tools=board.own?btn('board-edit','Настроить',{symbol:'pen',data:idAttr(id)}):'';
    const note=(board.visibility==='private'?'Приватная':'Публичная')+' · '+board.count+' '+plural(board.count,['запись','записи','записей']);
    return {list, board, html:heading(board.title,note,tools)+(board.description?'<p class="preline">'+escape(board.description)+'</p>':'')+postList(list)};
  }
  if(page==='post'){
    const entry=await api('posts/'+uri(id));
    state.comments.add(entry.id);
    return {list:[entry],html:heading('Обсуждение','', '<a class="btn" href="#feed">К ленте</a>')+postList([entry])};
  }
  if(page==='settings'){
    const themeMode=window.cezeosTheme.get();
    const themes=[['system','Системная'],['light','Светлая'],['dark','Тёмная']];
    const themePanel=panel('<h2>Оформление</h2>'+row(themes.map(([key,title])=>
      btn('theme',title,{css:'chip',data:'data-key="'+key+'" aria-pressed="'+(themeMode===key)+'"'})).join('')));
    const accountExport=state.me?panel('<h2>Данные аккаунта</h2><a class="btn" href="/api/export">'+icon('download',17)+'Скачать ZIP</a>'):'';
    const feedPanel=panel('<h2>Лента по умолчанию</h2>'+row(Object.entries(modes).map(([key,title])=>
      btn('feed-default',title,{css:'chip',data:'data-key="'+key+'" aria-pressed="'+(feedDefault()===key)+'"'})).join('')));
    return {html:heading('Настройки')+stack(panel('<h2>Профиль и вход</h2>'+
    row(btn('account',state.me?'Меню профиля':'Войти',{css:'btn primary'})+(state.me?btn('profile-edit','Редактировать профиль'):'')))+
    panel('<h2>Aquamarine</h2>'+aquaStatus(await api('ecosystem/aquamarine')))+themePanel+feedPanel+accountExport)};
  }
  if(page==='governance') return {html:governanceView(await api('governance'))};
  if(page==='regions'&&!id) return {html:regionsView(await api('regions'))};
  if(page==='regions') {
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
  const [page,id,tab]=location.hash.slice(1).split('/');
  state.tab=tab||'';
  state.view=page||(state.me?'feed':'welcome');
  state.more=null;
  if(state.me&&authPages.has(state.view)) state.view='feed';
  document.body.classList.toggle('auth-page',authPages.has(state.view));
  try {state.id=decodeURIComponent(id||'');}catch{state.id='';}
  navigation();
  main.setAttribute('aria-busy','true');
  try{
    const result=await view(state.view,state.id);
    if(token!==state.renderToken) return;
    state.posts=new Map();
    registerPosts(result.list||[]);
    state.boardInfo=result.board||null;
    main.innerHTML=result.html;
    await Promise.all([...state.posts.keys()].filter(post=>state.comments.has(post)).map(post=>loadComments(post)));
  }catch(error){
    if(token===state.renderToken) main.innerHTML=heading('Не удалось открыть страницу')+empty(error.message);
  }finally{    if(token===state.renderToken){
      main.setAttribute('aria-busy','false');
      document.body.classList.remove('booting');
    }}
}
function go(page,id){
  const dest=link(page,id);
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
    '<a class="btn" href="#profile" data-dialog-link>Мой профиль</a><a class="btn" href="#settings" data-dialog-link>Настройки</a>'+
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
async function loadComments(id,cursor=''){
  const target=document.getElementById('comments-'+id);
  if(!target) return;
  const sort=state.commentSort.get(id)||'new';
  const page=await api('posts/'+uri(id)+'/comments?'+params({sort,cursor}));
  if(!target.isConnected||!state.comments.has(id)||(state.commentSort.get(id)||'new')!==sort) return;
  if(!cursor){
    target.innerHTML=commentControls(id,sort)+'<div class="comment-list"></div><div class="comment-more"></div>'+
      (state.me?replyForm(id):btn('account','Войдите, чтобы ответить'));
  }
  const list=target.querySelector('.comment-list');
  const items=page.items.filter(item=>!document.getElementById('comment-'+item.id));
  list.insertAdjacentHTML('beforeend',items.map(item=>commentItem(item,id,state.me)).join(''));
  state.commentNext.set(id,page.next);
  target.querySelector('.comment-more').innerHTML=page.next?btn('comments-more','Показать ещё комментарии',{css:'btn small',data:idAttr(id)}):'';
  target.hidden=false;
}
async function loadReplies(id,post,cursor=''){
  const thread=document.getElementById('comment-'+id);
  if(!thread) return;
  const children=thread.querySelector(':scope > .thread-children');
  const page=await api('comments/'+uri(id)+'/replies?'+params({cursor}));
  if(!thread.isConnected) return;
  const items=page.items.filter(item=>!document.getElementById('comment-'+item.id));
  children.querySelector(':scope > .reply-list').insertAdjacentHTML('beforeend',items.map(item=>commentItem(item,post,state.me)).join(''));
  children.querySelector(':scope > .reply-more').innerHTML=page.next?moreReplies({id,depth:Number(thread.dataset.depth)},post,page.next):'';
  if(!children.querySelector(':scope > [data-action="comment-replies-hide"]')){
    children.insertAdjacentHTML('beforeend',btn('comment-replies-hide','Скрыть ответы',{css:'ghost small',data:idAttr(id)+' data-post="'+escape(post)+'"'}));
  }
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
async function perform(key,data,control){
  const id=data.id?uri(data.id):'';
  switch(key){
    case 'theme':
      if(['system','light','dark'].includes(data.key)) window.cezeosTheme.set(data.key);
      return render();
    case 'account': return account();
    case 'demo': return demo();
    case 'more': {
      const more=state.more, route=state.renderToken;
      if(!more?.next) return;
      const page=await request((more.path||'posts')+'?'+params({...more.values,cursor:more.next}));
      if(route!==state.renderToken||state.more!==more) return;
      const fresh=(Array.isArray(page.data)?page.data:page.data.posts).filter(post=>!document.getElementById('post-'+post.id));
      registerPosts(fresh);
      $('#post-list').insertAdjacentHTML('beforeend',fresh.map(postCard).join(''));
      state.more={...more,next:Array.isArray(page.data)?page.next:page.data.next};
      $('#more')?.remove();
      $('#post-list').insertAdjacentHTML('afterend',moreButton());
      return;
    }
    case 'compose':
      if(signedIn()) return openComposer(composerContext,{kind:data.kind==='photo'?'image':data.kind,group:data.group,asGroup:data.asGroup==='true'});
      return;
    case 'viewer': {
      const post=state.posts.get(data.id);
      const images=(post?.attachments||[]).filter(item=>item.kind==='image');
      if(images.length) openViewer(images,Number(data.index)||0,post.title);
      return;
    }
    case 'expand':
      control.previousElementSibling.classList.remove('clamped');
      control.remove();
      return;
    case 'timeline':
      state.mode=data.key;
      await render();
      $('.timeline-tab[aria-pressed="true"]')?.focus();
      return;
    case 'feed-default':
      if(Object.hasOwn(modes,data.key)){
        try{localStorage.setItem('cezeos-default-feed',data.key);}catch{}
        state.mode=data.key;
      }
      return render();
    case 'notifications-more': {
      const result=await api('notifications?'+params({cursor:data.cursor}));
      if(!control.isConnected) return;
      if(result.items.length) $('#notifications-list').insertAdjacentHTML('beforeend',notificationsList(result.items));
      $('#notifications-more').innerHTML=result.next?btn('notifications-more','Показать ещё',{data:'data-cursor="'+escape(result.next)+'"'}):'';
      return;
    }
    case 'scope':
      state.scope=data.key;
      await render();
      $('.chip[data-action="scope"][aria-pressed="true"]')?.focus();
      return;
    case 'profile-people':
    case 'profile-people-more': {
      if(!['followers','following'].includes(data.key)) return;
      const title=data.key==='followers'?'Подписчики':'Подписки';
      const page=await request('profiles/'+id+'/'+data.key+'?'+params({cursor:data.cursor}));
      if(key==='profile-people') open(title,'<div id="profile-people" class="stack"></div><div id="profile-people-more"></div>');
      const list=$('#profile-people');
      if(!list) return;
      list.insertAdjacentHTML('beforeend',peopleList(page.data));
      $('#profile-people-more').innerHTML=page.next?btn('profile-people-more','Показать ещё',{data:idAttr(data.id)+
        ' data-key="'+data.key+'" data-cursor="'+escape(page.next)+'"'}):'';
      return;
    }
    case 'filter':
      state.filter=data.key;
      await render();
      $('.chip[aria-pressed="true"]')?.focus();
      return;
    case 'comment-sort':
      state.commentSort.set(data.id,data.key);
      await loadComments(data.id);
      document.getElementById('comments-'+data.id)?.querySelector('[data-action="comment-sort"][aria-pressed="true"]')?.focus();
      return;
    case 'comment-replies':
      return loadReplies(data.id,data.post,data.cursor);
    case 'comment-replies-hide': {
      const thread=document.getElementById('comment-'+data.id);
      const children=thread?.querySelector(':scope > .thread-children');
      if(!children) return;
      children.querySelector(':scope > .reply-list').replaceChildren();
      children.querySelector(':scope > .reply-more').innerHTML=moreReplies({id:data.id,depth:Number(thread.dataset.depth)},data.post);
      control.remove();
      children.querySelector('button')?.focus();
      return;
    }
    case 'comment-reply-cancel':
      control.closest('form').remove();
      return;
    case 'comments-more': return loadComments(data.id,state.commentNext.get(data.id)||'');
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
    case 'share': {
      const url=new URL(link('post',data.id),location.href).href;
      try{await navigator.clipboard.writeText(url);return tell('Ссылка скопирована.');}catch{}
      return open('Ссылка на публикацию',field('url','Ссылка','readonly',url));
    }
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
    case 'comment-reply':
    case 'comment-quote': {
      const thread=document.getElementById('comment-'+data.id);
      const editor=thread?.querySelector(':scope > .reply-editor');
      if(!editor) return;
      const quote=key==='comment-quote'?thread.querySelector(':scope > .comment-main .comment-text')?.textContent:'';
      editor.innerHTML=replyForm(data.post,data.id,'',quote);
      editor.querySelector('textarea').focus();
      return;
    }
    case 'comment-like': {
      const result=await api('comments/'+id+'/like','POST',{active:data.active==='true'});
      control.dataset.active=String(!result.active);
      control.setAttribute('aria-pressed',String(result.active));
      control.setAttribute('aria-label',result.active?'Убрать лайк':'Поставить лайк');
      control.innerHTML=icon('heart',17)+(result.likes||'Лайк');
      return;
    }
    case 'comment-pin':
      await api('comments/'+id+'/pin','POST',{active:data.active==='true'});
      return loadComments(data.post);
    case 'comment-report':
      return open('Пожаловаться на комментарий',form('comment-report-form',
        area('reason','Причина','required maxlength="400"'),'Отправить',idAttr(data.id)));
    case 'comment-delete':
      await api('comments/'+id,'DELETE',{});
      return render();
    case 'notifications-read':
      await api('notifications','POST',{});
      return render();
    case 'logout':
      await api('session','DELETE',{});
      state.me=null;
      dialog.close();
      return go('welcome');
    case 'save': {
      const choices=await api('posts/'+id+'/boards');
      const list=choices.map(board=>btn('board-place',(board.has?'Убрать из «':'Добавить в «')+board.title+'»',
        {symbol:board.has?'check':'bookmark',data:idAttr(data.id)+' data-board="'+escape(board.id)+'" data-active="'+!board.has+'"'})).join('');
      return open('Сохранить публикацию',stack(list||'<p class="muted">У вас пока нет досок.</p>'+btn('board-create','Создать доску',{symbol:'plus'})));
    }
    case 'board-place':
      await api('boards/'+uri(data.board)+'/items','PUT',{post:data.id,active:data.active==='true'});
      await render();
      return perform('save',{id:data.id});
    case 'repost': {
      const post=state.posts.get(data.id);
      if(!post) return;
      const original=post.repost_of?(post.original?.unavailable||post.original?.deleted?null:post.original):post;
      if(!original||original.visibility!=='public'||original.group?.closed) return tell('Этой записью нельзя поделиться.');
      const attrs=idAttr(original.id);
      const direct=post.reposted?btn('repost-submit','Убрать репост',{symbol:'repost',data:attrs+' data-remove="true"'}):
        btn('repost-submit','Поделиться на своей стене',{symbol:'repost',data:attrs});
      return open('Поделиться записью',stack(direct+form('quote-form',area('quote','Добавить комментарий','required maxlength="4000"'),'Опубликовать цитату',attrs)));
    }
    case 'repost-submit':
      await api('posts/'+id+'/repost',data.remove==='true'?'DELETE':'POST',{});
      dialog.close();
      return render();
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
      return;
    }
    case 'post-menu': {
      const post=state.posts.get(data.id), attrs=idAttr(data.id);
      if(!post) return;
      return open('Действия с записью',stack(
        (post.canEdit?btn('post-edit','Редактировать',{symbol:'pen',data:attrs}):'')+
        (post.canPin?btn('post-pin',post.pinned?'Открепить':'Закрепить',{data:attrs+' data-active="'+!post.pinned+'"'}):'')+
        (post.canDelete?btn('post-confirm','Удалить',{css:'btn danger',data:attrs}):'')));
    }
    case 'post-edit':
      return open('Редактировать запись',form('post-edit-form',area('body','Текст записи','maxlength="4000"',state.posts.get(data.id).body),'Сохранить',idAttr(data.id)));
    case 'post-confirm':
      return open('Удалить запись?',btn('post-delete','Удалить запись',{css:'btn danger',data:idAttr(data.id)}));
    case 'post-pin':
    case 'post-delete':
      await api('posts/'+id,key==='post-pin'?'PATCH':'DELETE',{pinned:data.active==='true'});
      dialog.close();
      return key==='post-delete'&&state.view==='post'?go('feed'):render();
    case 'aqua-link': {
      const request=await api('ecosystem/aquamarine/start','POST',{});
      return open('Подключить Aquamarine',form('aqua-form',
        '<p class="muted">Передайте запрос подключённому клиенту Aquamarine и вставьте выданное подтверждение. Запрос действует пять минут.</p>'+
        field('challenge','Одноразовый запрос','readonly',request.challenge)+area('proof','Подтверждение Aquamarine','required maxlength="8192"'),'Подключить'));
    }
    case 'aqua-grant':
      return open('Подтверждение для Aquamarine',form('aqua-grant-form',field('challenge','Одноразовый запрос Aquamarine','required minlength="43" maxlength="43"'),'Получить подтверждение'));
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
    case 'block-confirm':
      return open('Заблокировать пользователя?',panel('<p>Вы перестанете видеть публикации друг друга. Подписки и связь в друзьях будут удалены.</p>'+
        btn('block','Заблокировать',{css:'btn danger',data:idAttr(data.id)+' data-active="true"'})));
    case 'block':
      await api('profiles/'+id+'/block','POST',{active:data.active==='true'});
      if(dialog.open) dialog.close();
      return render();
    case 'profile-edit': {
      const me=state.me;
      const picture=(key,title)=>'<label class="field">'+title+
        '<input type="file" name="'+key+'" accept="image/jpeg,image/png,image/webp,image/gif"></label>'+
        (me[key]?'<label><input type="checkbox" name="clear-'+key+'"> Убрать текущее изображение</label>':'');
      return open('Редактировать профиль',form('profile-form',field('name','Имя','required maxlength="45"',me.name)+
        field('handle','Ник','required minlength="3" maxlength="32" pattern="[A-Za-z0-9_.]+"',me.handle)+
        area('bio','О себе','maxlength="350"',me.bio)+picture('avatar','Фото профиля')+picture('cover','Обложка'),'Сохранить'));
    }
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
    case 'group-settings': {
      const group=await api('groups/'+id);
      return open('Настройки сообщества',form('group-settings-form',
        field('name','Название','required maxlength="65"',group.name)+area('bio','Описание','maxlength="400"',group.bio)+
        field('tabs','Вкладки по порядку','required aria-describedby="community-tab-help"',group.tabs.join(', '))+
        '<p id="community-tab-help" class="muted small">'+Object.entries(communityTabNames).map(([key,title])=>key+' — '+title).join(' · ')+'</p>',
        'Сохранить',idAttr(data.id)));
    }
    case 'group-role': {
      const group=await api('groups/'+id);
      const options=['member','editor','moderator',...(group.role==='owner'?['admin']:[])].map(key=>[key,communityRoleNames[key]]);
      return open('Роль участника',form('group-role-form',select('role','Новая роль',options),'Сохранить',idAttr(data.id)+
        ' data-user="'+escape(data.user)+'"'));
    }
    case 'group-transfer':
      return open('Передать владение?',panel('<p>Выбранный участник станет владельцем. Ваши права изменятся на права участника.</p>'+
        btn('group-transfer-confirm','Передать владение',{css:'btn danger',data:idAttr(data.id)+' data-user="'+escape(data.user)+'"'})));
    case 'group-transfer-confirm':
      await api('groups/'+id+'/ownership','POST',{member:data.user});
      dialog.close();
      return render();
    case 'group-members-more': {
      const [group,page]=await Promise.all([api('groups/'+id),api('groups/'+id+'/members?'+params({cursor:data.cursor}))]);
      if(!control.isConnected) return;
      control.insertAdjacentHTML('beforebegin',communityMembers(group,page));
      control.remove();
      return;
    }
    case 'group-log':
    case 'group-log-more': {
      const result=await api('groups/'+id+'/moderation-log?'+params({before:data.before}));
      if(key==='group-log') open('Журнал модерации','<div class="stack" id="group-log-items"></div><div id="group-log-more"></div>');
      const list=$('#group-log-items');
      if(!list) return;
      const labels={role:'Изменение роли',transfer:'Передача владения',settings:'Настройки','post-delete':'Удаление записи',
        'comment-delete':'Удаление комментария','post-pin':'Изменение закрепления'};
      list.insertAdjacentHTML('beforeend',result.items.map(item=>'<p class="small">'+time(item.created)+' · '+escape(labels[item.action]||item.action)+
        ' · '+escape(item.actor||'')+(item.target?' · '+escape(item.target):'')+'</p>').join('')||'<p class="muted">Записей пока нет.</p>');
      $('#group-log-more').innerHTML=result.next?btn('group-log-more','Показать ещё',{data:idAttr(data.id)+' data-before="'+result.next+'"'}):'';
      return;
    }
    case 'group-create':
      return open('Новое сообщество',form('group-form',field('name','Название','required maxlength="65"')+
        area('bio','Описание','maxlength="400"')+'<label><input type="checkbox" name="closed"> Закрытое сообщество</label>','Создать сообщество'));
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
  open, tell, api,
  onPublished(result, group){
    if(state.view==='feed'){state.filter='';state.mode='all';}
    else if(!group&&state.view!=='profile') return go('post',result.id);
    return render();
  }
};
async function save(t){
  const fields=new FormData(t), values=Object.fromEntries(fields);
  if(t.classList.contains('comment-form')){
    const {post,parent}=t.dataset;
    await api('posts/'+uri(post)+'/comments','POST',{body:values.body,parent:parent||null});
    if(parent){
      const thread=document.getElementById('comment-'+parent);
      thread?.querySelector(':scope > .thread-children > .reply-list')?.replaceChildren();
      t.remove();
      await loadReplies(parent,post);
    }else{
      await loadComments(post);
      document.getElementById('comments-'+post)?.querySelector('textarea')?.focus();
    }
    return;
  }
  let destination;
  switch(t.id){
    case 'demo-form':
      state.me=(await api('session/demo','POST',values)).profile;
      tell('Демопрофиль создан.');
      destination=['feed'];
      break;
    case 'comment-report-form':
      await api('comments/'+uri(t.dataset.id)+'/report','POST',{reason:values.reason});
      tell('Жалоба отправлена.');
      dialog.close();
      return;
    case 'quote-form':
      await api('posts/'+uri(t.dataset.id)+'/repost','POST',{quote:values.quote});
      break;
    case 'board-form': {
      const id=t.dataset.id;
      const board=await api(id?'boards/'+uri(id):'boards',id?'PATCH':'POST',values);
      destination=['board',id||board.id];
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
    case 'application-form':
      await api('governance/applications','POST',values);
      tell('Заявка отправлена.');
      break;
    case 'case-form':
      await api('governance/cases','POST',values);
      break;
    case 'post-edit-form': await api('posts/'+uri(t.dataset.id),'PATCH',values); break;
    case 'profile-form': {
      const member=state.me.id;
      const changes={name:values.name,handle:values.handle,bio:values.bio};
      const staged=[];
      try{
        for(const key of ['avatar','cover']){
          if(values[key]?.size){
            const upload=await uploadFile(values[key],key);
            staged.push(upload.id);
            changes[key]=upload.id;
          }else if(fields.has('clear-'+key)) changes[key]=null;
        }
        state.me=await api('profiles/'+uri(member),'PATCH',changes);
      }catch(error){
        await Promise.allSettled(staged.map(discardUpload));
        throw error;
      }
      break;
    }
    case 'group-settings-form':
      await api('groups/'+uri(t.dataset.id)+'/settings','POST',{name:values.name,bio:values.bio,
        tabs:values.tabs.split(',').map(key=>key.trim()).filter(Boolean)});
      break;
    case 'group-role-form':
      await api('groups/'+uri(t.dataset.id)+'/role','POST',{member:t.dataset.user,role:values.role});
      break;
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
  button.disabled=true;
  try{await perform(button.dataset.action,button.dataset,button);}catch(error){tell(error.message);}finally{button.disabled=false;}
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
  window.scrollTo(0,0);
  if(dialog.open) dialog.close();
  render();
});
initGalleries();
if('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(error=>console.warn(error));
try{
  const [session,groups]=await Promise.all([api('session'),api('groups')]);
  state.me=session.profile;
  state.providers=session.providers||{};
  state.groups=groups;
}catch{tell('Локальный регион недоступен.');}
sidebar();
render();
