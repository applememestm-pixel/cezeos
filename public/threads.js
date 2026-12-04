import { avatar, btn, escape, idAttr, time } from './ui.js';

const attributes = (post, id) => idAttr(id)+' data-post="'+escape(post)+'"';

export function replyForm(post, parent = '', mention = '', quoted = '') {
  const hint = parent ? 'Ответить на комментарий' : 'Написать комментарий';
  const lines = [quoted && '> '+quoted.replace(/\s+/g,' ').slice(0,200), mention && '@'+mention+' '].filter(Boolean).join('\n');
  return '<form class="comment-form" data-post="'+escape(post)+'" data-parent="'+escape(parent)+'">'+
    '<textarea name="body" aria-label="'+hint+'" maxlength="1000" placeholder="'+hint+'" rows="2" required>'+escape(lines)+'</textarea>'+
    '<button type="submit" class="btn">Отправить</button>'+
    (parent?btn('comment-reply-cancel','Отменить',{css:'ghost'}):'')+'</form>';
}

export function moreReplies(item, post, cursor = '') {
  return btn('comment-replies',item.depth >= 3?'Продолжить ветку':'Показать ответы',
    {css:'btn small',data:attributes(post,item.id)+' data-cursor="'+escape(cursor)+'"'});
}

export function commentItem(item, post, me) {
  const data = attributes(post,item.id);
  const own = item.author === me?.id;
  const name = item.deleted?'Комментарий удалён':escape(item.profile?.name||'Участник');
  const controls = [];
  if(me && !item.deleted){
    controls.push(btn('comment-like',item.likes||'Лайк',{css:'ghost small',symbol:'heart',data:data+' data-active="'+!item.liked+
      '" aria-pressed="'+item.liked+'"',label:item.liked?'Убрать лайк':'Поставить лайк'}));
    if(item.depth < 50){
      controls.push(btn('comment-reply','Ответить',{css:'ghost small',data:data}));
      controls.push(btn('comment-quote','Цитировать',{css:'ghost small',data:data}));
    }
    if(item.canPin) controls.push(btn('comment-pin',item.pinned?'Открепить':'Закрепить',
      {css:'ghost small',data:data+' data-active="'+!item.pinned+'"'}));
    if(item.canDelete) controls.push(btn('comment-delete','Удалить',{css:'ghost small',data}));
    if(!own) controls.push(btn('comment-report','Пожаловаться',{css:'ghost small',data}));
  }
  const replies = item.replies||[];
  const more = item.replyNext || (!replies.length && item.reply_count > 0) ? moreReplies(item,post,item.replyNext) : '';
  return '<article class="thread-comment'+(item.depth>3?' thread-continuation':'')+'" id="comment-'+escape(item.id)+'" data-depth="'+item.depth+'">'+
    '<div class="comment-main">'+(item.deleted?'':avatar(item.profile,'round'))+'<div class="comment-content">'+
    '<h3>'+name+'</h3>'+(item.deleted?'':'<p class="preline comment-text">'+escape(item.body)+'</p>')+
    '<div class="comment-tools"><time class="small">'+time(item.created)+'</time>'+
    (item.pinned?'<span class="muted small">Закреплён</span>':'')+controls.join('')+'</div></div></div>'+
    '<div class="reply-editor"></div>'+
    '<div class="thread-children"><div class="reply-list">'+replies.map(reply=>commentItem(reply,post,me)).join('')+'</div>'+
    '<div class="reply-more">'+more+'</div>'+(replies.length?btn('comment-replies-hide','Скрыть ответы',{css:'ghost small',data}):'')+'</div></article>';
}

export function commentControls(post, sort) {
  return '<div class="chips comment-sort" role="group" aria-label="Сортировка комментариев">'+
    [['new','Новые'],['top','Популярные']].map(([key,title])=>
      btn('comment-sort',title,{css:'chip',data:idAttr(post)+' data-key="'+key+'" aria-pressed="'+(sort===key)+'"'})).join('')+'</div>';
}
