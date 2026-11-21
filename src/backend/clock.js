// "Today" for Holdfast. A demo clock can move it forward so a judge or a trainer can see a watch window end in
// minutes. Every record written while it is set carries demoClockDays, and every view shows a banner.
import { kvs } from '@forge/kvs';
import { addDays } from '../engine/check.js';

const KEY = 'settings:demo-clock-days';

export const realToday = () => new Date().toISOString().slice(0, 10);

export async function clock() {
  const stored = await kvs.get(KEY);
  const demoDays = Number.isInteger(stored) ? stored : 0;
  const real = realToday();
  return { today: addDays(real, demoDays), realToday: real, demoDays };
}

export async function setDemoDays(days) {
  if (!Number.isInteger(days) || days < 0 || days > 1000) throw new Error('demo clock days must be 0 to 1000');
  await kvs.set(KEY, days);
}
