import { describe, expect, it } from 'vitest';
import {
  IDLE_BEFORE_REFRESH_MS,
  mayRefresh,
  type PageState,
} from '../src/components/app-shell/auto-refresh';

const idle: PageState = {
  visible: true,
  online: true,
  idleMs: IDLE_BEFORE_REFRESH_MS,
  editing: false,
  overlayOpen: false,
};

describe('mayRefresh', () => {
  it('refreshes a visible, idle page', () => {
    expect(mayRefresh(idle)).toBe(true);
  });

  it('waits while the tab is hidden or offline', () => {
    expect(mayRefresh({ ...idle, visible: false })).toBe(false);
    expect(mayRefresh({ ...idle, online: false })).toBe(false);
  });

  it('waits while the member is busy', () => {
    expect(mayRefresh({ ...idle, idleMs: IDLE_BEFORE_REFRESH_MS - 1 })).toBe(false);
    expect(mayRefresh({ ...idle, editing: true })).toBe(false);
    expect(mayRefresh({ ...idle, overlayOpen: true })).toBe(false);
  });
});
