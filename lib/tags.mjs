export const normalizeTag = value => String(value ?? '').normalize('NFKC').toLocaleLowerCase('ru').replace(/^#/, '');

export function tagsIn(value) {
  const found = String(value ?? '').matchAll(/(?:^|[^\p{L}\p{N}_#])#([\p{L}\p{M}\p{N}_]{1,48})(?![\p{L}\p{M}\p{N}_])/gu);
  return [...new Set(Array.from(found, match => normalizeTag(match[1])))].slice(0,20);
}
