import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { backup } from 'node:sqlite';
import { openStore } from './store.mjs';
import { createGovernance } from './governance.mjs';
import { inspectSampleData, purgeSampleData, sampleDataRequested } from './demo.mjs';

const data=resolve(process.env.CEZEOS_DATA_DIR||'data');
const [command,...args]=process.argv.slice(2);
const usage='node operator.mjs backup <file> | set-triumvirs @aqua_nick1 @aqua_nick2 @aqua_nick3 |\n'+
  '  purge-demo [--apply --backup <file>] [--detach-posts]';
if (!['backup','set-triumvirs','purge-demo'].includes(command)) {
  console.error(usage);
  process.exit(2);
}
if (command==='purge-demo' && sampleDataRequested(process.env)) {
  // openStore сразу записал бы демоданные заново, а сервер — после следующего запуска.
  console.error('Уберите CEZEOS_ALLOW_DEMO=1 и CEZEOS_SAMPLE_DATA=1 из окружения перед очисткой демоданных.');
  process.exit(2);
}
mkdirSync(data,{recursive:true});
const database=resolve(data,'cezeos.sqlite');
const key=resolve(data,'region-key.pem');
const db=openStore(database);

async function snapshot(target) {
  const destination=resolve(target);
  mkdirSync(dirname(destination),{recursive:true});
  if (destination===database || destination===key) throw new Error('Укажите отдельный файл для снимка.');
  await backup(db,destination);
  if (existsSync(key)) copyFileSync(key,destination+'.region-key.pem');
  return destination;
}

function option(name) {
  const index=args.indexOf(name);
  return index<0 ? undefined : args[index+1];
}

try {
  if (command==='backup') {
    if (args.length!==1) throw new Error('Укажите путь для резервной копии.');
    console.log(await snapshot(args[0]));
  } else if (command==='purge-demo') {
    const known=new Set(['--apply','--backup','--detach-posts']);
    const unknown=args.filter((value,index)=>!known.has(value) && args[index-1]!=='--backup');
    if (unknown.length) throw new Error('Неизвестные параметры: '+unknown.join(' ')+'\n'+usage);
    const apply=args.includes('--apply');
    const detachPosts=args.includes('--detach-posts');
    const report=inspectSampleData(db);
    const { realPostsInGroupsList, ...summary }=report;
    console.log(JSON.stringify({ database, mode: apply ? 'apply' : 'dry-run', found: summary }, null, 2));
    if (!report.profiles.length) {
      console.log('Демоданных не найдено. Изменений нет.');
    } else if (!apply) {
      if (realPostsInGroupsList.length) console.log('Записи настоящих участников в демосообществах:\n'+
        realPostsInGroupsList.map(post=>`  ${post.id} автор ${post.author} сообщество ${post.group_id}`).join('\n'));
      console.log('Пробный запуск: база не изменена. Для удаления: purge-demo --apply --backup <файл>');
    } else {
      const target=option('--backup');
      if (!target) throw new Error('Для --apply нужен --backup <файл>: снимок базы до удаления.');
      if (existsSync(resolve(target))) throw new Error('Файл снимка уже существует: '+resolve(target));
      if (report.realPostsInDemoGroups && !detachPosts) throw new Error(
        `В демосообществах ${report.realPostsInDemoGroups} записей настоящих участников. `+
        'Добавьте --detach-posts, чтобы перенести их на стены авторов, или разберите вручную.');
      console.log('Снимок до удаления: '+await snapshot(target));
      const result=purgeSampleData(db,{ detachPosts });
      console.log(JSON.stringify({ removed: result.removed }, null, 2));
      if (result.possibleDemoSessionAccounts.length) console.log(
        'Профили вида author.xxxxxxxx без Telegram не удалялись — проверьте их вручную (см. docs/operations/demo-data.md).');
    }
  } else {
    if (process.env.CEZEOS_GOVERNANCE_HOME!=='1') throw new Error('Состав задаётся только на общем сервере управления.');
    const governance=createGovernance(db,process.env.CEZEOS_AQUAMARINE_ISSUER);
    db.exec('BEGIN IMMEDIATE');
    try {
      const seats=governance.setRoster(args);
      db.exec('COMMIT');
      console.log(seats.map(seat=>'@'+seat.nickname).join(', '));
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
} finally { db.close(); }
