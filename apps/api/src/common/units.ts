import { badRequest } from './errors';
import { round4 } from './dates';

export interface UnitLike {
  kind: string;
  factorToBase: number | string | { toString(): string };
}

/** Convert a quantity between two units of the same kind using their base-unit factors. */
export function convertQuantity(quantity: number, from: UnitLike, to: UnitLike): number {
  if (from.kind !== to.kind) {
    badRequest(`Incompatible units: ${from.kind} cannot be converted to ${to.kind}`, 'UNIT_MISMATCH');
  }
  const result = (Number(quantity) * Number(from.factorToBase)) / Number(to.factorToBase);
  return round4(result);
}

/** Cost per BASE unit given a price per `from` unit. */
export function costPerBaseUnit(pricePerFromUnit: number, from: UnitLike, base: UnitLike): number {
  if (from.kind !== base.kind) {
    badRequest(`Incompatible units: ${from.kind} cannot be converted to ${base.kind}`, 'UNIT_MISMATCH');
  }
  const factor = (Number(from.factorToBase) / Number(base.factorToBase));
  return Math.round(pricePerFromUnit / factor * 1e6) / 1e6;
}

export function todayKey(timeZone = 'Asia/Kolkata'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
