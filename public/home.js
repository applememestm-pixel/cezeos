import { icon } from './icons.js';

function forwardLegacyLink() {
  const { hash, search } = location;
  if (new URLSearchParams(search).has('auth') || (hash && hash !== '#projects')) {
    location.replace('/socials' + search + hash);
  }
}

forwardLegacyLink();
addEventListener('hashchange', forwardLegacyLink);

for (const mark of document.querySelectorAll('[data-icon]')) {
  mark.innerHTML = icon(mark.dataset.icon);
}

const panel = document.querySelector('.star-panel');
const stage = panel.querySelector('.star-stage');
const orbit = stage.querySelector('.star-orbit');
let angle = 0;
let pointer = null;
let suppressClick = false;

function rotate(degrees) {
  angle += degrees;
  orbit.style.setProperty('--rotation', angle + 'deg');
}

stage.addEventListener('wheel', event => {
  if (event.ctrlKey || !event.deltaY) return;
  event.preventDefault();
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientHeight : 1;
  const degrees = event.deltaY * unit * .24;
  rotate(Math.max(-55, Math.min(55, degrees)));
}, { passive: false });

stage.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0) return;
  suppressClick = false;
  pointer = { id: event.pointerId, y: event.clientY, moved: false };
});

stage.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  const delta = event.clientY - pointer.y;
  if (!pointer.moved && Math.abs(delta) < 6) return;
  if (!pointer.moved) {
    pointer.moved = true;
    const displayed = Number.parseFloat(getComputedStyle(orbit).getPropertyValue('--rotation'));
    if (Number.isFinite(displayed)) angle = displayed;
    stage.dataset.dragging = '';
    stage.setPointerCapture(event.pointerId);
  }
  rotate(delta * .65);
  pointer.y = event.clientY;
});

function finishDrag(event) {
  if (pointer?.id !== event.pointerId) return;
  suppressClick = event.type === 'pointerup' && pointer.moved;
  pointer = null;
  delete stage.dataset.dragging;
}

addEventListener('pointerup', finishDrag);
addEventListener('pointercancel', finishDrag);
stage.addEventListener('lostpointercapture', finishDrag);
stage.addEventListener('dragstart', event => event.preventDefault());
stage.addEventListener('click', event => {
  if (!suppressClick || !event.detail) return;
  suppressClick = false;
  event.preventDefault();
  event.stopPropagation();
}, { capture: true });

for (const button of panel.querySelectorAll('[data-turn]')) {
  button.addEventListener('click', () => rotate(Number(button.dataset.turn) * 45));
}
panel.dataset.ready = '';
panel.querySelector('.star-controls').hidden = false;
panel.querySelector('.star-help').hidden = false;
