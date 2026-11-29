// Keyboard state + one-shot key presses.

const GAME_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space', 'Tab', 'Enter']);

export class Input {
  constructor() {
    this.keys = new Set();
    this.onPress = null;        // (code, event) => handled?
    this.enabled = () => true;
    addEventListener('keydown', e => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON') return;
      if (!this.enabled()) return;
      if (GAME_KEYS.has(e.code)) e.preventDefault();
      this.keys.add(e.code);
      if (!e.repeat && this.onPress && this.onPress(e.code, e)) e.preventDefault();
    });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
  }

  down(code) { return this.keys.has(code); }
  clear() { this.keys.clear(); }
}
