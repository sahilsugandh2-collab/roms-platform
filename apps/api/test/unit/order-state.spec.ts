import {
  CONSUMPTION_TRIGGERS,
  ORDER_ITEM_STATUSES,
  ORDER_ITEM_TRANSITIONS,
  ORDER_STATUSES,
  ORDER_TRANSITIONS,
  type OrderItemStatus,
  type OrderStatus,
} from '@roms/shared-types';

/** Pure reference walk of the state machine using the shared transition tables. */
function canWalk(from: OrderStatus, to: OrderStatus): boolean {
  if (from === to) return true;
  const seen = new Set<OrderStatus>([from]);
  const queue: OrderStatus[] = [from];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const next of ORDER_TRANSITIONS[cur]) {
      if (next === to) return true;
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}

describe('order state machine', () => {
  it('defines the documented order statuses and terminal states', () => {
    expect(ORDER_STATUSES).toEqual(['NEW', 'CONFIRMED', 'IN_PROGRESS', 'READY', 'SERVED', 'COMPLETED', 'CANCELLED']);
    expect(ORDER_TRANSITIONS.COMPLETED).toEqual([]);
    expect(ORDER_TRANSITIONS.CANCELLED).toEqual([]);
    expect(ORDER_TRANSITIONS.NEW).not.toContain('COMPLETED');
    expect(ORDER_TRANSITIONS.NEW).not.toContain('SERVED');
    expect(ORDER_TRANSITIONS.SERVED).toEqual(['COMPLETED']);
  });

  it('allows forward progress along the happy path only', () => {
    const path: OrderStatus[] = ['NEW', 'CONFIRMED', 'IN_PROGRESS', 'READY', 'SERVED', 'COMPLETED'];
    for (let i = 0; i < path.length - 1; i++) {
      expect(ORDER_TRANSITIONS[path[i]]).toContain(path[i + 1]);
      expect(canWalk(path[i], path[i + 1])).toBe(true);
      expect(canWalk(path[i + 1], path[i])).toBe(false); // never regress
    }
  });

  it('allows cancellation only before the order is ready/served/completed', () => {
    expect(canWalk('NEW', 'CANCELLED')).toBe(true);
    expect(canWalk('CONFIRMED', 'CANCELLED')).toBe(true);
    expect(canWalk('IN_PROGRESS', 'CANCELLED')).toBe(true);
    expect(ORDER_TRANSITIONS.READY).not.toContain('CANCELLED');
    expect(ORDER_TRANSITIONS.SERVED).not.toContain('CANCELLED');
    expect(ORDER_TRANSITIONS.COMPLETED).not.toContain('CANCELLED');
  });

  it('keeps item transitions linear with cancellation only before READY', () => {
    expect(ORDER_ITEM_STATUSES).toEqual(['PENDING', 'ACCEPTED', 'IN_PROGRESS', 'READY', 'SERVED', 'CANCELLED']);
    const linear: OrderItemStatus[] = ['PENDING', 'ACCEPTED', 'IN_PROGRESS', 'READY', 'SERVED'];
    for (let i = 0; i < linear.length - 1; i++) {
      expect(ORDER_ITEM_TRANSITIONS[linear[i]]).toContain(linear[i + 1]);
    }
    expect(ORDER_ITEM_TRANSITIONS.PENDING).toContain('CANCELLED');
    expect(ORDER_ITEM_TRANSITIONS.ACCEPTED).toContain('CANCELLED');
    expect(ORDER_ITEM_TRANSITIONS.IN_PROGRESS).toContain('CANCELLED');
    expect(ORDER_ITEM_TRANSITIONS.READY).not.toContain('CANCELLED'); // consumed items are never auto-restored
    expect(ORDER_ITEM_TRANSITIONS.SERVED).toEqual([]);
    expect(ORDER_ITEM_TRANSITIONS.CANCELLED).toEqual([]);
  });

  it('supports the three configurable consumption triggers', () => {
    expect(CONSUMPTION_TRIGGERS).toEqual(['ACCEPTED', 'READY', 'SERVED']);
    expect(CONSUMPTION_TRIGGERS).toContain('READY');
  });
});
