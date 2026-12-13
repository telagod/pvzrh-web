import type { BoardEngine } from '../engine/BoardEngine';
import type { HudSnapshot } from '../types/game';
import './GoldHud.css';

/** Price labels are also large touch targets. The upper plant and its pot can be used independently. */
export class GoldHud {
  private readonly bank: HTMLButtonElement;
  private readonly balance: HTMLElement;
  private readonly income: HTMLElement;
  private readonly labels = new Map<number, HTMLButtonElement>();
  private previous?: NonNullable<HudSnapshot['gold']>;

  constructor(private readonly host: HTMLElement, board: BoardEngine) {
    host.innerHTML = `<button id="bh-gold" type="button" title="金咖啡豆 (G) · 使用本局金钱升级银植物，或释放金植物技能">
      <img src="assets/ui/modes/coin_gold.webp" alt="" /><span><b></b><small>金咖啡豆 G</small></span>
      <i></i></button>`;
    this.bank = host.querySelector('button')!;
    this.balance = host.querySelector('b')!;
    this.income = host.querySelector('i')!;
    this.bank.onclick = () => board.toggleGold();
    host.addEventListener('click', e => {
      const uid = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-plant]')?.dataset.plant;
      if (uid) void board.useGold(Number(uid));
    });
  }

  update(gold: HudSnapshot['gold']): void {
    if (!gold) {
      if (!this.host.hidden) {
        this.host.hidden = true;
        this.previous = undefined;
        for (const label of this.labels.values()) label.remove();
        this.labels.clear();
      }
      return;
    }
    if (this.host.hidden) this.host.hidden = false;
    const text = gold.free ? '∞' : String(gold.balance);
    if (this.balance.textContent !== text) this.balance.textContent = text;
    if (this.bank.classList.contains('active') !== gold.active) {
      this.bank.classList.toggle('active', gold.active);
      this.bank.setAttribute('aria-pressed', String(gold.active));
    }
    // Some powers also earn money in the same frame. A net balance change
    // cannot be used to infer the sun granted by the purchase.
    const refund = this.previous ? gold.sunRefunded - this.previous.sunRefunded : 0;
    const earned = this.previous ? gold.balance - this.previous.balance + refund * 20 : 0;
    if ((refund > 0 || earned > 0) && !gold.free) {
      const icon = earned >= 1000 ? 'diamond' : earned >= 300 ? 'coin_gold' : 'coin_silver';
      this.income.innerHTML = refund > 0 ? `<img src="assets/bullets/sun.webp" alt="阳光" />+${refund}` :
        `<img src="assets/ui/modes/${icon}.webp" alt="金钱" />+${earned}`;
      this.income.animate([{ opacity: 1 }, { opacity: 1, offset: 0.66 }, { opacity: 0, transform: 'translateY(-12px)' }], 1250);
    }
    this.previous = gold;
    for (const [uid, el] of this.labels) {
      if (!gold.targets.some(t => t.uid === uid)) {
        el.remove();
        this.labels.delete(uid);
      }
    }
    for (const target of gold.targets) {
      let label = this.labels.get(target.uid);
      if (!label) {
        label = document.createElement('button');
        label.className = 'bh-gold-tag';
        label.dataset.plant = String(target.uid);
        label.style.left = target.x + '%';
        label.style.top = target.y + '%';
        this.labels.set(target.uid, label);
        this.host.appendChild(label);
      }
      const title = target.title + (target.cost ? ` · ${target.cost} 金钱` : ' · 免费');
      if (label.title !== title) {
        label.title = title;
        label.setAttribute('aria-label', title);
      }
      const price = target.cost >= 100000 ? Math.round(target.cost / 10000) + '万' : target.cost || '免费';
      const caption = target.wait ? `冷却 ${target.wait}s` : (target.upgrade ? '升 ' : '技 ') + price;
      if (label.textContent !== caption) label.textContent = caption;
      label.classList.toggle('waiting', !!target.wait || target.cost > gold.balance);
      label.classList.toggle('power', !target.upgrade);
    }
  }
}
