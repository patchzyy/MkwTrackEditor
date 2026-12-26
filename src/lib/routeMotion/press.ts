import type { FloorProbe } from './floor';
import type { V3 } from './rail';

export function pressLanding(origin: V3, floor: FloorProbe): V3 | null {
  for (let probe = 1; probe <= 2048; probe++) {
    const y = origin[1] - probe * 100;
    const hit = floor(origin[0], y + 20, origin[2], 20);
    if (hit) return [origin[0] + hit.offset[0], y + hit.offset[1], origin[2] + hit.offset[2]];
  }
  return null;
}

// pal 8077763c, 80777a90 and 80777d10
export class PressController {
  readonly pos: V3;
  private readonly ground: number | null;
  private state: 'raised' | 'windup' | 'fall' | 'contact' | 'rise' = 'raised';
  private remaining: number;
  private velocity = 0;
  private triggered = false;
  animation = 0;

  constructor(private readonly origin: V3, private readonly settings: readonly number[] | null, private readonly floor: FloorProbe | null,
    private readonly duration: number) {
    this.pos = [...origin];
    this.remaining = settings?.[1] ?? 0;
    const landing = floor ? pressLanding(origin, floor) : null;
    this.ground = landing?.[1] ?? null;
    if (landing) {
      this.pos[0] = landing[0];
      this.pos[2] = landing[2];
    }
  }

  trigger(): void {
    this.triggered = true;
  }

  step(): void {
    if (this.ground === null) return;
    switch (this.state) {
      case 'raised':
        if (this.triggered || --this.remaining === 0) {
          this.triggered = false;
          this.state = 'windup';
          this.remaining = 10;
        }
        break;
      case 'windup':
        this.pos[1] += 10;
        if (--this.remaining === 0) this.state = 'fall';
        break;
      case 'fall': {
        this.velocity -= 3;
        this.pos[1] += this.velocity;
        const hit = this.floor?.(this.pos[0], this.pos[1] + 10, this.pos[2], 10);
        if (!hit && this.pos[1] > this.ground) return;
        if (hit) {
          for (let i = 0; i < 3; i++) this.pos[i] += hit.offset[i];
        } else this.pos[1] = this.ground;
        this.velocity = 0;
        this.state = 'contact';
        this.remaining = 2 * Math.max(1, Math.floor(this.duration / 2));
        break;
      }
      case 'contact': {
        const half = Math.max(1, Math.floor(this.duration / 2));
        if (--this.remaining === 0) {
          this.state = 'rise';
          this.animation = 0;
        } else this.animation = this.remaining > half ? (2 * half - this.remaining) * 2 : this.duration - (half - this.remaining) * 2;
        break;
      }
      case 'rise':
        this.pos[1] = Math.min(this.pos[1] + 10, this.origin[1]);
        if (this.pos[1] === this.origin[1]) {
          this.state = 'raised';
          this.remaining = this.settings?.[2] ?? 0;
        }
        break;
    }
  }
}
