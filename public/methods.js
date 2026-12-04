import { sizeFor, TABLE } from './sizing.js';

const links = [...document.querySelectorAll('[data-method]')];
const sections = links.map((link) => document.getElementById(link.dataset.method));
const samples = document.getElementById('samples');
const result = document.getElementById('result');
const form = document.getElementById('finger-form');
const input = document.getElementById('circumference');
const feedback = document.getElementById('finger-feedback');
const estimate = document.getElementById('finger-result');
let active;

function updateMethod() {
  const hash = location.hash.slice(1);
  const next = ['start', 'samples', 'sheets', 'photo-title'].includes(hash) ? 'start'
    : hash === 'finger' ? 'finger' : ['screen', 'card-camera'].includes(hash) ? 'screen' : history.state?.ringMethod || active || 'screen';
  if (active && active !== next) document.dispatchEvent(new Event('ring-method-switch'));
  active = next;
  if (history.state?.ringMethod !== active) history.replaceState({ ...history.state, ringMethod: active }, '');
  links.forEach((link, i) => {
    if (link.dataset.method === active) link.setAttribute('aria-current', 'true');
    else link.removeAttribute('aria-current');
    sections[i].hidden = sections[i].id !== active;
  });
  samples.hidden = active !== 'start' || hash !== 'samples';
  if (hash === 'samples' || hash === 'card-camera') {
    const target = document.getElementById(hash);
    if (hash === 'card-camera' && !target.hidden) target.open = true;
    if (!target.hidden) requestAnimationFrame(() => target.scrollIntoView({ block: 'start' }));
  }
}
addEventListener('hashchange', updateMethod);
links.forEach((link) => {
  link.addEventListener('click', (event) => {
    if (event.button > 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (active !== link.dataset.method) {
      history.pushState(null, '', link.hash);
      updateMethod();
    } else if (!result.hidden) {
      document.dispatchEvent(new Event('ring-method-switch'));
    }
    const heading = sections.find((section) => section.id === active)?.querySelector('h2');
    heading?.setAttribute('tabindex', '-1');
    heading?.focus({preventScroll:true});
    if (scrollY > 140) heading?.scrollIntoView({block:'start'});
  });
});
document.addEventListener('ring-open-photo', () => {
  if (active !== 'start') {
    history.pushState(null, '', '#start');
    updateMethod();
  }
});
addEventListener('popstate', updateMethod);
updateMethod();

function clearEstimate() {
  estimate.hidden = true;
  estimate.replaceChildren();
  feedback.textContent = '';
  input.removeAttribute('aria-invalid');
}
input.addEventListener('input', clearEstimate);
form.addEventListener('submit', (event) => {
  event.preventDefault();
  clearEstimate();
  const mm = input.valueAsNumber;
  if (!Number.isFinite(mm) || mm < TABLE.isoMin || mm > TABLE.isoMax) {
    feedback.textContent = !Number.isFinite(mm) ? 'Enter the length in millimetres.' :
      'The chart supports 41–76 mm around the finger. Check your measurement and units.';
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    return;
  }
  const { iso, us } = sizeFor(mm / Math.PI);
  const title = document.createElement('h3');
  title.textContent = 'Estimated size';
  const reading = document.createElement('p');
  reading.className = 'estimate-value';
  reading.textContent = `ISO ${iso.label} · US/Canada ≈ ${us.label}`;
  const note = document.createElement('p');
  note.textContent = 'Measure again to check the fit, then compare with the seller’s sizing chart.';
  estimate.replaceChildren(title, reading, note);
  estimate.hidden = false;
});
