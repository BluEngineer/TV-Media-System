// StateHub: owns the TvState snapshot. Services mutate it through update(); the
// hub batches changes per tick and emits one merge patch for all clients.

import { EventEmitter } from 'node:events';
import { clone, diff, initialState, type TvState } from '@tvos/shared';

export class StateHub extends EventEmitter {
  private state: TvState = initialState();
  private sent: TvState = clone(this.state);
  private scheduled = false;

  get s(): Readonly<TvState> {
    return this.state;
  }

  update(mutate: (s: TvState) => void): void {
    mutate(this.state);
    if (!this.scheduled) {
      this.scheduled = true;
      setImmediate(() => this.flush());
    }
  }

  snapshot(): TvState {
    return clone(this.state);
  }

  private flush(): void {
    this.scheduled = false;
    const patch = diff(this.sent, this.state);
    if (patch === undefined) return;
    this.sent = clone(this.state);
    this.emit('patch', patch);
  }
}
