import { acePackageLimit, exportAcePackage, importAcePackage } from './ace-package.js';
import { savedAce, savedBackground, savedFont, savedIcon, savedColors, savedLayout, savedType, savedWallpapers, savedActionIcon, savedPackageInfo } from './ace.js';

const encoder = new TextEncoder();
const context = member => encoder.encode('CeZeOs ACE Sync v1:' + member);
const iterations = 600000;
const ready = () => {
  if (!globalThis.crypto?.subtle) throw new Error('Для синхронизации откройте CeZeOs по HTTPS.');
};

function encode(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

function decode(value, limit) {
  if (typeof value !== 'string' || value.length > Math.ceil(limit / 3) * 4) {
    throw new Error('Сохранённая копия оформления повреждена.');
  }
  return Uint8Array.from(atob(value), char => char.charCodeAt(0));
}

async function derive(passphrase, salt) {
  if (typeof passphrase !== 'string' || passphrase.length < 12 || passphrase.length > 200) {
    throw new Error('Введите фразу синхронизации длиной от 12 до 200 символов.');
  }
  const password = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    password, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function sealAce(passphrase, member) {
  ready();
  if (new URL(location.href).searchParams.get('ace') === 'safe') {
    throw new Error('Для сохранения синхронизируемой копии выйдите из безопасного режима ACE.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await derive(passphrase, salt);
  const info = savedPackageInfo();
  const pkg = exportAcePackage(info?.name ?? 'Моё оформление CeZeOs', savedAce(), savedBackground(), savedFont(), savedIcon(), savedColors(), savedLayout(),
    { ...savedType(), wallpapers: savedWallpapers(), actionIcon: savedActionIcon(), metadata: info?.metadata });
  const plain = await pkg.arrayBuffer();
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: context(member) }, key, plain);
  return { version: 1, salt: encode(salt), iv: encode(iv), data: encode(new Uint8Array(data)) };
}

export async function openAce(encrypted, passphrase, member) {
  ready();
  if (!encrypted || encrypted.version !== 1) throw new Error('Облачная копия оформления недоступна.');
  const salt = decode(encrypted.salt, 16);
  const iv = decode(encrypted.iv, 12);
  const data = decode(encrypted.data, acePackageLimit + 16);
  if (salt.length !== 16 || iv.length !== 12 || data.length > acePackageLimit + 16) {
    throw new Error('Сохранённая копия оформления повреждена.');
  }
  const key = await derive(passphrase, salt);
  let plain;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: context(member) }, key, data);
  } catch {
    throw new Error('Фраза синхронизации не подошла или копия повреждена.');
  }
  return importAcePackage(new Blob([plain]));
}
